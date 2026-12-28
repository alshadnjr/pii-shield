import { afterEach, describe, expect, it } from 'vitest';
import { maskRequestPayload } from '../src/mask.js';
import { createApp } from '../src/server.js';
import { chat, closeServers, listen, readJson } from './helpers.js';

afterEach(closeServers);

const PROMPT = 'Mail alice@example.com, card 4111 1111 1111 1111';
const messages = [{ role: 'user', content: PROMPT }];

/**
 * @param {string} content
 * @param {string | null} [finish_reason]
 */
const event = (content, finish_reason = null) =>
  `data: ${JSON.stringify({ id: 'x', model: 'm', secret_field: 'drop', choices: [{ index: 0, delta: { content }, finish_reason }] })}\n\n`;

/** @param {string[]} parts raw text the fake model server writes, one write per part */
async function streamThroughProxy(parts, options = {}) {
  /** @type {any} */
  let received;
  const upstreamUrl = await listen(async (req, res) => {
    received = await readJson(req);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const part of parts) {
      res.write(part);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    res.end();
  });
  const proxyUrl = await listen(createApp({ upstreamUrl, ...options }));
  const res = await chat(proxyUrl, { stream: true, messages });
  const text = await res.text();
  const events = text
    .split('\n\n')
    .filter(Boolean)
    .map((line) => line.replace(/^data: /, ''));
  const chunks = events.filter((data) => data !== '[DONE]').map((data) => JSON.parse(data));
  return { res, text, events, chunks, received };
}

/** @param {any[]} chunks */
const contentOf = (chunks) =>
  chunks.map((chunk) => chunk.choices?.[0]?.delta.content ?? '').join('');

describe('streaming', () => {
  it('restores placeholders that are cut over several chunks', async () => {
    const { res, events, chunks, received, text } = await streamThroughProxy([
      event('Mail [EMA'),
      event('IL_'),
      event('1] and EMAIL'),
      event('_1, card \\[CREDIT\\_CARD'),
      event('\\_1\\]'),
      event('', 'stop'),
      'data: {"choices":[],"usage":{"total_tokens":5,"note":"x"}}\n\n',
      'data: [DONE]\n\n',
    ]);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(received.stream).toBe(true);
    expect(JSON.stringify(received)).not.toContain('alice');
    expect(contentOf(chunks)).toBe(
      'Mail alice@example.com and alice@example.com, card 4111 1111 1111 1111'
    );
    expect(chunks.find((chunk) => chunk.usage)?.usage).toEqual({ total_tokens: 5 });
    expect(events.at(-1)).toBe('[DONE]');
    expect(text).not.toContain('secret_field');
  });

  it('reads events cut in the middle of a line or a character', async () => {
    const whole = `${event('नमस्ते [EMAIL_1]', 'stop')}data: [DONE]\n\n`;
    const upstreamUrl = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const bytes = Buffer.from(whole);
      for (let i = 0; i < bytes.length; i += 7) res.write(bytes.subarray(i, i + 7));
      res.end();
    });
    const proxyUrl = await listen(createApp({ upstreamUrl }));
    const text = await (await chat(proxyUrl, { stream: true, messages })).text();
    expect(text).toContain('नमस्ते alice@example.com');
  });

  it('reports a broken stream instead of pretending it is complete', async () => {
    const { events } = await streamThroughProxy([event('Hello ')]);
    expect(events).not.toContain('[DONE]');
    expect(JSON.parse(/** @type {string} */ (events.at(-1))).error.type).toBe('proxy_error');
  });

  it('allows a long stream but stops a silent one', async () => {
    const slow = Array.from({ length: 60 }, () => event('a '));
    const long = await streamThroughProxy([...slow, event('', 'stop'), 'data: [DONE]\n\n'], {
      upstreamTimeoutMs: 200,
    });
    expect(long.events.at(-1)).toBe('[DONE]');

    const upstreamUrl = await listen((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(event('Hello '));
    });
    const proxyUrl = await listen(createApp({ upstreamUrl, upstreamTimeoutMs: 100 }));
    const text = await (await chat(proxyUrl, { stream: true, messages })).text();
    expect(text).toContain('timed out');
  });

  it('gives the same text for any way of cutting it', () => {
    const { createStreamRestorer, restoreText } = maskRequestPayload({ model: 'm', messages });
    const reply =
      'To [EMAIL_1], EMAIL_1; MY_EMAIL_1 EMAIL_12 [email 1] [link](x) [EMAIL_9] a[0] \\[EMAIL\\_1\\] [CREDIT_CARD_1]';
    for (let size = 1; size <= reply.length; size += 1) {
      const restorer = createStreamRestorer();
      let out = '';
      for (let i = 0; i < reply.length; i += size) out += restorer.push(reply.slice(i, i + size));
      expect(out + restorer.flush()).toBe(restoreText(reply));
    }
  });
});

it('lists models with known fields only', async () => {
  /** @type {string | undefined} */
  let path;
  const upstreamUrl = await listen((req, res) => {
    path = req.url;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'm1', created: 1, owned_by: 'me', path: '/private' }] }));
  });
  const proxyUrl = await listen(createApp({ upstreamUrl }));
  const res = await fetch(`${proxyUrl}/v1/models`);
  expect(path).toBe('/v1/models');
  expect(await res.json()).toEqual({
    object: 'list',
    data: [{ id: 'm1', object: 'model', created: 1, owned_by: 'me' }],
  });
});
