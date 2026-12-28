/**
 * @typedef {object} NormalizedText
 * @property {string} text
 * @property {(start: number, end: number) => { start: number, end: number }} toOriginal
 */

const SPACES = '\\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000';
const DASHES = '\\u2010-\\u2015\\u2043\\u2212\\uFE58\\uFE63';
const INVISIBLE = '\\u00AD\\u200B-\\u200F\\u202A-\\u202E\\u2060\\u2066-\\u2069\\uFEFF';

const SPECIAL_REGEX = new RegExp(
  [
    '\\\\u[0-9a-fA-F]{4}', // JSON escape such as \u0040
    '\\\\[nrt]', // JSON escape such as \n
    '%(?:20|2[BbDd]|40)', // URL-encoded space, plus, hyphen, at sign
    '&(?:nbsp|commat|#64|#160|#[xX]40);', // HTML entities
    `[${SPACES}${DASHES}${INVISIBLE}\\uFE6B\\uFF01-\\uFF5E]`,
    '(?![0-9])\\p{Nd}', // digits of other scripts, such as Devanagari
  ].join('|'),
  'gu'
);
const SPACE_REGEX = new RegExp(`^[${SPACES}]$`);
const DASH_REGEX = new RegExp(`^[${DASHES}]$`);
const INVISIBLE_REGEX = new RegExp(`^[${INVISIBLE}]$`);

/**
 * @param {string} token
 * @returns {string}
 */
function plainFormOf(token) {
  if (token.length === 6 && token.startsWith('\\u')) {
    const char = String.fromCharCode(Number.parseInt(token.slice(2), 16));
    return char === '\\' ? char : plainFormOf(char);
  }
  if (token.startsWith('\\')) return token === '\\t' ? '\t' : '\n';
  if (token.startsWith('%') && token.length === 3) {
    return String.fromCharCode(Number.parseInt(token.slice(1), 16));
  }
  if (token.startsWith('&') && token.length > 1) {
    return token === '&nbsp;' || token === '&#160;' ? ' ' : '@';
  }
  if (SPACE_REGEX.test(token)) return ' ';
  if (DASH_REGEX.test(token)) return '-';
  if (INVISIBLE_REGEX.test(token)) return '';
  if (token === '\uFE6B') return '@';

  const code = /** @type {number} */ (token.codePointAt(0));
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0);
  if (code > 0x7f && /^\p{Nd}$/u.test(token)) {
    // Unicode stores each script's digits as a run 0-9, so the offset in the run is the value.
    let zero = code;
    while (/^\p{Nd}$/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
    return String((code - zero) % 10);
  }
  return token;
}

/**
 * Rewrites look-alike characters (special spaces and dashes, invisible characters, digits of
 * other scripts, JSON/URL/HTML escapes) to plain ones so one set of patterns can match them all.
 * `toOriginal` converts a span of the plain text back to the matching span of the input.
 * @param {string} text
 * @returns {NormalizedText}
 */
export function normalizeText(text) {
  /** @type {Array<{ at: number, length: number, start: number, end: number }>} */
  const edits = [];
  let plain = '';
  let cursor = 0;

  for (const match of text.matchAll(SPECIAL_REGEX)) {
    const token = match[0];
    const replacement = plainFormOf(token);
    if (replacement === token) continue;
    plain += text.slice(cursor, match.index);
    cursor = match.index + token.length;
    edits.push({
      at: plain.length,
      length: replacement.length,
      start: match.index,
      end: cursor,
    });
    plain += replacement;
  }

  if (edits.length === 0) {
    return { text, toOriginal: (start, end) => ({ start, end }) };
  }
  plain += text.slice(cursor);

  /**
   * @param {number} index
   * @returns {{ start: number, end: number }}
   */
  function originalCharSpan(index) {
    let low = 0;
    let high = edits.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (edits[middle].at <= index) low = middle + 1;
      else high = middle;
    }
    const edit = edits[low - 1];
    if (!edit) return { start: index, end: index + 1 };
    if (index < edit.at + edit.length) return { start: edit.start, end: edit.end };
    const start = edit.end + (index - edit.at - edit.length);
    return { start, end: start + 1 };
  }

  return {
    text: plain,
    toOriginal: (start, end) => ({
      start: originalCharSpan(start).start,
      end: originalCharSpan(end - 1).end,
    }),
  };
}
