import http from 'node:http';
import { expect, test } from '@playwright/test';
import express from 'express';
import { SAMPLE_FAKE_PROMPT } from '../web/src/data/samplePrompts.js';
import { createApp } from '../src/server.js';

/**
 * Computes relative luminance and WCAG 2.1 contrast ratio from CSS `rgb(r, g, b)` strings.
 * @param {string} cssColor
 * @returns {[number, number, number]}
 */
const CONSTRAST_HELPER_SOURCE = `
function parseRgb(color) {
  const m = /rgba?\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+)/i.exec(color || '');
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function luminance(rgb) {
  const linear = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
function contrastRatio(fg, bg) {
  const l1 = luminance(parseRgb(fg));
  const l2 = luminance(parseRgb(bg));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
function effectiveBackground(el) {
  let cur = el;
  while (cur) {
    const bg = getComputedStyle(cur).backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
      return bg;
    }
    cur = cur.parentElement;
  }
  return getComputedStyle(document.body).backgroundColor;
}
`;

/** @type {http.Server | null} */
let server = null;
let baseUrl = '';

test.beforeAll(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((/** @type {(value?: unknown) => void} */ resolve) => {
    server?.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind local server on 127.0.0.1');
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.afterAll(async () => {
  if (!server) return;
  const active = server;
  await new Promise((/** @type {(value?: unknown) => void} */ resolve) => {
    active.close(() => resolve());
  });
});

/**
 * Attaches network/console guards proving localhost-only offline operation.
 * @param {import('@playwright/test').Page} page
 * @param {{ allowApiError?: boolean }} [opts]
 */
function attachTelemetryGuards(page, opts = {}) {
  /** @type {string[]} */
  const consoleErrors = [];
  /** @type {string[]} */
  const pageErrors = [];
  /** @type {string[]} */
  const externalRequests = [];
  /** @type {string[]} */
  const failedRequests = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('request', (req) => {
    const reqUrl = req.url();
    if (!reqUrl.startsWith(baseUrl) && !reqUrl.startsWith('data:') && !reqUrl.startsWith('blob:')) {
      externalRequests.push(reqUrl);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !(opts.allowApiError && res.url().includes('/api/preview'))) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  return { consoleErrors, pageErrors, externalRequests, failedRequests };
}

for (const vp of [
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'mobile-390x844', width: 390, height: 844 },
]) {
  for (const theme of /** @type {const} */ (['light', 'dark'])) {
    test(`${vp.name} in ${theme} mode: contrast >= 4.5:1, hit areas >= 44px, zero overflow, zero external hosts`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        colorScheme: theme,
      });
      const page = await context.newPage();
      const guards = attachTelemetryGuards(page);

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator(`[data-theme="${theme}"]`).waitFor();

      // Empty state visible initially
      await expect(page.getByRole('heading', { name: 'Your result appears here' })).toBeVisible();

      // Load fake sample data and wait for populated state
      await page.getByRole('button', { name: 'Try an example' }).click();
      await expect(page.getByRole('heading', { name: 'The answer' })).toBeVisible();
      await expect(page.getByText('alice.fake@example.com').first()).toBeVisible();
      await expect(page.locator('.reply-subpanel').nth(0)).toContainText('[EMAIL_1]');
      await expect(page.locator('.reply-subpanel').nth(1)).toContainText('alice.fake@example.com');

      const metrics = await page.evaluate((helperSrc) => {
        const fn = new Function(
          `${helperSrc}
          const buttons = Array.from(document.querySelectorAll('button, summary'));
          const smallTargets = buttons
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { label: (el.textContent || '').trim(), width: r.width, height: r.height };
            })
            .filter((item) => item.width < 44 || item.height < 44);

          const measure = (selector) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const fg = getComputedStyle(el).color;
            const bg = effectiveBackground(el);
            return Number(contrastRatio(fg, bg).toFixed(2));
          };

          return {
            overflow: document.documentElement.scrollWidth > window.innerWidth,
            localStorageLength: window.localStorage.length,
            sessionStorageLength: window.sessionStorage.length,
            smallTargets,
            contrasts: {
              bodyText: measure('.mono-block'),
              mutedText: measure('.composer-hint'),
              accentText: measure('.btn-primary'),
              regularButton: measure('.btn:not(.btn-primary):not(.btn-quiet)'),
              quietButton: measure('.btn-quiet'),
            },
          };
        `
        );
        return fn();
      }, CONSTRAST_HELPER_SOURCE);

      console.log(`MEASURED[${vp.name}][${theme}]:`, JSON.stringify(metrics.contrasts));

      expect(metrics.overflow).toBe(false);
      expect(metrics.smallTargets).toEqual([]);
      expect(metrics.localStorageLength).toBe(0);
      expect(metrics.sessionStorageLength).toBe(0);

      for (const [label, ratio] of Object.entries(metrics.contrasts)) {
        expect(ratio, `${vp.name} ${theme} contrast for ${label}`).toBeGreaterThanOrEqual(4.5);
      }

      expect(guards.externalRequests).toEqual([]);
      expect(guards.consoleErrors).toEqual([]);
      expect(guards.pageErrors).toEqual([]);
      expect(guards.failedRequests).toEqual([]);

      await context.close();
    });
  }
}

test('keyboard-only flow, Ctrl/Cmd+Enter submit, Escape closes modal returning focus, reduced motion, loading and error states', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const guards = attachTelemetryGuards(page, { allowApiError: true });

  await page.goto(baseUrl, { waitUntil: 'networkidle' });

  // Verify reduced motion zeroes CSS transition durations
  const reducedDuration = await page.evaluate(() => {
    const pane = document.querySelector('.prompt-input');
    return pane ? parseFloat(getComputedStyle(pane).transitionDuration) : 0;
  });
  expect(reducedDuration).toBeLessThanOrEqual(0.001);

  // Keyboard Tab order: Privacy notice -> Theme toggle -> Prompt input -> Hide my private data
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Privacy notice' })).toBeFocused();

  // Open Privacy notice via keyboard Enter, check dialog focus, close on Escape, check focus return
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close privacy notice' })).toBeFocused();
  // Tab and Shift+Tab stay inside the open dialog
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Close privacy notice' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Close privacy notice' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Privacy notice' })).toBeFocused();

  // Tab to theme toggle and then to textarea
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /Switch to dark theme/i })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Your message (use made-up data only)')).toBeFocused();

  // Empty submit triggers clear accessible validation error
  const submitShortcut = process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter';
  await page.keyboard.press(submitShortcut);
  await expect(page.getByRole('alert')).toContainText('Write a message first');

  // Type fake prompt and verify loading skeleton state before populated response
  /** @type {((value?: unknown) => void) | undefined} */
  let releaseDelay;
  const delayGate = new Promise((/** @type {(value?: unknown) => void} */ resolve) => {
    releaseDelay = resolve;
  });
  await page.route('**/api/preview', async (route) => {
    await delayGate;
    await route.continue();
  });

  await page.getByLabel('Your message (use made-up data only)').fill(SAMPLE_FAKE_PROMPT);
  await page.keyboard.press(submitShortcut);

  await expect(page.locator('[aria-busy="true"][aria-label="Masking in progress"]')).toBeVisible();
  const unlock = /** @type {((value?: unknown) => void) | undefined} */ (releaseDelay);
  unlock?.();
  await expect(page.getByRole('heading', { name: 'The answer' })).toBeVisible();
  await expect(page.getByText('Show the technical details')).toBeVisible();

  await page.unroute('**/api/preview');

  // Assert zero console/page/external errors across all normal interactive & loading flows
  expect(guards.externalRequests).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.pageErrors).toEqual([]);

  // Force API error and confirm alert appears while preserving textarea input
  await page.route('**/api/preview', (route) =>
    route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Simulated backend outage.' } }),
    })
  );
  await page.getByRole('button', { name: 'Hide my private data' }).click();
  await expect(page.getByRole('alert')).toContainText('Simulated backend outage.');
  await expect(page.getByLabel('Your message (use made-up data only)')).toHaveValue(SAMPLE_FAKE_PROMPT);

  expect(guards.externalRequests).toEqual([]);
  expect(guards.pageErrors).toEqual([]);

  await context.close();
});

