/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 * @typedef {import('./email.js').PiiType} PiiType
 *
 * @typedef {object} Rule
 * @property {PiiType} type
 * @property {RegExp} regex must be global; when it has a group, that group ends the match and is the value
 * @property {(value: string, before: string) => boolean} [accept]
 */

const LINK = String.raw`(?:\s*(?:no|num|number|id|#))?\.?\s{0,2}(?:[:=#-]|is)?\s{0,3}`;
const DATE = String.raw`(?:\d{1,2}[-/. ]\d{1,2}[-/. ]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[ -][A-Za-z]{3,9}[ ,-]{1,2}\d{2,4}|[A-Za-z]{3,9} \d{1,2}(?:st|nd|rd|th)?,? \d{4})`;

// "password: string" and "token = null" are code or documentation, not a leaked secret
const PLACEHOLDER_SECRET_REGEX =
  /^(?:string|str|null|undefined|none|true|false|required|optional|text|any|number|boolean|varchar.*|\*+|x+|\.+)[,;.)]*$/i;

/** @param {string} value */
const isIPv4 = (value) => value.split('.').every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);

/** @param {string} value digit groups joined by ":" or "::" */
function isIPv6(value) {
  const groups = value.split(':').filter(Boolean).length;
  const shortenings = value.split('::').length - 1;
  return shortenings === 0 ? groups === 8 : shortenings === 1 && groups <= 7;
}

/** @type {Rule[]} */
const RULES = [
  // 15-character tax number that contains the holder's PAN
  {
    type: 'GSTIN',
    regex: /(?<![A-Za-z0-9])\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z](?![A-Za-z0-9])/gi,
  },
  { type: 'IFSC', regex: /(?<![A-Za-z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Za-z0-9])/g },
  {
    type: 'IFSC',
    regex: new RegExp(String.raw`\bifsc(?:\s*code)?${LINK}([A-Z]{4}0[A-Z0-9]{6})(?![A-Za-z0-9])`, 'gi'),
  },
  {
    type: 'BANK_ACCOUNT',
    regex: new RegExp(
      String.raw`(?<![A-Za-z])(?:a\/c|acct?|account)${LINK}(\d(?:[ -]?\d){8,17})(?!\d)`,
      'gi'
    ),
  },
  {
    type: 'PASSPORT',
    regex: new RegExp(String.raw`\bpassport${LINK}([A-Z0-9]{7,9})(?![A-Za-z0-9])`, 'gi'),
    accept: (value) => /\d{4}/.test(value),
  },
  {
    type: 'VOTER_ID',
    regex: new RegExp(
      String.raw`\b(?:voter(?:\s*(?:id|card))?|epic|election card)${LINK}([A-Z]{3}\d{7})(?![A-Za-z0-9])`,
      'gi'
    ),
  },
  {
    type: 'DRIVING_LICENCE',
    regex: /(?<![A-Za-z0-9])[A-Z]{2}[ -]?\d{2}[ -]?(?:19|20)\d{2}[ -]?\d{7}(?![A-Za-z0-9])/gi,
  },
  {
    type: 'DATE_OF_BIRTH',
    regex: new RegExp(
      String.raw`\b(?:d\.?o\.?b\.?|date of birth|birth ?date|birthday|born(?: on)?)\s{0,2}(?:[:=-]|is|was)?\s{0,3}(${DATE})(?!\d)`,
      'gi'
    ),
  },
  {
    type: 'SSN',
    regex: /(?<![\dA-Za-z]|\d-)(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\dA-Za-z]|-\d)/g,
  },
  {
    type: 'IP_ADDRESS',
    regex: /(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w]|\.\d)/g,
    accept: (value, before) =>
      isIPv4(value) && !/^(?:127\.|0\.0\.0\.0$)/.test(value) && !/\b(?:v|ver|version)[ :.]*$/i.test(before),
  },
  {
    type: 'IP_ADDRESS',
    regex: /(?<![\w:])[0-9a-f]{1,4}(?::{1,2}[0-9a-f]{1,4}){3,7}(?![\w:])/gi,
    accept: (value) => isIPv6(value),
  },
  // Access keys with a fixed prefix
  {
    type: 'SECRET',
    regex:
      /(?<![A-Za-z0-9])(?:(?:sk|pk|rk)[-_][A-Za-z0-9_-]{8,}|gh[opusr]_[A-Za-z0-9]{16,}|github_pat_\w{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{30,}|xox[abeprs]-[A-Za-z0-9-]{10,}|glpat-[\w-]{16,}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]*)/g,
    accept: (value) => /\d/.test(value),
  },
  {
    type: 'SECRET',
    regex:
      /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----(?:(?!-----BEGIN)[\s\S]){0,10000}?-----END [A-Z ]{0,30}PRIVATE KEY-----/g,
  },
  {
    type: 'SECRET',
    regex: /\bbearer\s{1,3}([A-Za-z0-9._~+/-]{12,}=*)/gi,
    accept: (value) => /\d/.test(value),
  },
  {
    type: 'SECRET',
    regex:
      /(?:password|passwd|passphrase|passcode|pwd|api[ _-]?key|secret(?:[ _-]?key)?|access[ _-]?token|auth[ _-]?token)["']?\s{0,3}[:=]\s{0,3}["']?([^\s"'<>{}$[\](),;]{4,})/gi,
    accept: (value) => !PLACEHOLDER_SECRET_REGEX.test(value) && !/^(?:process\.env|os\.environ)/.test(value),
  },
  {
    type: 'SECRET',
    regex: /\b(?:password|passcode|pwd|pin)\s{1,3}is\s{1,3}["']?([^\s"',;]{4,})/gi,
    accept: (value) => /\d/.test(value),
  },
  { type: 'SECRET', regex: /\b(?:cvv|cvc|cvv2)\s{0,2}(?:[:=-]|is)?\s{0,2}(\d{3,4})(?!\d)/gi },
  { type: 'SECRET', regex: /\b(?:otp|pin)\s{0,2}(?:[:=]|is)\s{0,2}(\d{4,8})(?!\d)/gi },
];

/**
 * Detects identifiers that have a fixed format or a clear label in front of them:
 * tax, bank, passport, voter and licence numbers, birth dates, IP addresses, keys and passwords.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectLabelled(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];

  for (const { type, regex, accept } of RULES) {
    for (const m of text.matchAll(regex)) {
      const value = m[1] ?? m[0];
      const end = m.index + m[0].length;
      const start = end - value.length;
      if (accept && !accept(value, text.slice(Math.max(0, start - 12), start))) continue;
      matches.push({ type, value, start, end });
    }
  }
  return matches;
}
