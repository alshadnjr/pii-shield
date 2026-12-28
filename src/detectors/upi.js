import { findLocalPartStart } from './email.js';

/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 */

const KNOWN_HANDLES = new Set(
  (
    'okaxis okhdfcbank okicici oksbi ybl ibl axl paytm ptyes ptaxis pthdfc ptsbi upi apl yapl rapl ' +
    'axisb axisbank axisgo hdfcbank icici sbi kotak kotak811 freecharge jupiteraxis fam idfcbank ' +
    'idfcfirst indus barodampay cnrb pnb unionbank uboi rbl federal fbl yesbank yespay airtel ' +
    'postbank waicici wahdfcbank waaxis wasbi slice superyes naviaxis tapicici timecosmos yescred ' +
    'mbk ikwik abfspay pingpay'
  ).split(' ')
);
const HANDLE_REGEX = /[A-Za-z][A-Za-z0-9]+(?![A-Za-z0-9-]|\.[A-Za-z0-9])/y;
const PHONE_NAME_REGEX = /^(?:91|0)?[6-9]\d{9}(?:-\d+)?$/;
const UPI_LABEL_REGEX = /\b(?:upi|vpa|gpay|google pay|phonepe|bhim)\b[^\n@]{0,40}$/i;

/**
 * Detects UPI payment ids such as name@okaxis. An unknown bank handle counts only when the name
 * is a mobile number or a word such as "UPI" stands before it.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectUpiIds(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];

  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    HANDLE_REGEX.lastIndex = at + 1;
    const handle = HANDLE_REGEX.exec(text);
    if (!handle) continue;
    const start = findLocalPartStart(text, at);
    if (start === at) continue;
    const isUpi =
      KNOWN_HANDLES.has(handle[0].toLowerCase()) ||
      PHONE_NAME_REGEX.test(text.slice(start, at)) ||
      UPI_LABEL_REGEX.test(text.slice(Math.max(0, start - 60), start));
    if (!isUpi) continue;
    const end = at + 1 + handle[0].length;
    matches.push({ type: 'UPI_ID', value: text.slice(start, end), start, end });
  }
  return matches;
}
