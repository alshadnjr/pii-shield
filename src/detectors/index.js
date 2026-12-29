import { detectAadhaars } from './aadhaar.js';
import { detectAbhaAddresses, detectAbhaNumbers } from './abha.js';
import { detectCreditCards } from './creditCard.js';
import { detectEmails } from './email.js';
import { detectKnownValues } from './known.js';
import { detectLabelled } from './labelled.js';
import { normalizeText } from './normalize.js';
import { detectPans } from './pan.js';
import { detectPersonNames } from './personName.js';
import { detectPhones } from './phone.js';
import { detectUpiIds } from './upi.js';

/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 * @typedef {import('./email.js').PiiType} PiiType
 *
 * @typedef {object} DetectOptions
 * @property {PiiType[]} [disabledTypes] types the user switched off
 * @property {Array<{ type: PiiType, value: string }>} [knownValues] names and addresses found by the local model
 */

/** @type {Record<PiiType, number>} */
const TYPE_PRIORITY = {
  EMAIL: 0,
  SECRET: 1,
  // Before UPI_ID (same name@handle form) and CREDIT_CARD (14 digits can pass its checksum)
  ABHA_ADDRESS: 2,
  ABHA_NUMBER: 3,
  CREDIT_CARD: 4,
  UPI_ID: 5,
  GSTIN: 6,
  PASSPORT: 7,
  VOTER_ID: 8,
  DRIVING_LICENCE: 9,
  DATE_OF_BIRTH: 10,
  SSN: 11,
  IFSC: 12,
  AADHAAR: 13,
  PAN: 14,
  BANK_ACCOUNT: 15,
  IP_ADDRESS: 16,
  PHONE: 17,
  ADDRESS: 18,
  PERSON_NAME: 19,
};

export const PII_TYPES = /** @type {PiiType[]} */ (Object.keys(TYPE_PRIORITY));

/**
 * @param {PiiMatch} a
 * @param {PiiMatch} b
 * @returns {boolean}
 */
function outranks(a, b) {
  if ((a.type === 'EMAIL') !== (b.type === 'EMAIL')) return a.type === 'EMAIL';
  const lengthDifference = a.end - a.start - (b.end - b.start);
  if (lengthDifference !== 0) return lengthDifference > 0;
  return TYPE_PRIORITY[a.type] < TYPE_PRIORITY[b.type];
}

/**
 * Turns overlapping matches into one match that covers all of them, so the losing match never
 * leaves some of its characters unmasked. The type comes from the winner:
 * EMAIL first, then the longest match, then TYPE_PRIORITY.
 * @param {PiiMatch[]} candidates
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function resolveOverlaps(candidates, text) {
  const sorted = [...candidates].sort((a, b) => a.start - b.start || b.end - a.end);
  /** @type {Array<{ winner: PiiMatch, start: number, end: number }>} */
  const covered = [];
  for (const match of sorted) {
    const previous = covered[covered.length - 1];
    if (previous && match.start < previous.end) {
      previous.end = Math.max(previous.end, match.end);
      if (outranks(match, previous.winner)) previous.winner = match;
    } else {
      covered.push({ winner: match, start: match.start, end: match.end });
    }
  }
  return covered.map(({ winner, start, end }) => ({
    type: winner.type,
    value: text.slice(start, end),
    start,
    end,
  }));
}

/**
 * Runs all PII detectors on a normalized copy of the text and returns
 * non-overlapping matches whose positions and values refer to the original text.
 * @param {string} text
 * @param {DetectOptions} [options]
 * @returns {PiiMatch[]}
 */
export function detectPii(text, { disabledTypes = [], knownValues = [] } = {}) {
  if (typeof text !== 'string' || !text) return [];

  const normalized = normalizeText(text);
  const candidates = [
    ...detectEmails(normalized.text),
    ...detectAbhaAddresses(normalized.text),
    ...detectAbhaNumbers(normalized.text),
    ...detectUpiIds(normalized.text),
    ...detectCreditCards(normalized.text),
    ...detectAadhaars(normalized.text),
    ...detectPans(normalized.text),
    ...detectPhones(normalized.text),
    ...detectLabelled(normalized.text),
    ...detectPersonNames(normalized.text),
    ...detectKnownValues(normalized.text, knownValues),
  ]
    .filter(({ type }) => !disabledTypes.includes(type))
    .map((match) => ({ ...match, ...normalized.toOriginal(match.start, match.end) }));

  return resolveOverlaps(candidates, text);
}

export {
  detectAadhaars,
  detectAbhaAddresses,
  detectAbhaNumbers,
  detectCreditCards,
  detectEmails,
  detectLabelled,
  detectPans,
  detectPersonNames,
  detectPhones,
  detectUpiIds,
};
