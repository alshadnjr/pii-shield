import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addToRecord, readRecord } from '../extension/src/record.js';
import { applySpans, createSession } from '../extension/src/session.js';
import { chatIdOf } from '../extension/src/sites.js';

/** A stand-in for chrome.storage.local. @param {Record<string, any>} [data] */
const fakeStorage = (data = {}) => ({
  data,
  get: async () => structuredClone(data),
  set: async (/** @type {Record<string, unknown>} */ items) => void Object.assign(data, structuredClone(items)),
  remove: async (/** @type {string[]} */ keys) => keys.forEach((key) => delete data[key]),
});

const NOW = new Date('2026-12-30T10:00:00Z');
const LETTER = 'Patient: Zorvan Thakral, phone +91 98765 43210, Aadhaar 2345 6789 0124, mail zorvan@example.com';

describe('extension session', () => {
  it('hides a message, keeps the numbers for the whole chat, and restores a reply', () => {
    const session = createSession();
    const hide = (/** @type {string} */ text) => applySpans(text, session.hide(text));
    expect(hide(LETTER)).toBe(
      'Patient: [PERSON_NAME_1], phone [PHONE_1], Aadhaar [AADHAAR_1], mail [EMAIL_1]'
    );
    expect(hide('Call 9876543210 or 9123456780')).toBe('Call [PHONE_1] or [PHONE_2]');
    expect(session.restore('Call [PHONE_1], not [PHONE_9]')).toBe('Call +91 98765 43210, not [PHONE_9]');
    expect(session.count('[PHONE_1] [PHONE_2] [EMAIL_1] [EMAIL_7]')).toEqual({ PHONE: 2, EMAIL: 1 });
    expect(createSession().restore('[PHONE_1]')).toBe('[PHONE_1]');
  });

  it('finds nothing in a text that was already hidden', () => {
    const session = createSession();
    const hidden = applySpans(LETTER, session.hide(LETTER));
    expect(session.hide(hidden)).toEqual([]);
  });

  it('does not reuse a number that is already on the page from before a reload', () => {
    const session = createSession();
    const [{ placeholder }] = session.hide('Call 9876543210', () => 'We called [PHONE_1] yesterday');
    expect(placeholder).toBe('[PHONE_2]');
    expect(session.restore('[PHONE_1]')).toBe('[PHONE_1]');
  });

  it('tells chats apart by their address', () => {
    expect(['/', '/c/ab-12', '/uc/ab-12', '/g/g-1/c/ab-12', '/app', '/app/9f', '/gem/coach/9f'].map(chatIdOf)).toEqual([
      '', 'ab-12', 'ab-12', 'ab-12', '', '9f', '9f',
    ]);
  });
});

describe('extension record', () => {
  it('stores counts and types only, even when it is handed more', async () => {
    const storage = fakeStorage();
    const session = createSession();
    const counts = session.count(applySpans(LETTER, session.hide(LETTER)));
    const careless = { ...counts, value: '9876543210', PHONE_1: 1, SSN: '123-45-6789', PAN: -1, IFSC: 1.5 };
    await addToRecord(storage, 'chatgpt.com', /** @type {any} */ (careless), NOW);
    expect(storage.data).toEqual({
      'record:2026-12:chatgpt.com': { EMAIL: 1, AADHAAR: 1, PHONE: 1, PERSON_NAME: 1 },
    });
  });

  it('adds up a month, joins the sites, and drops months older than a year', async () => {
    const storage = fakeStorage({
      paused: { 'chatgpt.com': true },
      'record:2025-11:chatgpt.com': { PHONE: 9 },
      'record:2025-12:chatgpt.com': { PHONE: 2 },
    });
    await addToRecord(storage, 'chatgpt.com', { PHONE: 1 }, NOW);
    await addToRecord(storage, 'chatgpt.com', { PHONE: 2, PAN: 1 }, NOW);
    await addToRecord(storage, 'gemini.google.com', { PHONE: 4 }, NOW);
    expect(readRecord(storage.data)).toEqual({
      '2025-12': { PHONE: 2 },
      '2026-12': { PHONE: 7, PAN: 1 },
    });
    expect(storage.data.paused).toEqual({ 'chatgpt.com': true });
  });
});

it('asks for storage and the two sites, and nothing else', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../extension/public/manifest.json', import.meta.url), 'utf8'));
  expect(manifest.permissions).toEqual(['storage']);
  expect(manifest.content_scripts.map((/** @type {any} */ script) => script.matches)).toEqual([
    ['https://chatgpt.com/*', 'https://gemini.google.com/*'],
  ]);
  for (const key of ['host_permissions', 'optional_permissions', 'optional_host_permissions', 'background', 'web_accessible_resources', 'externally_connectable']) {
    expect(manifest).not.toHaveProperty(key);
  }
  expect(manifest.content_security_policy.extension_pages).toContain("connect-src 'none'");
});
