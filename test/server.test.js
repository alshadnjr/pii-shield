import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidVerhoeff } from '../src/detectors/aadhaar.js';
import {
  DEFAULT_HOST,
  buildUpstreamChatCompletionsUrl,
  createApp,
  startServer,
} from '../src/server.js';

/**
 * @typedef {object} RecordedUpstreamRequest
 * @property {string | undefined} method
 * @property {string | undefined} url
 * @property {http.IncomingHttpHeaders} headers
 * @property {string} bodyText
 */

function makeFakeAadhaar(prefix11 = '23456789012') {
  for (let d = 0; d <= 9; d += 1) {
    const candidate = `${prefix11}${d}`;
    if (isValidVerhoeff(candidate)) {
      return `${candidate.slice(0, 4)} ${candidate.slice(4, 8)} ${candidate.slice(8, 12)}`;
    }
  }
  throw new Error('Failed to generate fake Verhoeff Aadhaar');
}

/**
 * @param {http.Server} server
 * @returns {Promise<string>}
 */
function listenServer(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Expected TCP address from mock server');
      }
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

/**
 * @param {http.Server} server
 * @returns {Promise<void>}
 */
function closeServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

describe('PII Shield HTTP server', () => {
  /** @type {http.Server} */
  let upstreamServer;
  /** @type {string} */
  let upstreamBaseUrl;
  /** @type {RecordedUpstreamRequest[]} */
  let upstreamRequests;
  /** @type {(req: http.IncomingMessage, bodyText: string, res: http.ServerResponse) => void} */
  let upstreamHandler;

  /** @type {http.Server} */
  let redirectTargetServer;
  /** @type {string} */
  let redirectTargetUrl;
  /** @type {number} */
  let redirectTargetHits;

  /** @type {{ log: any, warn: any, error: any }} */
  let consoleSpy;
  /** @type {string[]} */
  let capturedConsole;

  beforeAll(async () => {
    redirectTargetHits = 0;
    redirectTargetServer = http.createServer((_req, res) => {
      redirectTargetHits += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ leaked_redirect: true }));
    });
    redirectTargetUrl = await listenServer(redirectTargetServer);

    upstreamRequests = [];
    upstreamHandler = (_req, _bodyText, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'chatcmpl-default', choices: [] }));
    };

    upstreamServer = http.createServer((req, res) => {
      /** @type {Buffer[]} */
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const bodyText = Buffer.concat(chunks).toString('utf8');
        upstreamRequests.push({
          method: req.method,
          url: req.url,
          headers: { ...req.headers },
          bodyText,
        });
        upstreamHandler(req, bodyText, res);
      });
    });
    upstreamBaseUrl = await listenServer(upstreamServer);
  });

  afterAll(async () => {
    await closeServer(upstreamServer);
    await closeServer(redirectTargetServer);
  });

  beforeEach(() => {
    upstreamRequests = [];
    redirectTargetHits = 0;
    capturedConsole = [];
    /** @param {...unknown} args */
    const recordLog = (...args) => {
      capturedConsole.push(args.map(String).join(' '));
    };
    consoleSpy = {
      log: vi.spyOn(console, 'log').mockImplementation(recordLog),
      warn: vi.spyOn(console, 'warn').mockImplementation(recordLog),
      error: vi.spyOn(console, 'error').mockImplementation(recordLog),
    };
  });

  afterEach(() => {
    consoleSpy.log.mockRestore();
    consoleSpy.warn.mockRestore();
    consoleSpy.error.mockRestore();
  });

  it('serves GET /health without touching upstream', async () => {
    const app = createApp({ upstreamUrl: upstreamBaseUrl });
    const server = http.createServer(app);
    const baseUrl = await listenServer(server);

    try {
      const res = await fetch(`${baseUrl}/health`);
      const body = await res.json();
      expect(res.status).toBe(200);
      expect(body).toEqual({ status: 'ok', service: 'pii-shield' });
      expect(upstreamRequests).toHaveLength(0);
    } finally {
      await closeServer(server);
    }
  });

  it('builds upstream URL strictly from UPSTREAM_URL', () => {
    expect(buildUpstreamChatCompletionsUrl('https://api.openai.com')).toBe(
      'https://api.openai.com/v1/chat/completions'
    );
    expect(buildUpstreamChatCompletionsUrl('https://proxy.example.com/v1/')).toBe(
      'https://proxy.example.com/v1/chat/completions'
    );
    expect(() => buildUpstreamChatCompletionsUrl('ftp://bad.example.com')).toThrow();
  });

  it('masks all PII, strips extra headers and fields, restores response round-trip, and drops unallowlisted response fields', async () => {
    const fakeEmail = 'alice.fake@example.com';
    const fakePhone = '+91 98765 43210';
    const fakeAadhaar = makeFakeAadhaar();
    const fakePan = 'ABCDE1234F';
    const fakeCard = '4111-1111-1111-1111';
    const fakeApiKey = 'Bearer fake-test-api-key-999';

    /** @type {Record<string, string>} */
    let capturedFetchHeaders = {};
    /** @type {typeof globalThis.fetch} */
    const wrappedFetch = (url, init) => {
      capturedFetchHeaders = /** @type {Record<string, string>} */ (init?.headers ?? {});
      return globalThis.fetch(url, init);
    };

    upstreamHandler = (_req, bodyText, res) => {
      const sent = JSON.parse(bodyText);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-test-1',
          object: 'chat.completion',
          created: 1734360000,
          model: sent.model,
          system_fingerprint: 'should-be-dropped',
          x_extra_top_field: 'unrestored-[EMAIL_1]',
          choices: [
            {
              index: 0,
              x_choice_extra: 'should-drop',
              message: {
                role: 'assistant',
                x_msg_extra: 'should-drop',
                refusal: 'Refusal for [EMAIL_1]',
                content:
                  'User [EMAIL_1], phone [PHONE_1], Aadhaar [AADHAAR_1], PAN [PAN_1], card [CREDIT_CARD_1].',
              },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: 25,
            completion_tokens: 18,
            total_tokens: 43,
            extra_text: 'drop-me',
          },
        })
      );
    };

    const app = createApp({ upstreamUrl: upstreamBaseUrl, fetchImpl: wrappedFetch });
    const server = http.createServer(app);
    const baseUrl = await listenServer(server);

    try {
      const res = await fetch(`${baseUrl}/v1/chat/completions?override=https://evil.example`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: fakeApiKey,
          Cookie: 'session=secret-cookie-value',
          'X-User-Secret': fakeEmail,
          'X-Forwarded-Host': 'evil.example',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.1,
          response_format: { type: 'json_schema', schema: fakeEmail },
          user: fakeEmail,
          stop: [`CALL ${fakePhone}`],
          messages: [
            {
              role: 'user',
              name: fakeEmail,
              extra_hidden: fakePan,
              content: [
                { type: 'text', text: `Email ${fakeEmail}, Phone ${fakePhone}` },
                { type: 'text', text: `IDs ${fakeAadhaar}, ${fakePan}, Card ${fakeCard}` },
              ],
            },
          ],
        }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();

      // Upstream saw exactly one request to the configured path only
      expect(upstreamRequests).toHaveLength(1);
      expect(upstreamRequests[0].url).toBe('/v1/chat/completions');

      // Upstream headers were built from scratch with only Content-Type and Authorization
      expect(Object.keys(capturedFetchHeaders).sort()).toEqual(['Authorization', 'Content-Type']);
      expect(capturedFetchHeaders.Authorization).toBe(fakeApiKey);
      expect(capturedFetchHeaders['Content-Type']).toBe('application/json');
      expect(upstreamRequests[0].headers.cookie).toBeUndefined();
      expect(upstreamRequests[0].headers['x-user-secret']).toBeUndefined();
      expect(upstreamRequests[0].headers['x-forwarded-host']).toBeUndefined();

      // Zero raw PII left the proxy
      const upstreamRawBody = upstreamRequests[0].bodyText;
      for (const secret of [fakeEmail, fakePhone, fakeAadhaar, fakePan, fakeCard]) {
        expect(upstreamRawBody).not.toContain(secret);
      }

      const upstreamJson = JSON.parse(upstreamRawBody);
      expect(upstreamJson).not.toHaveProperty('response_format');
      expect(upstreamJson).not.toHaveProperty('user');
      // A system note explains the placeholders, then comes the caller's own message
      expect(upstreamJson.messages).toHaveLength(2);
      expect(upstreamJson.messages[0].role).toBe('system');
      expect(upstreamJson.messages[1]).not.toHaveProperty('extra_hidden');
      expect(upstreamJson.messages[1].name).toBe('[EMAIL_1]');
      expect(upstreamJson.stop).toEqual(['CALL [PHONE_1]']);
      expect(upstreamJson.messages[1].content).toEqual([
        { type: 'text', text: 'Email [EMAIL_1], Phone [PHONE_1]' },
        { type: 'text', text: 'IDs [AADHAAR_1], [PAN_1], Card [CREDIT_CARD_1]' },
      ]);

      // Response keeps only allowlisted fields and restores placeholders
      expect(Object.keys(json).sort()).toEqual([
        'choices',
        'created',
        'id',
        'model',
        'object',
        'usage',
      ]);
      expect(json).not.toHaveProperty('system_fingerprint');
      expect(json).not.toHaveProperty('x_extra_top_field');
      expect(json.choices[0]).not.toHaveProperty('x_choice_extra');
      expect(json.choices[0].message).not.toHaveProperty('x_msg_extra');
      expect(json.usage).toEqual({
        prompt_tokens: 25,
        completion_tokens: 18,
        total_tokens: 43,
      });
      expect(json.choices[0].message.content).toBe(
        `User ${fakeEmail}, phone ${fakePhone}, Aadhaar ${fakeAadhaar}, PAN ${fakePan}, card ${fakeCard}.`
      );
      expect(json.choices[0].message.refusal).toBe(`Refusal for ${fakeEmail}`);

      for (const line of capturedConsole) {
        for (const secret of [fakeEmail, fakePhone, fakeAadhaar, fakePan, fakeCard, 'fake-test-api-key-999']) {
          expect(line).not.toContain(secret);
        }
      }
    } finally {
      await closeServer(server);
    }
  });

  it('rejects bad JSON, unsupported content types, oversized payloads, streaming, and tool calls with zero upstream calls and no leaks', async () => {
    const fakeEmail = 'leak-check-44@example.com';
    const fakeKey = 'Bearer fake-secret-bearer-777';
    const app = createApp({ upstreamUrl: upstreamBaseUrl, maxBodySize: 200 });
    const server = http.createServer(app);
    const baseUrl = await listenServer(server);

    try {
      // 1. Unsupported Content-Type
      const r1 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', Authorization: fakeKey },
        body: `hello ${fakeEmail}`,
      });
      expect(r1.status).toBe(400);
      const b1Text = await r1.text();
      expect(b1Text).not.toContain(fakeEmail);
      expect(b1Text).not.toContain('fake-secret-bearer-777');

      // 2. Malformed JSON
      const r2 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: `{"model":"gpt-4o-mini","secret":"${fakeEmail}",`,
      });
      expect(r2.status).toBe(400);
      const b2Text = await r2.text();
      expect(JSON.parse(b2Text).error.message).toBe('Invalid JSON request body.');
      expect(b2Text).not.toContain(fakeEmail);

      // 3. Oversized body (> 200 bytes)
      const r3 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: `${fakeEmail} `.repeat(20) }],
        }),
      });
      expect(r3.status).toBe(413);
      const b3Text = await r3.text();
      expect(b3Text).not.toContain(fakeEmail);

      // 4. Streaming rejected
      const r4 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          stream: true,
          messages: [{ role: 'user', content: fakeEmail }],
        }),
      });
      expect(r4.status).toBe(400);

      // 5. Tool calls rejected
      const r5 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          tools: [{ type: 'function', function: { name: 'lookup' } }],
          messages: [{ role: 'user', content: fakeEmail }],
        }),
      });
      expect(r5.status).toBe(400);

      // 6. Invalid model type rejected
      const r6 = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: JSON.stringify({
          model: 42,
          messages: [{ role: 'user', content: fakeEmail }],
        }),
      });
      expect(r6.status).toBe(400);

      expect(upstreamRequests).toHaveLength(0);

      for (const line of capturedConsole) {
        expect(line).not.toContain(fakeEmail);
        expect(line).not.toContain('fake-secret-bearer-777');
      }
    } finally {
      await closeServer(server);
    }
  });

  it('never follows upstream redirects, hides raw upstream error bodies, and handles timeouts cleanly', async () => {
    const fakeKey = 'Bearer fake-upstream-key-111';
    const app = createApp({ upstreamUrl: upstreamBaseUrl, upstreamTimeoutMs: 120 });
    const server = http.createServer(app);
    const baseUrl = await listenServer(server);

    try {
      // 1. Upstream 302 redirect is rejected, never followed
      upstreamHandler = (_req, _bodyText, res) => {
        res.writeHead(302, { Location: `${redirectTargetUrl}/steal` });
        res.end();
      };
      const redirectRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      });
      expect(redirectRes.status).toBe(502);
      expect(redirectTargetHits).toBe(0);

      // 2. Upstream 500 error text is never leaked to caller or console
      const upstreamSecretText = 'RAW_UPSTREAM_FAILURE Bearer fake-upstream-key-111';
      upstreamHandler = (_req, _bodyText, res) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: upstreamSecretText } }));
      };
      const errRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      });
      expect(errRes.status).toBe(502);
      const errBody = await errRes.text();
      expect(errBody).not.toContain('RAW_UPSTREAM_FAILURE');
      expect(errBody).not.toContain('fake-upstream-key-111');

      // 3. Upstream timeout returns 504
      upstreamHandler = (_req, _bodyText, res) => {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ choices: [] }));
          }
        }, 400);
      };
      const timeoutRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: fakeKey },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      });
      expect(timeoutRes.status).toBe(504);

      for (const line of capturedConsole) {
        expect(line).not.toContain('RAW_UPSTREAM_FAILURE');
        expect(line).not.toContain('fake-upstream-key-111');
      }
    } finally {
      await closeServer(server);
    }
  });

  it('hardcodes host to 127.0.0.1 with no HOST env override to 0.0.0.0', async () => {
    expect(DEFAULT_HOST).toBe('127.0.0.1');
    const prevHost = process.env.HOST;
    process.env.HOST = '0.0.0.0';
    const server = startServer({ port: 0, upstreamUrl: upstreamBaseUrl });
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const addr = server.address();
      expect(addr && typeof addr === 'object' ? addr.address : null).toBe('127.0.0.1');
    } finally {
      if (prevHost === undefined) {
        delete process.env.HOST;
      } else {
        process.env.HOST = prevHost;
      }
      await closeServer(server);
    }
  });

  it('aborts chunked streaming requests once MAX_BODY_SIZE is exceeded without buffering full body', async () => {
    const app = createApp({ upstreamUrl: upstreamBaseUrl, maxBodySize: 120 });
    const server = http.createServer(app);
    const baseUrl = await listenServer(server);

    try {
      /** @type {{ status: number | undefined, body: string }} */
      const result = await new Promise((resolve) => {
        const parsed = new URL(`${baseUrl}/api/preview`);
        const req = http.request(
          {
            hostname: parsed.hostname,
            port: parsed.port,
            path: parsed.pathname,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Transfer-Encoding': 'chunked',
            },
          },
          (res) => {
            /** @type {Buffer[]} */
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
              req.destroy();
              resolve({
                status: res.statusCode,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          }
        );

        req.on('error', () => {
          // Socket reset after 413 response while stream is still open is expected
        });

        // Write prefix + chunk exceeding 120 bytes, then intentionally keep stream open (never calling req.end())
        req.write('{"prompt":"alice@example.com ');
        req.write('x'.repeat(250));
      });

      expect(result.status).toBe(413);
      expect(result.body).not.toContain('alice@example.com');
    } finally {
      await closeServer(server);
    }
  });

  it('POST /api/preview masks offline with zero upstream calls, no CORS, no API key, and no logs', async () => {
    const fakeEmail = 'preview.alice@example.com';
    const fakePhone = '+91 98765 43210';
    const fakeAadhaar = makeFakeAadhaar();
    const fakePan = 'ABCDE1234F';
    const fakeCard = '4111-1111-1111-1111';

    let fetchCallCount = 0;
    /** @type {typeof globalThis.fetch} */
    const failIfUpstreamCalled = async () => {
      fetchCallCount += 1;
      throw new Error('Upstream must never be called by /api/preview');
    };

    const app = createApp({
      upstreamUrl: upstreamBaseUrl,
      maxBodySize: 300,
      fetchImpl: failIfUpstreamCalled,
    });
    const server = http.createServer(app);
    const baseUrl = await listenServer(server);

    try {
      const prompt = `Contact ${fakeEmail}, ${fakePhone}, PAN ${fakePan}, Aadhaar ${fakeAadhaar}, card ${fakeCard}.`;

      // Preflight OPTIONS must not grant CORS
      const preflight = await fetch(`${baseUrl}/api/preview`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.example',
          'Access-Control-Request-Method': 'POST',
        },
      });
      expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
      expect(preflight.headers.get('access-control-allow-methods')).toBeNull();

      // Valid request requires no Authorization header and sets no CORS headers
      const res = await fetch(`${baseUrl}/api/preview`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
        },
        body: JSON.stringify({ prompt }),
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();

      const data = await res.json();
      expect(data.original).toBe(prompt);
      expect(data.maskedPrompt).toBe(
        'Contact [EMAIL_1], [PHONE_1], PAN [PAN_1], Aadhaar [AADHAAR_1], card [CREDIT_CARD_1].'
      );
      const upstreamPayloadJson = JSON.stringify(data.upstreamPayload);
      for (const secret of [fakeEmail, fakePhone, fakeAadhaar, fakePan, fakeCard]) {
        expect(data.maskedPrompt).not.toContain(secret);
        expect(upstreamPayloadJson).not.toContain(secret);
      }
      expect(data.upstreamPayload).toEqual({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: expect.stringContaining('[EMAIL_1]') },
          { role: 'user', content: data.maskedPrompt },
        ],
      });
      expect(data.countsByType).toEqual({
        EMAIL: 1,
        PHONE: 1,
        AADHAAR: 1,
        PAN: 1,
        CREDIT_CARD: 1,
      });
      expect(data.totalMasked).toBe(5);
      expect(data.simulatedReply.masked).toContain('[EMAIL_1]');
      expect(data.simulatedReply.masked).not.toContain(fakeEmail);
      expect(data.simulatedReply.restored).toContain(fakeEmail);
      expect(data.simulatedReply.restored).toContain(fakeCard);

      // A second request uses its own isolated placeholder map with no shared state
      const secondEmail = 'second.bob@example.com';
      const secondRes = await fetch(`${baseUrl}/api/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: `Email ${secondEmail}` }),
      });
      expect(secondRes.status).toBe(200);
      const secondData = await secondRes.json();
      expect(secondData.maskedPrompt).toBe('Email [EMAIL_1]');
      expect(secondData.simulatedReply.restored).toContain(secondEmail);
      expect(secondData.simulatedReply.restored).not.toContain(fakeEmail);

      // Invalid prompt, bad JSON, wrong Content-Type, and oversized payload fail closed
      const emptyRes = await fetch(`${baseUrl}/api/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '   ' }),
      });
      expect(emptyRes.status).toBe(400);

      const wrongTypeRes = await fetch(`${baseUrl}/api/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: prompt,
      });
      expect(wrongTypeRes.status).toBe(400);

      const badJsonRes = await fetch(`${baseUrl}/api/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: `{"prompt":"${fakeEmail}`,
      });
      expect(badJsonRes.status).toBe(400);
      expect(await badJsonRes.text()).not.toContain(fakeEmail);

      const oversizedRes = await fetch(`${baseUrl}/api/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: `${fakeEmail} `.repeat(30) }),
      });
      expect(oversizedRes.status).toBe(413);
      expect(await oversizedRes.text()).not.toContain(fakeEmail);

      expect(fetchCallCount).toBe(0);
      expect(upstreamRequests).toHaveLength(0);
      for (const line of capturedConsole) {
        for (const secret of [fakeEmail, fakePhone, fakeAadhaar, fakePan, fakeCard]) {
          expect(line).not.toContain(secret);
        }
      }
    } finally {
      await closeServer(server);
    }
  });

  /**
   * Starts an ephemeral HTTP server backed by an isolated os.tmpdir() static directory
   * and guarantees server + temp directory cleanup after each test case.
   * @param {(ctx: { baseUrl: string, tmpStaticDir: string, sendRawGet: (rawPath: string) => Promise<string> }) => Promise<void>} fn
   */
  async function withStaticFixtureServer(fn) {
    const tmpStaticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pii-shield-static-'));
    fs.writeFileSync(path.join(tmpStaticDir, 'index.html'), '<!doctype html><title>PII Shield</title>');
    const app = createApp({ upstreamUrl: upstreamBaseUrl, staticDir: tmpStaticDir });
    const server = http.createServer(app);
    const baseUrl = await listenServer(server);
    const parsed = new URL(baseUrl);

    /**
     * Sends raw un-normalized HTTP request paths over TCP so Node fetch does not strip '..' first.
     * @param {string} rawPath
     * @returns {Promise<string>}
     */
    const sendRawGet = (rawPath) =>
      new Promise((resolve, reject) => {
        const socket = net.connect(Number(parsed.port), parsed.hostname, () => {
          socket.write(`GET ${rawPath} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
        });
        /** @type {Buffer[]} */
        const chunks = [];
        socket.on('data', (c) => chunks.push(typeof c === 'string' ? Buffer.from(c) : c));
        socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        socket.on('error', reject);
      });

    try {
      await fn({ baseUrl, tmpStaticDir, sendRawGet });
    } finally {
      await closeServer(server);
      fs.rmSync(tmpStaticDir, { recursive: true, force: true });
    }
  }

  it('serves static / and non-/api GET SPA fallback same-origin with no CORS headers', async () => {
    await withStaticFixtureServer(async ({ baseUrl }) => {
      const homeRes = await fetch(`${baseUrl}/`, {
        headers: { Origin: 'https://evil.example' },
      });
      expect(homeRes.status).toBe(200);
      expect(homeRes.headers.get('access-control-allow-origin')).toBeNull();
      expect(await homeRes.text()).toContain('<title>PII Shield</title>');

      const spaRes = await fetch(`${baseUrl}/playground-view`, {
        headers: { Origin: 'https://evil.example' },
      });
      expect(spaRes.status).toBe(200);
      expect(spaRes.headers.get('access-control-allow-origin')).toBeNull();
      expect(await spaRes.text()).toContain('<title>PII Shield</title>');
    });
  });

  it('returns JSON 404 for unknown /api/* GET routes and non-GET routes without SPA fallback', async () => {
    await withStaticFixtureServer(async ({ baseUrl }) => {
      const missingApi = await fetch(`${baseUrl}/api/does-not-exist`);
      expect(missingApi.status).toBe(404);
      const errJson = await missingApi.json();
      expect(errJson.error?.message).toBe('Route not found.');

      const postUnknown = await fetch(`${baseUrl}/playground-view`, { method: 'POST' });
      expect(postUnknown.status).toBe(404);
    });
  });

  it('rejects single- and double-encoded path traversal attempts with 403 Forbidden', async () => {
    await withStaticFixtureServer(async ({ sendRawGet }) => {
      for (const badPath of [
        '/../package.json',
        '/%2e%2e/package.json',
        '/%2e%2e%2fpackage.json',
        '/%252e%252e/package.json',
        '/%252e%252e%252fpackage.json',
        '/assets/../package.json',
      ]) {
        const rawResp = await sendRawGet(badPath);
        expect(rawResp).toContain('HTTP/1.1 403 Forbidden');
        expect(rawResp).not.toContain('"pii-shield"');
      }
    });
  });

  it('rejects dotfiles and dot-directories (/.env, /.git/config) with 403 Forbidden', async () => {
    await withStaticFixtureServer(async ({ tmpStaticDir, sendRawGet }) => {
      fs.writeFileSync(path.join(tmpStaticDir, '.env'), 'FAKE_DOTENV_TOKEN=no_leak\n');
      fs.mkdirSync(path.join(tmpStaticDir, '.git'));
      fs.writeFileSync(
        path.join(tmpStaticDir, '.git', 'config'),
        '[core]\nrepositoryformatversion = 0\n'
      );

      for (const dotPath of ['/.env', '/.git/config']) {
        const rawResp = await sendRawGet(dotPath);
        expect(rawResp).toContain('HTTP/1.1 403 Forbidden');
        expect(rawResp).not.toContain('FAKE_DOTENV_TOKEN');
        expect(rawResp).not.toContain('repositoryformatversion');
      }
    });
  });

  it('rejects null bytes (400), malformed percent encodings (400), and URIs over 2048 chars (414)', async () => {
    await withStaticFixtureServer(async ({ sendRawGet }) => {
      expect(await sendRawGet('/foo%00.js')).toContain('HTTP/1.1 400 Bad Request');
      expect(await sendRawGet('/bad%ZZpath')).toContain('HTTP/1.1 400 Bad Request');
      expect(await sendRawGet(`/${'a'.repeat(2100)}`)).toContain('HTTP/1.1 414 URI Too Long');
    });
  });

  it('rejects symlinks pointing outside staticDir with 403 Forbidden', async () => {
    await withStaticFixtureServer(async ({ baseUrl, tmpStaticDir }) => {
      const outsideSecretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pii-shield-outside-'));
      const outsideSecretFile = path.join(outsideSecretDir, 'outside-secret.txt');
      fs.writeFileSync(outsideSecretFile, 'EXTERNAL_SYMLINK_LEAK');
      fs.symlinkSync(outsideSecretFile, path.join(tmpStaticDir, 'escape-link.txt'));

      try {
        const symRes = await fetch(`${baseUrl}/escape-link.txt`);
        expect(symRes.status).toBe(403);
        const symText = await symRes.text();
        expect(symText).not.toContain('EXTERNAL_SYMLINK_LEAK');
      } finally {
        fs.rmSync(outsideSecretDir, { recursive: true, force: true });
      }
    });
  });
});
