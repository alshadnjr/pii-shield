/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 */

// Written as one word in any case, optionally glued to the label ("panABCDE1234F")
const PAN_REGEX = /(?:(?<![A-Za-z0-9])|(?<=\bpan))[A-Za-z]{5}\d{4}[A-Za-z](?![A-Za-z0-9])/gi;
// Written in pieces: "ABCDE 1234 F", "ABCDE-1234-F"
const SPLIT_PAN_REGEX =
  /(?<![A-Za-z0-9])[A-Za-z]{5}[ -]{0,2}\d{4}[ -]{0,2}[A-Za-z](?![A-Za-z0-9])/g;
// The 4th letter of a real PAN is the holder type
const UPPERCASE_HOLDER_REGEX = /^[A-Z]{3}[ABCFGHJLPT][A-Z][ -]*\d{4}[ -]*[A-Z]$/;
const PAN_LABEL_REGEX = /\bpan\b[^\n]{0,20}$/i;

/**
 * Detects Indian PAN numbers (5 letters, 4 digits, 1 letter) in any letter case.
 * A PAN written in pieces also needs a real holder-type letter or the word "PAN" before it,
 * so ordinary text such as "Hello 1234 a" is left alone.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectPans(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {Map<number, PiiMatch>} */
  const matches = new Map();

  for (const m of text.matchAll(PAN_REGEX)) {
    matches.set(m.index, { type: 'PAN', value: m[0], start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(SPLIT_PAN_REGEX)) {
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    if (!UPPERCASE_HOLDER_REGEX.test(m[0]) && !PAN_LABEL_REGEX.test(before)) continue;
    matches.set(m.index, { type: 'PAN', value: m[0], start: m.index, end: m.index + m[0].length });
  }
  return [...matches.values()].sort((a, b) => a.start - b.start);
}
