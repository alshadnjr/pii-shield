import http from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { createApp } from '../src/server.js';

/** @type {http.Server[]} */
let servers = [];

/**
 * @param {http.RequestListener} listener
 * @returns {Promise<string>}
 */
async function listen(listener) {
  const server = http.createServer(listener);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  servers = [];
});

/**
 * @param {string} proxyUrl
 * @param {RequestInit & { body?: string }} [init]
 */
const ask = (proxyUrl, init) =>
  fetch(`${proxyUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
    ...init,
  });

/** @type {http.RequestListener} sends headers and half a body, then nothing */
const stall = (_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.write('{"choices":[');
};

it('times out when the model stalls half way through the body', async () => {
  const proxyUrl = await listen(createApp({ upstreamUrl: await listen(stall), upstreamTimeoutMs: 150 }));
  const res = await ask(proxyUrl);
  expect(res.status).toBe(504);
});

it('stops the model call when the caller leaves', async () => {
  /** @type {(value: string) => void} */
  let report = () => {};
  const upstreamClosed = new Promise((resolve) => {
    report = resolve;
  });
  const caller = new AbortController();
  const upstreamUrl = await listen((req, res) => {
    res.on('close', () => report('closed'));
    stall(req, res);
    caller.abort();
  });
  const proxyUrl = await listen(createApp({ upstreamUrl, upstreamTimeoutMs: 60_000 }));
  await expect(ask(proxyUrl, { signal: caller.signal })).rejects.toThrow();
  expect(await upstreamClosed).toBe('closed');
});

it('relays useful upstream errors without their text', async () => {
  let status = 404;
  const upstreamUrl = await listen((_req, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Retry-After': '7' });
    res.end(JSON.stringify({ error: { message: 'RAW TEXT', code: 'model_not_found' } }));
  });
  const proxyUrl = await listen(createApp({ upstreamUrl }));

  const missing = await ask(proxyUrl);
  expect(missing.status).toBe(404);
  const body = await missing.json();
  expect(body.error.code).toBe('model_not_found');
  expect(body.error.message).toContain('could not find this model');
  expect(JSON.stringify(body)).not.toContain('RAW TEXT');

  status = 429;
  const limited = await ask(proxyUrl);
  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).toBe('7');
});

it('tells the caller which settings were not forwarded', async () => {
  const upstreamUrl = await listen((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
  });
  const proxyUrl = await listen(createApp({ upstreamUrl }));
  const res = await ask(proxyUrl, {
    body: JSON.stringify({ model: 'm', store: true, messages: [{ role: 'user', content: 'hi' }] }),
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('x-pii-shield-dropped-fields')).toBe('store');
});

it('accepts only local callers unless a host is allowed', async () => {
  const upstreamUrl = 'http://127.0.0.1:9';
  const strictUrl = await listen(createApp({ upstreamUrl }));
  const openUrl = await listen(createApp({ upstreamUrl, allowedHosts: ['host.docker.internal'] }));

  /**
   * @param {string} url
   * @param {string} host
   * @returns {Promise<number | undefined>}
   */
  const statusForHost = (url, host) =>
    new Promise((resolve, reject) => {
      http
        .get(`${url}/health`, { headers: { Host: host } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });

  expect(await statusForHost(strictUrl, 'evil.example')).toBe(403);
  expect(await statusForHost(strictUrl, 'localhost:3000')).toBe(200);
  expect(await statusForHost(strictUrl, 'host.docker.internal:3000')).toBe(403);
  expect(await statusForHost(openUrl, 'host.docker.internal:3000')).toBe(200);

  const foreign = await ask(strictUrl, {
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
  });
  expect(foreign.status).toBe(403);
});

it('sends security headers', async () => {
  const res = await fetch(`${await listen(createApp())}/health`);
  expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
});
