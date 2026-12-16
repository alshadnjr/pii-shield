/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 */

const PHONE_PATTERNS = [
  // International (+CC ...) with 7-15 digits and optional spaces, hyphens, dots, or parentheses
  /(?<![\dA-Za-z_@])(\+\d{1,3}(?:[ .-]*\(?\d{1,5}\)?){1,5}[ .-]*\d{2,12})(?![\dA-Za-z_@])/g,
  // Indian numbers with leading 0 or 91 prefix followed by 10-digit mobile starting 6-9
  /(?<![\dA-Za-z_@.-])((?:0|91)[ -]?[6-9]\d{4}[ -]?\d{5})(?![\dA-Za-z_@]|(?:[.-]\d))/g,
  // Bare or spaced/hyphenated 10-digit Indian mobile number starting 6-9
  /(?<![\dA-Za-z_@.-])([6-9]\d{4}[ -]?\d{5})(?![\dA-Za-z_@]|(?:[.-]\d))/g,
  // Formatted 10-digit North American / local numbers like (415) 555-0199 or 415-555-0199
  /(?<![\dA-Za-z_@.-])(\(\d{3}\)[ .-]?\d{3}[ .-]?\d{4}|\d{3}[ .]\d{3}[ .]\d{4}|\d{3}-\d{3}-\d{4})(?![\dA-Za-z_@]|(?:[.-]\d))/g,
];

/**
 * @param {string} raw
 * @returns {boolean}
 */
function isValidPhoneCandidate(raw) {
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) {
    return digits.length >= 7 && digits.length <= 15;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return /^[6-9]/.test(digits.slice(1));
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return /^[6-9]/.test(digits.slice(2));
  }
  return digits.length === 10;
}

/**
 * Detects India and international phone numbers while avoiding dates and short numeric IDs.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectPhones(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const candidates = [];

  for (const regex of PHONE_PATTERNS) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(text)) !== null) {
      const raw = m[1];
      if (!isValidPhoneCandidate(raw)) continue;
      candidates.push({
        type: 'PHONE',
        value: raw,
        start: m.index,
        end: m.index + raw.length,
      });
    }
  }

  candidates.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  /** @type {PiiMatch[]} */
  const matches = [];
  for (const cand of candidates) {
    const overlaps = matches.some((existing) => cand.start < existing.end && cand.end > existing.start);
    if (!overlaps) {
      matches.push(cand);
    }
  }

  matches.sort((a, b) => a.start - b.start);
  return matches;
}
