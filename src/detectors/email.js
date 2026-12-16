/**
 * @typedef {'EMAIL' | 'PHONE' | 'AADHAAR' | 'PAN' | 'CREDIT_CARD'} PiiType
 */

/**
 * @typedef {object} PiiMatch
 * @property {PiiType} type
 * @property {string} value
 * @property {number} start
 * @property {number} end
 */

const EMAIL_REGEX =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9_%+-])/g;

/**
 * Detects standard email addresses in plain text, including numeric local-parts.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectEmails(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];
  EMAIL_REGEX.lastIndex = 0;

  let m;
  while ((m = EMAIL_REGEX.exec(text)) !== null) {
    matches.push({
      type: 'EMAIL',
      value: m[0],
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return matches;
}
