import {
  digitWindows,
  findDigitClusters,
  isPartOfDecimal,
  mergeOverlappingSpans,
} from './digits.js';

/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 */

/**
 * Validates a digit sequence using the Luhn mod-10 checksum.
 * @param {string} digits
 * @returns {boolean}
 */
export function isValidLuhn(digits) {
  if (!/^\d{13,19}$/.test(digits) || /^0+$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;

  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i]);
    if (shouldDouble) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

// Digit groupings printed on real cards, e.g. 4-4-4-4 (Visa) and 4-6-5 (Amex)
const CARD_SHAPES = new Set([
  '4-4-4-4',
  '4-4-4-4-3',
  '4-4-4-1',
  '4-4-5',
  '4-6-5',
  '4-6-4',
  '8-8',
  '4-12',
  '6-10',
  '4-4-8',
  '4-8-4',
  '8-4-4',
]);

/**
 * Detects 13-19 digit credit card numbers passing the Luhn check, also when an expiry date,
 * CVV, or other number stands directly before or after the card.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectCreditCards(text) {
  if (typeof text !== 'string' || !text) return [];
  const spans = [];

  for (const cluster of findDigitClusters(text)) {
    for (const window of digitWindows(cluster, 13, 19)) {
      if (!isValidLuhn(window.digits)) continue;
      if (window.first === window.last) {
        if (isPartOfDecimal(text, window.start, window.end)) continue;
      } else {
        const hasCardShape = CARD_SHAPES.has(window.shape) && /^(?:[2-6]|8[12])/.test(window.digits);
        const isPlainWhole =
          window.isWholeCluster && window.separators.every((sep) => sep === ' ' || sep === '-');
        if (!hasCardShape && !isPlainWhole) continue;
      }
      spans.push({ start: window.start, end: window.end });
    }
  }

  return mergeOverlappingSpans(spans).map(({ start, end }) => ({
    type: 'CREDIT_CARD',
    value: text.slice(start, end),
    start,
    end,
  }));
}
