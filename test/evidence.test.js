import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEvidenceLog, toCsv } from '../src/evidence.js';
import { renderReport } from '../src/evidenceReport.js';
import { createApp } from '../src/server.js';
import { chat, closeServers, listen, readJson } from './helpers.js';

/** @type {string} */
let root;
/** @type {string} */
let dir;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pii-evidence-'));
  dir = path.join(root, 'evidence');
});
afterEach(async () => {
  await closeServers();
  fs.rmSync(root, { recursive: true, force: true });
});

const thisMonth = () => new Date().toISOString().slice(0, 7);
const allText = () =>
  fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), 'utf8')).join('');
/** @returns {any[]} */
const rows = () => allText().split('\n').filter(Boolean).map((line) => JSON.parse(line));

/** A pretend model that repeats the masked message, as an answer or as a stream. */
const startModel = () =>
  listen(async (req, res) => {
    const { messages, stream } = await readJson(req);
    const content = messages.at(-1).content;
    if (stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });

/** @param {import('../src/server.js').ServerAppOptions} [options] */
const startProxy = async (options) =>
  listen(
    createApp({
      upstreamUrl: await startModel(),
      evidenceLog: 'on',
      evidenceDir: dir,
      ...options,
    })
  );

/** @param {string} url @param {string} desk */
const chatFromDesk = (url, desk) =>
  fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PII-Shield-Desk': desk },
    body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
  });

const ask = (/** @type {string} */ content) => ({ messages: [{ role: 'user', content }] });

// Made-up values, one for each type that patterns can find
const FAKE_VALUES = [
  'alice.fake@example.com', '+91 98765 43210', '2345 6789 0124', 'ABCDE1234F', '4111 1111 1111 1111',
  'riyak@okaxis', '91-1234-5678-9012', 'riya.k@abdm', '22ABCDE1234F1Z5', 'HDFC0001234', '123-45-6789',
  '203.0.113.9', 'sk-test-abc12345', 'KA01 2019 1234567',
];
const FAKE_LETTER =
  `Riya Kapoor: ${FAKE_VALUES.join(' ; ')} ; a/c no 556677889900 ; passport A7654321 ; ` +
  'voter id XYZ7654321 ; DOB: 12/05/1990 ; password: hunter22';

