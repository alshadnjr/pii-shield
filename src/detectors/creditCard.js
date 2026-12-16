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

const CREDIT_CARD_REGEX =
  /(?<![\dA-Za-z_.-])(\d(?:[ -]?\d){12,18})(?![\dA-Za-z_]|(?:[.-]\d))/g;

/**
 * Detects 13-19 digit credit card numbers (plain, spaced, or hyphenated) passing Luhn check.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectCreditCards(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];
  CREDIT_CARD_REGEX.lastIndex = 0;

  let m;
  while ((m = CREDIT_CARD_REGEX.exec(text)) !== null) {
    const raw = m[1];
    // Reject mixed or awkward trailing hyphen splits inside longer expressions
    if (/--|\s\s/.test(raw)) continue;
    const digits = raw.replace(/[ -]/g, '');
    if (isValidLuhn(digits)) {
      matches.push({
        type: 'CREDIT_CARD',
        value: raw,
        start: m.index,
        end: m.index + raw.length,
      });
    }
  }
  return matches;
}
