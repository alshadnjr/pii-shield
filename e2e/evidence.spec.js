import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { startClinicDemo } from '../scripts/demo-clinic.js';

/** @type {Awaited<ReturnType<typeof startClinicDemo>>} */
let demo;
test.beforeEach(async () => {
  demo = await startClinicDemo();
});
test.afterEach(() => demo.stop());

const NOTE =
  'Records for your DPDP files. This shows what PII Shield hid. It is not a legal certificate.';

/** Lowest text contrast in an element, against the first solid background behind each text. */
const lowestContrast = (/** @type {Element} */ root) => {
  const rgb = (/** @type {string} */ color) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const light = (/** @type {string} */ color) => {
    const [r, g, b] = rgb(color).map((c) =>
      c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const texts = [...root.querySelectorAll('*')].filter((element) =>
    [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim())
  );
  return Math.min(
    ...texts.map((element) => {
      /** @type {Element | null} */
      let behind = element;
      while (behind && getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)') {
        behind = behind.parentElement;
      }
      const a = light(getComputedStyle(element).color);
      const b = light(getComputedStyle(behind ?? document.body).backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    })
  );
};

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  for (const colorScheme of /** @type {const} */ (['light', 'dark'])) {
    test(`Evidence at ${viewport.width}x${viewport.height} in ${colorScheme}: counts, contrast, targets, keyboard`, async ({
      browser,
    }) => {
      await demo.send('front-desk');
      await demo.send('billing', 'a@example.com, PAN ABCDE1234F, passport A1234567, DOB 12/05/1990');
      await demo.send('front-desk', 'hi', { tools: [] });
      const context = await browser.newContext({ viewport, colorScheme });
      const page = await context.newPage();
      /** @type {string[]} */
      const problems = [];
      page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('request', (request) => {
        if (!request.url().startsWith(demo.url)) problems.push(request.url());
      });
      await page.goto(demo.url, { waitUntil: 'networkidle' });

      await page.getByRole('tab', { name: 'Try it' }).focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('tab', { name: 'Evidence' })).toBeFocused();
      await expect(page.getByText(NOTE, { exact: true })).toBeVisible();
      await expect(page.locator('.evidence-counts .count-cell')).toHaveText([
        'Requests protected2',
        'Values hidden10',
        'Refused1',
        'Log failures0',
      ]);

      const types = page.locator('.evidence-table').first().locator('tbody tr');
      await expect(types).toHaveCount(7);
      await page.keyboard.press('Tab');
      await expect(page.getByLabel('Month (UTC)')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Show all' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(types).toHaveCount(10);
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Download CSV' })).toBeVisible();

      const panel = page.locator('.results-panel');
      await page.waitForTimeout(300);
      expect(await panel.evaluate(lowestContrast)).toBeGreaterThanOrEqual(4.5);
      for (const control of await panel.locator('button, a, select').all()) {
        const box = await control.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
        expect(box?.width).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      const download = page.waitForEvent('download');
      await page.getByRole('link', { name: 'Download CSV' }).click();
      const csv = fs.readFileSync(await (await download).path(), 'utf8');
      expect(csv.trim().split('\r\n')).toHaveLength(4);
      expect(csv).not.toContain('Riya');

      const popup = page.waitForEvent('popup');
      await page.getByRole('link', { name: 'Open printable report' }).click();
      const report = await popup;
      await expect(report.getByText(NOTE)).toBeVisible();
      // The page policy must allow its own style
      expect(await report.evaluate(() => getComputedStyle(document.querySelector('table') ?? document.body).borderCollapse)).toBe('collapse');
      expect(problems).toEqual([]);
      await context.close();
    });
  }
}

test('shows loading, an empty month, an error with retry, and the setting when the log is off', async ({
  page,
}) => {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  await page.route('**/api/evidence', async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(demo.url, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Evidence' }).click();
  await expect(page.getByLabel('Loading the evidence log')).toBeVisible();
  release();
  await expect(page.getByText('No requests in this month yet')).toBeVisible();
  await expect(page.getByText(NOTE, { exact: true })).toBeVisible();

  await page.unrouteAll();
  await page.route('**/api/evidence', (route) => route.fulfill({ status: 500, body: '{}' }));
  await page.getByRole('tab', { name: 'Try it' }).click();
  await page.getByRole('tab', { name: 'Evidence' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not read the evidence log');
  await page.unrouteAll();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No requests in this month yet')).toBeVisible();

  // Checking a message leads back to its result
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.getByRole('heading', { name: 'The answer' })).toBeVisible();

  await page.route('**/api/settings', (route) =>
    route.fulfill({ json: { types: ['EMAIL'], disabledTypes: [], findsNames: false } })
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Evidence' }).click();
  await expect(page.getByText('The evidence log is off. To turn it on, set EVIDENCE_LOG=on')).toBeVisible();
});

test('the clinic letter fills the box, and both ABHA forms are hidden', async ({ page }) => {
  await page.goto(demo.url, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Use the clinic letter' }).click();
  await expect(page.getByLabel('Your message (use made-up data only)')).toBeFocused();
  await page.getByRole('button', { name: 'Hide my private data' }).click();
  const seen = page.locator('.inspector-pane-model .mono-block');
  await expect(seen).toContainText('ABHA [ABHA_NUMBER_1], ABHA address [ABHA_ADDRESS_1]');
  await expect(seen).not.toContainText('riya.k');
});
