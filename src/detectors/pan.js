/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 */

const PAN_REGEX = /(?<![A-Za-z0-9_])([A-Z]{5}[0-9]{4}[A-Z])(?![A-Za-z0-9_])/g;

/**
 * Detects Indian PAN numbers formatted as 5 uppercase letters, 4 digits, 1 uppercase letter.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectPans(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];
  PAN_REGEX.lastIndex = 0;

  let m;
  while ((m = PAN_REGEX.exec(text)) !== null) {
    matches.push({
      type: 'PAN',
      value: m[1],
      start: m.index,
      end: m.index + m[1].length,
    });
  }
  return matches;
}
