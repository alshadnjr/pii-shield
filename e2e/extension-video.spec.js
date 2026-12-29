import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { POPUP_URL, openEyes, openExtension } from './extension-helpers.js';

const size = { width: 1280, height: 720 };

test('extension demo video', async () => {
  const { context, page, received } = await openExtension({ viewport: size, recordVideo: { dir: 'test-results', size } });
  /** @param {string} text @param {number} seconds */
  const say = async (text, seconds) => {
    await page.evaluate((caption) => {
      const bar = document.querySelector('#caption') ?? document.createElement('p');
      bar.id = 'caption';
      bar.textContent = caption;
      Object.assign(/** @type {HTMLElement} */ (bar).style, {
        position: 'fixed', top: '0', left: '0', right: '0', margin: '0', padding: '12px 24px', zIndex: '9',
        background: '#2e1f2e', color: '#fdf9f8', font: '600 20px/1.4 Arial, sans-serif', textAlign: 'center',
      });
      document.body.style.paddingTop = '52px';
      document.body.append(bar);
    }, text);
    await page.waitForTimeout(seconds * 1000);
  };

  await page.goto('https://chatgpt.com/');
  const eyes = await openEyes(page);
  await say('PII Shield browser extension, on a mock chat page with made-up data', 3.5);
  await say('1. The staff types a message with real details', 1);
  await page.locator('#box').click();
  await page.keyboard.type(
    'Write a discharge summary for patient Riya Kapoor, Aadhaar 2345 6789 0124, ABHA 91-1234-5678-9012, phone +91 98765 43210.',
    { delay: 45 }
  );
  await page.waitForTimeout(1500);
  await page.keyboard.press('Enter');
  await expect.poll(() => received.length).toBe(1);
  await say('2. The details are hidden before the message is sent. The server gets placeholders only.', 7);
  await say('3. "Show real values" puts them back into the reply, on this screen only', 2);
  await eyes.pressToggle();
  await expect.poll(eyes.realValues).toContain('Riya Kapoor');
  await page.waitForTimeout(6000);
  await eyes.pressToggle();
  await say('4. One more click hides them again', 3.5);

  await page.goto(POPUP_URL);
  await page.evaluate(() => {
    Object.assign(document.body.style, { width: '340px', margin: '0 auto', zoom: '1.15' });
  });
  await say('5. The popup: pause a site, and monthly counts without any value', 7);

  const video = await page.video()?.path();
  await context.close();
  if (video) fs.renameSync(video, 'test-results/extension-demo.webm');
});
