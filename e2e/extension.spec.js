import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { POPUP_URL, openEyes, openExtension } from './extension-helpers.js';

// Made-up data. "Thakral" is on no name list, so "patient" has to find it.
const LETTER =
  'Write to patient Zorvan Thakral, Aadhaar 2345 6789 0124, phone +91 98765 43210, mail zorvan.t@example.com';
const HIDDEN = 'Write to patient [PERSON_NAME_1], Aadhaar [AADHAAR_1], phone [PHONE_1], mail [EMAIL_1]';

/** @type {Awaited<ReturnType<typeof openExtension>>} */
let browser;
test.beforeEach(async () => {
  browser = await openExtension();
});
test.afterEach(async () => {
  expect(browser.otherRequests).toEqual([]);
  await browser.context.close();
});

/** @param {string} text */
async function write(text) {
  await browser.page.locator('#box').click();
  await browser.page.keyboard.type(text);
}

/** Everything the extension has stored. */
async function storedText() {
  const popup = await browser.context.newPage();
  await popup.goto(POPUP_URL);
  const stored = await popup.evaluate(() => /** @type {any} */ (globalThis).chrome.storage.local.get(null));
  await popup.close();
  return JSON.stringify(stored);
}

for (const url of ['https://chatgpt.com/', 'https://chatgpt.com/?signed-out', 'https://gemini.google.com/app']) {
  test(`${url.slice(8)}: hides before sending and shows real values on screen only`, async () => {
    const { page, received } = browser;
    await page.goto(url);
    const eyes = await openEyes(page);
    await write(LETTER);
    await page.keyboard.press('Enter');
    await expect.poll(() => received).toEqual([HIDDEN]);
    await expect.poll(eyes.notice).toContain('4 values hidden');
    expect(await eyes.notice()).toContain('Name 1 Aadhaar 1 Phone 1 Email 1');
    expect(await eyes.notice()).not.toContain('Zorvan');

    await expect(page.locator('.reply')).toContainText('[PERSON_NAME_1]');
    expect(await eyes.realValues()).toBe('');
    await eyes.pressToggle();
    await expect.poll(eyes.realValues).toContain('Zorvan Thakral');
    expect(await eyes.realValues()).toContain('+91 98765 43210');

    // The page itself, and so every script of the site, still has placeholders only
    const pageView = await page.evaluate(() => [
      document.documentElement.outerHTML,
      document.documentElement.innerText,
      document.documentElement.getHTML({ serializableShadowRoots: true }),
      [...document.querySelectorAll('*')].map((element) => element.shadowRoot?.textContent ?? '').join(''),
    ].join('\n'));
    for (const value of ['Zorvan', 'Thakral', '98765', '6789']) expect(pageView).not.toContain(value);

    await eyes.pressToggle();
    await expect.poll(eyes.realValues).toBe('');
    await expect(page.locator('.reply p')).toBeVisible();
  });
}

test('the send button, a second message and a new chat', async () => {
  const { page, received } = browser;
  await page.goto('https://chatgpt.com/');
  const eyes = await openEyes(page);
  await write('Call 98765 43210');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => received).toEqual(['Call [PHONE_1]']);
  await expect(page).toHaveURL(/first-chat/);

  await write('Not 91234 56780 but 98765 43210');
  await page.keyboard.press('Enter');
  await expect.poll(() => received.at(-1)).toBe('Not [PHONE_2] but [PHONE_1]');

  await write('Nothing private here');
  await page.keyboard.press('Enter');
  await expect.poll(() => received.at(-1)).toBe('Nothing private here');
  await eyes.pressToggle();
  await expect.poll(eyes.realValues).toContain('98765 43210');

  // Another chat has its own numbers and never shows a value of this one
  await page.evaluate(() => history.pushState(null, '', '/c/other-chat'));
  await write('Call 90000 11111');
  await page.keyboard.press('Enter');
  await expect.poll(() => received.at(-1)).toMatch(/^Call \[PHONE_\d\]$/);
  await expect.poll(eyes.realValues).toContain('90000 11111');
  expect(await eyes.realValues()).not.toContain('98765');
});

test('a pasted text is hidden at once', async () => {
  const { page, received } = browser;
  await page.goto('https://chatgpt.com/');
  await page.locator('#box').click();
  await page.evaluate((text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, LETTER);
  await expect(page.locator('#box')).toHaveText(HIDDEN);
  await page.keyboard.press('Enter');
  await expect.poll(() => received).toEqual([HIDDEN]);
  // Counted once, not again when it is sent
  expect(await storedText()).toContain('"PHONE":1');
});

test('nothing is sent when the text box cannot be changed', async () => {
  const { page, received } = browser;
  await page.goto('https://chatgpt.com/');
  const eyes = await openEyes(page);
  await write('Call 98765 43210');
  // An editor that puts its own text back after every change
  await page.locator('#box').evaluate((box) => {
    const text = box.textContent;
    box.addEventListener('input', () => { box.textContent = text; });
  });
  await page.keyboard.press('Enter');
  await expect.poll(eyes.notice).toContain('Not sent');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.waitForTimeout(500);
  expect(received).toEqual([]);
});

test('stores counts and types only, and the popup shows them', async () => {
  const { page, received } = browser;
  await page.goto('https://chatgpt.com/');
  await write(LETTER);
  await page.keyboard.press('Enter');
  await expect.poll(() => received.length).toBe(1);
  await expect.poll(storedText).toContain('PHONE');

  const month = new Date().toISOString().slice(0, 7);
  expect(JSON.parse(await storedText())).toEqual({
    [`record:${month}:chatgpt.com`]: { EMAIL: 1, AADHAAR: 1, PHONE: 1, PERSON_NAME: 1 },
  });
  const pageStorage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  expect(pageStorage).toBe('[{},{},""]');

  await page.goto(POPUP_URL);
  await page.setViewportSize({ width: 340, height: 600 });
  await expect(page.getByRole('row', { name: 'Aadhaar 1' })).toBeVisible();
  await expect(page.getByText('Records for your DPDP files.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('pausing one site leaves the other protected', async () => {
  const { page, received, context } = browser;
  const popup = await context.newPage();
  await page.goto('https://chatgpt.com/');
  await popup.goto(POPUP_URL);
  await popup.getByRole('checkbox', { name: 'ChatGPT' }).uncheck();
  await popup.waitForTimeout(200);

  await page.bringToFront();
  await write('Call 98765 43210');
  await page.keyboard.press('Enter');
  await expect.poll(() => received).toEqual(['Call 98765 43210']);
  await page.goto('https://gemini.google.com/app');
  await write('Call 98765 43210');
  await page.keyboard.press('Enter');
  await expect.poll(() => received.at(-1)).toBe('Call [PHONE_1]');

  await popup.getByRole('checkbox', { name: 'ChatGPT' }).check();
  await page.goto('https://chatgpt.com/');
  await write('Call 98765 43210');
  await page.keyboard.press('Enter');
  await expect.poll(() => received.at(-1)).toBe('Call [PHONE_1]');
});

test('the content script holds no code that could use the network', () => {
  const script = fs.readFileSync(new URL('../extension/dist/content.js', import.meta.url), 'utf8');
  expect(script).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|RTCPeerConnection|importScripts|\bimport\s*\(/);
});