describe('evidence log', () => {
  it('creates nothing while it is off', async () => {
    const url = await startProxy({ evidenceLog: 'off' });
    expect((await chat(url, ask('a@example.com'))).status).toBe(200);
    expect(fs.existsSync(dir)).toBe(false);
    for (const page of ['/api/evidence', '/api/evidence/report.csv', '/evidence/report']) {
      expect((await fetch(url + page)).status).toBe(404);
    }
    expect(await (await fetch(`${url}/api/settings`)).json()).not.toHaveProperty('evidenceLog');
  });

  it('writes one line for each proxied request and none for the playground', async () => {
    const url = await startProxy();
    await chat(url, ask('a@example.com, b@example.com'));
    await chat(url, { ...ask('a@example.com'), stream: true }).then((res) => res.text());
    await chat(url, { ...ask('a@example.com'), tools: [] });
    await fetch(`${url}/v1/chat/completions`, { method: 'POST', body: 'a@example.com' });
    await fetch(`${url}/health`);
    await fetch(`${url}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'a@example.com' }),
    });

    expect(rows()).toHaveLength(4);
    expect(rows()[0]).toEqual({
      v: 1,
      at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
      id: expect.stringMatching(/^ev_[0-9a-f-]{36}$/),
      route: 'chat.completions',
      model: 'm',
      stream: false,
      masked: { EMAIL: 2 },
      total: 2,
      outcome: 'sent',
      status: 200,
      ms: expect.any(Number),
    });
    expect(rows().map(({ outcome, status, stream, total }) => [outcome, status, stream, total])).toEqual([
      ['sent', 200, false, 2],
      ['sent', 200, true, 1],
      ['refused', 400, false, 0],
      ['refused', 400, false, 0],
    ]);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(dir, `${thisMonth()}.jsonl`)).mode & 0o777).toBe(0o600);
  });

  it('records a failed model server', async () => {
    const url = await startProxy({ upstreamUrl: await listen((_req, res) => res.writeHead(500).end()) });
    expect((await chat(url, ask('a@example.com'))).status).toBe(502);
    expect(rows()[0]).toMatchObject({ outcome: 'upstream_error', status: 502, masked: { EMAIL: 1 } });
  });

  it('records a stream that breaks, and a caller that leaves', async () => {
    const broken = await startProxy({
      upstreamUrl: await listen((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end('data: {"choices":[]}\n\n');
      }),
    });
    await chat(broken, { ...ask('a@example.com'), stream: true }).then((res) => res.text());
    expect(rows()).toMatchObject([{ outcome: 'upstream_error', stream: true }]);

    const silent = await startProxy({ upstreamUrl: await listen(() => {}) });
    const controller = new AbortController();
    const pending = fetch(`${silent}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'm', ...ask('a@example.com') }),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 200);
    await expect(pending).rejects.toThrow();
    await expect.poll(() => rows().length).toBe(2);
    expect(rows()[1]).toMatchObject({ outcome: 'sent', status: 499 });
  });

  it.each([
    ['answered', {}],
    ['streamed', { stream: true }],
    ['refused', { tools: [] }],
    ['refused for private data in the model name', { model: 'alice.fake@example.com' }],
    ['answered with a phone number as the model name', { model: '9876543210' }],
  ])('keeps no value, no part of a value and no placeholder of a request that is %s', async (_case, extra) => {
    const url = await startProxy();
    const res = await fetch(`${url}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PII-Shield-Desk': '9876543210',
        Authorization: 'Bearer sk-fake-key-9999',
      },
      body: JSON.stringify({ model: 'm', ...ask(FAKE_LETTER), ...extra }),
    });
    await res.text();

    const [row] = rows();
    expect(rows()).toHaveLength(1);
    if (row.outcome === 'sent') expect(row.total).toBeGreaterThanOrEqual(19);
    // The time and the random id hold digits of their own. Their exact form is tested above.
    const text = allText().replace(row.at, '').replace(row.id, '');
    const parts = FAKE_LETTER.split(/[^A-Za-z0-9]+/).filter((part) => part.length >= 4);
    const digitRuns = FAKE_VALUES.map((value) => value.replace(/\D/g, '')).flatMap((digits) =>
      Array.from({ length: Math.max(0, digits.length - 3) }, (_, i) => digits.slice(i, i + 4))
    );
    // "passport", "voter" and "password" are ordinary words of the letter, not values
    const words = new Set(['passport', 'voter', 'password']);
    for (const piece of [...parts.filter((part) => !words.has(part)), ...digitRuns, '9999']) {
      expect(text).not.toContain(piece);
    }
    expect(text).not.toMatch(/_1\b|\[/);
    expect(Object.keys(row).filter((key) => !['model', 'desk'].includes(key))).toEqual([
      'v', 'at', 'id', 'route', 'stream', 'masked', 'total', 'outcome', 'status', 'ms',
    ]);
  });

  it('keeps a plain desk label, drops any other, and never sends it on', async () => {
    /** @type {http.IncomingHttpHeaders[]} */
    const received = [];
    const url = await startProxy({
      upstreamUrl: await listen((req, res) => {
        received.push(req.headers);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"choices":[]}');
      }),
    });
    const bad = ['Riya Kapoor', 'FRONT', 'a'.repeat(33), 'a,b', '9876543210', '2345-6789-0124', '<b>'];
    for (const desk of ['front-desk', ...bad]) await chatFromDesk(url, desk);
    expect(rows().map(({ desk }) => desk)).toEqual(['front-desk', ...bad.map(() => undefined)]);
    expect(received.some((headers) => 'x-pii-shield-desk' in headers)).toBe(false);
  });

  it('still answers when the log cannot be written, and says so', async () => {
    fs.writeFileSync(path.join(root, 'file'), '');
    const url = await startProxy({ evidenceDir: path.join(root, 'file', 'evidence') });
    for (const stream of [false, true]) {
      const res = await chat(url, { ...ask('a@example.com'), stream });
      expect(res.status).toBe(200);
      expect(res.headers.get('x-pii-shield-evidence')).toBe('failed');
      expect(await res.text()).toContain('a@example.com');
    }
    expect((await (await fetch(`${url}/api/evidence`)).json()).failures).toBe(2);
  });

  it('deletes lines that are older than the retention time', () => {
    let time = new Date('2026-01-10T12:00:00Z');
    const now = () => time;
    const write = (/** @type {string} */ at) => {
      time = new Date(at);
      createEvidenceLog({ dir, retentionDays: 9999, now }).record({ outcome: 'sent', status: 200, ms: 1 });
    };
    write('2026-01-10T12:00:00Z');
    write('2026-02-10T12:00:00Z');
    write('2026-02-20T12:00:00Z');
    fs.appendFileSync(path.join(dir, '2026-02.jsonl'), '{"cut off\n');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not ours');

    time = new Date('2026-03-15T12:00:00Z');
    const log = createEvidenceLog({ dir, retentionDays: 30, now });
    expect(log.months()).toEqual(['2026-02']);
    expect(log.readMonth('2026-02').map(({ at }) => at)).toEqual(['2026-02-20T12:00:00.000Z']);
    expect(allText()).toContain('cut off');
    expect(allText()).toContain('not ours');
  });

  it('refuses settings it does not understand', () => {
    expect(() => createApp({ evidenceLog: 'yes' })).toThrow('EVIDENCE_LOG');
    for (const evidenceRetentionDays of ['a year', '0', -1]) {
      expect(() => createApp({ evidenceLog: 'on', evidenceDir: dir, evidenceRetentionDays })).toThrow(
        'EVIDENCE_RETENTION_DAYS'
      );
    }
  });
});

describe('evidence endpoints', () => {
  it('adds up the month', async () => {
    const url = await startProxy();
    await chatFromDesk(url, 'front-desk');
    await chat(url, ask('a@example.com 9876543210'));
    await chat(url, { ...ask('hi'), tools: [] });
    expect(await (await fetch(`${url}/api/evidence?month=${thisMonth()}`)).json()).toEqual({
      month: thisMonth(),
      months: [thisMonth()],
      retentionDays: 365,
      failures: 0,
      requests: 3,
      valuesHidden: 2,
      outcomes: { sent: 2, refused: 1, upstream_error: 0 },
      byType: [
        { type: 'EMAIL', count: 1 },
        { type: 'PHONE', count: 1 },
      ],
      byDesk: [
        { desk: '', requests: 2, hidden: 2 },
        { desk: 'front-desk', requests: 1, hidden: 0 },
      ],
      byDay: [{ day: new Date().toISOString().slice(0, 10), requests: 3, hidden: 2 }],
    });
  });

  it('serves a CSV file and a page without scripts', async () => {
    const url = await startProxy({ orgName: 'Asha <Clinic> & "Sons"' });
    await chat(url, ask('ABHA 91-1234-5678-9012'));

    const csv = await fetch(`${url}/api/evidence/report.csv`);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.headers.get('content-disposition')).toContain(`pii-shield-evidence-${thisMonth()}.csv`);
    const [head, line] = (await csv.text()).trim().split('\r\n').map((text) => text.split(','));
    expect(line[head.indexOf('ABHA_NUMBER')]).toBe('1');
    expect(line[head.indexOf('outcome')]).toBe('sent');

    const page = await fetch(`${url}/evidence/report`);
    const html = await page.text();
    expect(page.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'sha256-/);
    expect(html).toContain('Asha &#60;Clinic&#62; &#38; &#34;Sons&#34;');
    expect(html).toContain(
      'Records for your DPDP files. This shows what PII Shield hid. It is not a legal certificate.'
    );
    expect(html).toContain('Health ID (ABHA)');
    expect(html).not.toMatch(/<script|complian/i);
  });

  it('escapes commas, quotes and formulas', () => {
    /** @type {any} A file on disk can be edited by hand, so the writer's checks are not enough. */
    const row = { v: 1, at: 'x', model: 'a,"b"', desk: '=1+1', masked: {}, total: 0, outcome: 'sent' };
    expect(toCsv([row])).toContain('"a,""b""",\'=1+1,');
    const summary = {
      requests: 1,
      valuesHidden: 1,
      outcomes: { sent: 1, refused: 0, upstream_error: 0 },
      byType: [{ type: '<img>', count: 1 }],
      byDesk: [{ desk: '"><b>', requests: 1, hidden: 1 }],
      byDay: [],
    };
    const html = renderReport({ orgName: '', month: '2026-12', failures: 0, retentionDays: 1, summary });
    expect(html).not.toMatch(/<img>|<b>/);
  });

  it('accepts only a real month', async () => {
    const url = await startProxy();
    for (const month of ['2026-13', '2026-1', '../2026-12', '2026-12/..', '', '2026-12&month=2026-11']) {
      for (const page of ['/api/evidence', '/api/evidence/report.csv', '/evidence/report']) {
        const { status } = await fetch(`${url}${page}?month=${month}`);
        expect([400, 403]).toContain(status);
      }
    }
    expect((await fetch(`${url}/api/evidence?month=1999-01`)).status).toBe(200);
  });

  it('answers only local callers and lets no other site read the answer', async () => {
    const url = await startProxy();
    for (const page of ['/api/evidence', '/api/evidence/report.csv', '/evidence/report']) {
      const status = await new Promise((resolve) => {
        http.get(url + page, { headers: { Host: 'evil.example' } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        });
      });
      expect(status).toBe(403);
      const res = await fetch(url + page, { headers: { Origin: 'http://evil.example' } });
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });
});