test('warns that data may be missed, clears old results on edit, and marks only real placeholders', async ({
  page,
}) => {
  const guards = attachTelemetryGuards(page);
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  const input = page.getByLabel('Your message (use made-up data only)');
  const inspect = page.getByRole('button', { name: 'Hide my private data' });

  await input.fill('My friend typed [EMAIL_1] here');
  await inspect.click();
  await expect(page.getByText('Nothing was hidden.', { exact: true })).toBeVisible();
  await expect(page.getByText(/Some private data may be missed/)).toBeVisible();
  await expect(page.locator('mark')).toHaveCount(0);

  await input.fill('Card 4111 1111 1111 1111 12/27, pay alice@okaxis');
  await expect(page.getByRole('heading', { name: 'Your message changed' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The answer' })).toHaveCount(0);

  await inspect.click();
  await expect(page.getByText(/Some private data may be missed/)).toBeVisible();
  await expect(page.locator('.count-cell', { hasText: 'UPI' })).toContainText('1');
  await expect(page.locator('mark').first()).toHaveText('[CREDIT_CARD_1]');

  expect(guards.externalRequests).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.failedRequests).toEqual([]);
});

test('data type switches change the preview and stay usable by keyboard', async ({ page }) => {
  const guards = attachTelemetryGuards(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.getByLabel('Your message (use made-up data only)').fill('9876543210 a@example.com');
  await page.getByRole('button', { name: 'Hide my private data' }).click();
  await expect(page.locator('mark').first()).toHaveText('[PHONE_1]');

  await page.getByText(/What to hide \(19 of 19 on\)/).click();
  await page.getByRole('checkbox', { name: 'Phone' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { name: 'Your message changed' })).toBeVisible();
  await expect(page.getByText('DISABLED_TYPES=PHONE')).toBeVisible();

  await page.getByRole('button', { name: 'Hide my private data' }).click();
  await expect(page.locator('mark').first()).toHaveText('[EMAIL_1]');
  await expect(page.locator('mark', { hasText: 'PHONE' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.failedRequests).toEqual([]);
});

test('a count chip dims the other placeholders, and the setup guide builds the settings', async ({ page }) => {
  const guards = attachTelemetryGuards(page);
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Try an example' }).click();
  await page.getByRole('button', { name: /^Phone/ }).click();
  await expect(page.locator('mark:not(.token-dim)').first()).toHaveText('[PHONE_1]');
  await expect(page.locator('mark.token-dim').first()).toHaveText('[EMAIL_1]');
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(page.locator('mark.token-dim')).toHaveCount(0);

  const next = page.getByRole('button', { name: 'Continue' });
  await expect(next).toBeDisabled();
  await page.getByRole('radio', { name: /Python/ }).check();
  await next.click();
  await expect(page.getByRole('heading', { name: 'What should stay readable?' })).toBeFocused();
  await page.getByRole('checkbox', { name: 'IP addresses' }).check();
  await next.click();
  await page.getByRole('radio', { name: /local model/ }).check();
  await next.click();
  await expect(page.getByText('DISABLED_TYPES=IP_ADDRESS')).toBeVisible();
  await expect(page.getByText(/^NAME_MODEL=|NAME_MODEL=gemma4/)).toBeVisible();
  await expect(page.getByText(/base_url="http:\/\/127\.0\.0\.1:3000\/v1"/)).toBeVisible();

  expect(guards.externalRequests).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
});

test('public demo masks inside the browser and sends nothing', async ({ page }) => {
  // Served from a sub-folder, as GitHub Pages does. Needs "npm run build:demo" first.
  const demoApp = express();
  demoApp.use('/pii-shield', express.static(new URL('../web/dist-demo', import.meta.url).pathname));
  const demoServer = http.createServer(demoApp);
  await new Promise((resolve) => demoServer.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (demoServer.address());

  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const requests = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('request', (request) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`));

  try {
    await page.goto(`http://127.0.0.1:${port}/pii-shield/`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Live Demo')).toBeVisible();
    await page.getByRole('button', { name: 'Try an example' }).click();
    await expect(page.locator('mark').first()).toHaveText('[EMAIL_1]');
    await expect(page.locator('.reply-subpanel').nth(1)).toContainText('alice.fake@example.com');
    expect(requests.filter((line) => !line.startsWith('GET /pii-shield/'))).toEqual([]);
    expect(requests.join()).not.toContain('api');
    expect(problems).toEqual([]);
  } finally {
    await page.close();
    demoServer.closeAllConnections();
    demoServer.close();
  }
});
