/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 */

// Verhoeff dihedral multiplication table d(j, k)
const D_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

// Permutation table p(pos mod 8, num)
const P_TABLE = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/**
 * Validates a 12-digit string using the Verhoeff checksum algorithm.
 * @param {string} digits
 * @returns {boolean}
 */
export function isValidVerhoeff(digits) {
  if (!/^\d{12}$/.test(digits)) return false;
  let c = 0;
  for (let i = 0; i < digits.length; i += 1) {
    const digit = Number(digits[digits.length - 1 - i]);
    c = D_TABLE[c][P_TABLE[i % 8][digit]];
  }
  return c === 0;
}

const AADHAAR_REGEX = /(?<![\dA-Za-z_.-])([2-9]\d{3}[ -]?\d{4}[ -]?\d{4})(?![\dA-Za-z_]|(?:[.-]\d))/g;

/**
 * Detects 12-digit Aadhaar numbers (plain, spaced, or hyphenated) passing Verhoeff check.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectAadhaars(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];
  AADHAAR_REGEX.lastIndex = 0;

  let m;
  while ((m = AADHAAR_REGEX.exec(text)) !== null) {
    const raw = m[1];
    const digits = raw.replace(/[ -]/g, '');
    if (isValidVerhoeff(digits)) {
      matches.push({
        type: 'AADHAAR',
        value: raw,
        start: m.index,
        end: m.index + raw.length,
      });
    }
  }
  return matches;
}
