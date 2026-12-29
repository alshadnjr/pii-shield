import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { startClinicDemo } from '../scripts/demo-clinic.js';

const OUT = new URL('../docs/demo/', import.meta.url).pathname;

test('clinic demo video', async ({ page }) => {
  fs.mkdirSync(OUT, { recursive: true });
  const demo = await startClinicDemo();
  let stills = 0;
  /** @param {string} name @param {number} seconds */
  const show = async (name, seconds) => {
    await page.waitForTimeout(1000);
    stills += 1;
    await page.screenshot({ path: `${OUT}${stills}-${name}.png` });
    await page.waitForTimeout(seconds * 1000);
  };
  /** @param {import('@playwright/test').Locator} target */
  const scrollTo = (target) =>
    target.evaluate((element) => {
      const top = element.getBoundingClientRect().top + window.scrollY - 24;
      window.scrollTo({ top, behavior: 'smooth' });
    });

  try {
    // Real requests through the proxy, as a clinic's own app would send them, fill the evidence log
    for (const desk of ['front-desk', 'front-desk', 'front-desk', 'billing', 'billing', 'pharmacy']) {
      await demo.send(desk);
    }
    await demo.send('billing', 'Invoice for asha.fake@example.com, PAN ABCDE1234F, a/c no 556677889900');
    await demo.send('front-desk', undefined, { tools: [] });

    await page.goto(demo.url, { waitUntil: 'networkidle' });
    await show('open', 5);

    await page.getByRole('button', { name: 'Use the clinic letter' }).click();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await show('clinic-letter', 8);

    await page.getByRole('button', { name: 'Hide my private data' }).click();
    const seen = page.getByRole('heading', { name: 'What the AI sees' });
    await expect(seen).toBeVisible();
    await expect(page.locator('mark', { hasText: '[ABHA_NUMBER_1]' }).first()).toBeVisible();
    await page.waitForTimeout(1500);
    await scrollTo(page.locator('.diff-grid'));
    await show('what-the-ai-sees', 11);

    await scrollTo(page.locator('.results-region > .inspector-pane'));
    await show('restored-answer', 9);

    await page.getByRole('tab', { name: 'Evidence' }).click();
    await expect(page.getByText('Download CSV')).toBeVisible();
    await scrollTo(page.locator('.results-panel'));
    await show('evidence', 12);

    const download = page.waitForEvent('download');
    const csv = page.getByRole('link', { name: 'Download CSV' });
    await scrollTo(page.locator('.evidence-counts'));
    await page.waitForTimeout(1000);
    await csv.hover();
    await csv.click();
    expect((await download).suggestedFilename()).toMatch(/^pii-shield-evidence-\d{4}-\d\d\.csv$/);
    await show('csv-downloaded', 3);

    // A new tab would be a second video, so the report opens in this one
    const report = page.getByRole('link', { name: 'Open printable report' });
    await report.evaluate((link) => link.removeAttribute('target'));
    await report.click();
    await expect(page.getByRole('heading', { name: /PII Shield records/ })).toBeVisible();
    await show('printable-report', 7);
    await scrollTo(page.getByRole('heading', { name: 'By desk' }));
    await page.waitForTimeout(6000);
  } finally {
    await page.close();
    await page.video()?.saveAs(`${OUT}privacyshield-clinic-demo.webm`);
    demo.stop();
  }
});
