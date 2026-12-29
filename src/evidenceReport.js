import { createHash } from 'node:crypto';
import { typeLabel } from '../web/src/data/typeLabels.js';

const STYLE = `
body { max-width: 720px; margin: 40px auto; padding: 0 20px; background: #fdf9f8; color: #2e1f2e; font: 16px/1.6 'IBM Plex Sans', sans-serif; }
h1 { font-size: 28px; line-height: 1.2; }
h2 { margin-top: 32px; font-size: 20px; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 8px 0; border-bottom: 1px solid #dcc6d2; text-align: left; }
th:not(:first-child), td:not(:first-child) { text-align: right; font-variant-numeric: tabular-nums; }
tr { break-inside: avoid; }
@media print { body { margin: 0; max-width: none; background: none; } }
`;

/** The page has no script and only this style, so its policy can block everything else. */
export const REPORT_POLICY = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** @param {unknown} value */
const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * @param {string} title
 * @param {string[]} head
 * @param {Array<Array<string | number>>} rows
 */
function table(title, head, rows) {
  if (rows.length === 0) return '';
  const cells = (/** @type {Array<string | number>} */ row, /** @type {string} */ tag) =>
    `<tr>${row.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('')}</tr>`;
  return `<h2>${escapeHtml(title)}</h2>
<table><thead>${cells(head, 'th')}</thead><tbody>${rows.map((row) => cells(row, 'td')).join('')}</tbody></table>`;
}

/**
 * @param {{ orgName: string, month: string, failures: number, retentionDays: number, summary: import('./evidence.js').EvidenceSummary }} data
 * @returns {string}
 */
export function renderReport({ orgName, month, failures, retentionDays, summary }) {
  const { outcomes, valuesHidden, byType, byDesk } = summary;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>PII Shield records ${escapeHtml(month)}</title><style>${STYLE}</style></head>
<body>
<h1>${orgName ? `${escapeHtml(orgName)}<br>` : ''}PII Shield records for ${escapeHtml(month)}</h1>
<p><strong>Records for your DPDP files. This shows what PII Shield hid. It is not a legal certificate.</strong></p>
${table('Totals', ['', 'Count'], [
  ['Requests protected', outcomes.sent],
  ['Values hidden', valuesHidden],
  ['Requests refused', outcomes.refused],
  ['Model server errors', outcomes.upstream_error],
  ['Log failures since the last start', failures],
])}
${table('By type', ['Type', 'Values hidden'], byType.map(({ type, count }) => [typeLabel(type), count]))}
${table('By desk', ['Desk', 'Requests', 'Values hidden'], byDesk.map(({ desk, requests, hidden }) => [desk || 'No desk label', requests, hidden]))}
<h2>How these records are made</h2>
<p>PII Shield adds one line for each request that an app sends through it. The line holds the time, the model name, the desk label, the result, and how many values of each type were hidden. It never holds the message, the answer, or any hidden value.</p>
<p>A request counts as protected when it was checked, private values that were found were hidden, and it was sent on. That includes requests where nothing was found. PII Shield can miss private data, and these counts cannot show what it missed.</p>
<p>Days and months follow UTC. Lines older than ${retentionDays} days are deleted.</p>
</body>
</html>
`;
}
