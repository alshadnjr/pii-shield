import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const EXTENSION = fileURLToPath(new URL('../extension/dist', import.meta.url));
const MOCK_PAGE = fs.readFileSync(new URL('./mock-chat.html', import.meta.url), 'utf8');

/** A pretend answer that repeats the placeholders it was given. @param {string} received */
function answerTo(received) {
  const tokens = [...new Set(received.match(/\[[A-Z_]+_\d+\]/g) ?? [])];
  const [first = 'the patient'] = tokens;
  return (
    `<p>Discharge summary for <strong>${first}</strong>: discharged in good health.</p>` +
    `<ul>${tokens.map((token) => `<li>${token} is noted</li>`).join('')}</ul>` +
    `<table><tbody><tr><th>Contact</th><td>${tokens.at(-1) ?? 'none'}</td></tr></tbody></table>`
  );
}

/**
 * Starts Chromium with the unpacked extension. The two chat addresses are answered from a local
 * file, so the real sites are never contacted.
 * @param {import('@playwright/test').BrowserContextOptions} [options]
 */
export async function openExtension(options = {}) {
  const context = await chromium.launchPersistentContext('', {
    ...options,
    headless: true,
    channel: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? undefined : 'chromium',
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: [
      `--disable-extensions-except=${EXTENSION}`,
      `--load-extension=${EXTENSION}`,
      // Nothing listens here, so whatever is not answered below cannot reach the network
      '--proxy-server=http://127.0.0.1:9',
    ],
  });
  /** @type {string[]} what the pretend chat server got */
  const received = [];
  /** @type {string[]} every other address that anything asked for */
  const otherRequests = [];
  await context.route(/^https?:/, (route) => {
    const request = route.request();
    const { hostname, pathname } = new URL(request.url());
    if (!['chatgpt.com', 'gemini.google.com'].includes(hostname)) {
      otherRequests.push(request.url());
      return route.abort();
    }
    if (pathname === '/mock-api') {
      received.push(request.postData() ?? '');
      return route.fulfill({ contentType: 'text/html', body: answerTo(received.at(-1) ?? '') });
    }
    if (request.resourceType() === 'document') {
      return route.fulfill({ contentType: 'text/html', body: MOCK_PAGE });
    }
    if (pathname !== '/favicon.ico') otherRequests.push(request.url());
    return route.fulfill({ status: 404 });
  });
  const page = context.pages()[0] ?? (await context.newPage());
  return { context, page, received, otherRequests };
}

/** Chrome makes the id of an unpacked extension from its folder: a hash, written with the letters a to p. */
const extensionId = createHash('sha256')
  .update(EXTENSION)
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
export const POPUP_URL = `chrome-extension://${extensionId}/popup.html`;

/**
 * Reads everything on screen, also inside closed shadow roots, which neither the page nor Playwright can open.
 * @param {import('@playwright/test').Page} page
 */
export async function openEyes(page) {
  const session = await page.context().newCDPSession(page);

  /** @param {string} rootName @returns {Promise<any[]>} the nodes in closed shadow roots below an element */
  async function closedNodes(rootName) {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    /** @type {any[]} */
    const found = [];
    /** @param {any} node @param {boolean} isInside @param {boolean} isClosed */
    const walk = (node, isInside, isClosed) => {
      const inside = isInside || node.localName === rootName;
      if (inside && isClosed) found.push(node);
      for (const child of node.children ?? []) walk(child, inside, isClosed);
      for (const shadow of node.shadowRoots ?? []) walk(shadow, inside, isClosed || shadow.shadowRootType === 'closed');
    };
    walk(root, false, false);
    return found;
  }

  /** @param {string} rootName */
  const closedText = async (rootName) =>
    (await closedNodes(rootName)).flatMap(({ nodeName, nodeValue }) => (nodeName === '#text' ? [nodeValue] : [])).join(' ');

  return {
    /** The text of the PII Shield card, one space between its parts. */
    notice: () => closedText('pii-shield-notice'),
    /** The restored text of the replies. */
    realValues: () => closedText('main'),
    async pressToggle() {
      const button = (await closedNodes('pii-shield-notice')).find(({ localName }) => localName === 'button');
      const { model } = await session.send('DOM.getBoxModel', { nodeId: button.nodeId });
      const [x1, y1, , , x2, y2] = model.border;
      await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 12 });
      await page.mouse.click((x1 + x2) / 2, (y1 + y2) / 2);
    },
  };
}
