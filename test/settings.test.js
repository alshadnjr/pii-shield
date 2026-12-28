import { afterEach, describe, expect, it } from 'vitest';
import { PII_TYPES, detectPii } from '../src/detectors/index.js';
import { createNameFinder } from '../src/names.js';
import { createApp } from '../src/server.js';
import { chat, closeServers, listen, readJson } from './helpers.js';

afterEach(closeServers);

/** Starts a fake model server and records what it receives. */
async function startUpstream() {
  /** @type {any[]} */
  const received = [];
  const url = await listen(async (req, res) => {
    received.push(await readJson(req));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'Hi [PERSON_NAME_1]' } }] }));
  });
  return { url, received };
}

/** @param {unknown} content what the fake local name model answers */
const startNameModel = (content) =>
  listen(async (req, res) => {
    await readJson(req);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });

describe('switching data types off', () => {
  it('leaves only the chosen types unmasked', async () => {
    const { url, received } = await startUpstream();
    const proxyUrl = await listen(createApp({ upstreamUrl: url, disabledTypes: ['phone'] }));
    await chat(proxyUrl, { messages: [{ role: 'user', content: '9876543210 a@example.com' }] });
    expect(received[0].messages.at(-1).content).toBe('9876543210 [EMAIL_1]');
  });

  it('refuses an unknown type name', () => {
    expect(() => createApp({ disabledTypes: ['PHONES'] })).toThrow('Unknown data type');
  });

  it('lets the playground choose types for one preview', async () => {
    const proxyUrl = await listen(createApp({ disabledTypes: ['SSN'] }));
    const settings = await (await fetch(`${proxyUrl}/api/settings`)).json();
    expect(settings).toEqual({ types: PII_TYPES, disabledTypes: ['SSN'], findsNames: false });

    /** @param {unknown} disabledTypes */
    const preview = (disabledTypes) =>
      fetch(`${proxyUrl}/api/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'a@example.com', disabledTypes }),
      });
    expect((await (await preview(['EMAIL'])).json()).maskedPrompt).toBe('a@example.com');
    expect((await (await preview([])).json()).maskedPrompt).toBe('[EMAIL_1]');
    expect((await preview(['NOPE'])).status).toBe(400);
  });
});

describe('names and addresses', () => {
  const found = JSON.stringify({
    people: ['Priya Sharma'],
    addresses: ['42 MG Road, Bengaluru 560038'],
  });

  it('masks what the local model found and restores it', async () => {
    const { url, received } = await startUpstream();
    const proxyUrl = await listen(
      createApp({ upstreamUrl: url, nameModel: 'local', nameModelUrl: await startNameModel(found) })
    );
    const res = await chat(proxyUrl, {
      messages: [{ role: 'user', content: 'Priya Sharma, 42 MG Road,\nBengaluru 560038. PRIYA SHARMA' }],
    });
    expect(received[0].messages.at(-1).content).toBe(
      '[PERSON_NAME_1], [ADDRESS_1]. [PERSON_NAME_1]'
    );
    expect((await res.json()).choices[0].message.content).toBe('Hi Priya Sharma');
  });

  it.each([
    ['an answer that is cut off', '{"people":["Pri'],
    ['an answer without lists', '{}'],
  ])('sends nothing after %s', async (_case, answer) => {
    const { url, received } = await startUpstream();
    const proxyUrl = await listen(
      createApp({ upstreamUrl: url, nameModel: 'local', nameModelUrl: await startNameModel(answer) })
    );
    const res = await chat(proxyUrl, { messages: [{ role: 'user', content: 'Priya Sharma' }] });
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('Priya');
    expect(received).toHaveLength(0);
  });

  it('never sends the unmasked text to another computer', () => {
    const base = { timeoutMs: 1000, model: 'gemma4:e2b' };
    expect(() => createNameFinder({ ...base, baseUrl: 'http://example.com' })).toThrow('this computer');
    expect(() =>
      createNameFinder({ ...base, baseUrl: 'http://127.0.0.1:11434', model: 'gemma4:31b-cloud' })
    ).toThrow('cloud');
  });

  it('finds first names alone, but not the same letters in other words', () => {
    /** @type {import('../src/detectors/index.js').DetectOptions} */
    const options = { knownValues: [{ type: 'PERSON_NAME', value: 'Rose Will' }] };
    const values = detectPii('Rose Will and Rose; a rose will grow, Rosewood', options);
    expect(values.map(({ value }) => value)).toEqual(['Rose Will', 'Rose', 'rose will']);
  });
});
