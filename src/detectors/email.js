/**
 * @typedef {'EMAIL' | 'PHONE' | 'AADHAAR' | 'PAN' | 'CREDIT_CARD' | 'UPI_ID' | 'GSTIN' | 'IFSC'
 *   | 'BANK_ACCOUNT' | 'PASSPORT' | 'VOTER_ID' | 'DRIVING_LICENCE' | 'DATE_OF_BIRTH' | 'SSN'
 *   | 'IP_ADDRESS' | 'SECRET' | 'PERSON_NAME' | 'ADDRESS'
 *   | 'ABHA_NUMBER' | 'ABHA_ADDRESS'} PiiType
 */

/**
 * @typedef {object} PiiMatch
 * @property {PiiType} type
 * @property {string} value
 * @property {number} start
 * @property {number} end
 */

const LOCAL_CHAR_REGEX = /[\p{L}\p{M}\p{N}._%+-]/u;
const WORD_CHAR_REGEX = /[\p{L}\p{M}\p{N}]/u;
const DOMAIN_REGEX =
  /(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?\.)+(?:xn--[A-Za-z0-9-]{2,59}|\p{L}[\p{L}\p{M}]+)/uy;

/**
 * Walks left from an "@" and returns where the name part before it starts.
 * @param {string} text
 * @param {number} at
 * @returns {number}
 */
export function findLocalPartStart(text, at) {
  let start = at;
  while (start > 0) {
    const char = text[start - 1];
    if (LOCAL_CHAR_REGEX.test(char)) {
      start -= 1;
    } else if (
      // An apostrophe counts only inside a name (o'brien), not as a quote mark
      (char === "'" || char === '\u2019') &&
      start < at &&
      start > 1 &&
      WORD_CHAR_REGEX.test(text[start]) &&
      WORD_CHAR_REGEX.test(text[start - 2])
    ) {
      start -= 1;
    } else {
      break;
    }
  }
  while (start < at && /[.%+-]/.test(text[start])) start += 1;
  return start;
}

/**
 * Detects email addresses in plain text, including accents, apostrophes, and markdown marks around.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectEmails(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];

  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    DOMAIN_REGEX.lastIndex = at + 1;
    const domain = DOMAIN_REGEX.exec(text);
    if (!domain) continue;
    const end = at + 1 + domain[0].length;
    let start = findLocalPartStart(text, at);
    // _name@example.com_ is markdown italics, so the first underscore is not part of the address
    if (text[end] === '_') {
      while (start < at && text[start] === '_') start += 1;
    }
    if (start === at) continue;
    matches.push({ type: 'EMAIL', value: text.slice(start, end), start, end });
  }
  return matches;
}
