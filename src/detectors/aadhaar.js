import {
  digitWindows,
  findDigitClusters,
  hasNonPersonalLabel,
  isPartOfDecimal,
  mergeOverlappingSpans,
} from './digits.js';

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

const AADHAAR_SHAPES = new Set(['12', '4-4-4', '4-8', '8-4', '6-6', '3-3-3-3']);

/**
 * Detects 12-digit Aadhaar numbers (plain or grouped) passing the Verhoeff check.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectAadhaars(text) {
  if (typeof text !== 'string' || !text) return [];
  const spans = [];

  for (const cluster of findDigitClusters(text)) {
    for (const window of digitWindows(cluster, 12, 12)) {
      if (!/^[2-9]/.test(window.digits) || !AADHAAR_SHAPES.has(window.shape)) continue;
      if (!isValidVerhoeff(window.digits)) continue;
      if (
        window.first === window.last &&
        (isPartOfDecimal(text, window.start, window.end) || hasNonPersonalLabel(text, window.start))
      ) {
        continue;
      }
      spans.push({ start: window.start, end: window.end });
    }
  }

  return mergeOverlappingSpans(spans).map(({ start, end }) => ({
    type: 'AADHAAR',
    value: text.slice(start, end),
    start,
    end,
  }));
}
