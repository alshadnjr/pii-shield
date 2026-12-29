import regularFont from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2?inline';
import boldFont from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2?inline';
import logo from '../../web/public/favicon.svg?raw';
import { typeLabel } from '../../web/src/data/typeLabels.js';
import appStyles from '../../web/src/styles/app.css?raw';
import tokens from '../../web/src/styles/tokens.css?raw';

// Colours, fonts, buttons and tables come from the playground. Only the place on the page is new.
const PLACE = `
.notice { position: fixed; top: 72px; right: 16px; z-index: 2147483647; width: 300px; max-width: calc(100vw - 32px);
  padding: 14px 16px; gap: 10px; color: var(--text-primary); font: 14px/1.5 var(--font-sans); }
.notice summary { display: flex; align-items: center; gap: 10px; min-height: 44px; font-weight: 600; cursor: pointer; }
.notice summary svg { flex-shrink: 0; width: 28px; height: 28px; }
.notice .composer-hint { margin-top: 10px; }
.notice .btn { width: 100%; margin-top: 12px; }
`;

function loadFonts() {
  for (const [weight, url] of [['400', regularFont], ['600', boldFont]]) {
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0));
    document.fonts.add(new FontFace('IBM Plex Sans', bytes, { weight }));
  }
}

/**
 * The small card on the page: what was hidden, by type and count, and the switch for real values.
 * It never holds a value.
 * @param {{ onToggle: (isOn: boolean) => void }} options
 */
export function createNotice({ onToggle }) {
  const host = document.createElement('pii-shield-notice');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(tokens + appStyles + PLACE);
  shadow.adoptedStyleSheets = [sheet];

  const card = document.createElement('details');
  card.className = 'notice composer-card';
  const summary = document.createElement('summary');
  summary.append(new DOMParser().parseFromString(logo, 'image/svg+xml').documentElement);
  const title = document.createElement('span');
  title.setAttribute('role', 'status');
  summary.append(title);
  const table = document.createElement('table');
  table.className = 'evidence-table';
  const note = document.createElement('p');
  note.className = 'composer-hint';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn';
  toggle.textContent = 'Show real values';
  toggle.setAttribute('aria-pressed', 'false');
  toggle.addEventListener('click', () => {
    const isOn = toggle.getAttribute('aria-pressed') !== 'true';
    toggle.setAttribute('aria-pressed', String(isOn));
    toggle.textContent = isOn ? 'Hide real values' : 'Show real values';
    onToggle(isOn);
  });
  card.append(summary, table, note, toggle);
  shadow.append(card);

  /** @param {string} heading @param {string} text */
  function show(heading, text) {
    if (!host.isConnected) {
      loadFonts();
      document.documentElement.append(host);
    }
    card.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    title.textContent = heading;
    note.textContent = text;
    card.open = true;
  }

  return {
    /** @param {import('./session.js').Counts} counts */
    showHidden(counts) {
      const rows = Object.entries(counts);
      const total = rows.reduce((sum, [, count]) => sum + count, 0);
      table.replaceChildren(
        ...rows.map(([type, count]) => {
          const row = document.createElement('tr');
          const name = document.createElement('th');
          name.scope = 'row';
          name.textContent = typeLabel(type);
          const cell = document.createElement('td');
          cell.textContent = String(count);
          row.append(name, cell);
          return row;
        })
      );
      show(
        `${total} ${total === 1 ? 'value' : 'values'} hidden`,
        'Some private data may be missed. Files and images are not checked.'
      );
    },
    showBlocked() {
      table.replaceChildren();
      show('Not sent', 'PII Shield could not hide everything. Remove the private data, or pause PII Shield for this site.');
    },
  };
}
