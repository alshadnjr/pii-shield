import { detectAadhaars } from './aadhaar.js';
import { detectCreditCards } from './creditCard.js';
import { detectEmails } from './email.js';
import { detectPans } from './pan.js';
import { detectPhones } from './phone.js';

/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 * @typedef {import('./email.js').PiiType} PiiType
 */

/** @type {Record<PiiType, number>} */
const TYPE_PRIORITY = {
  EMAIL: 0,
  CREDIT_CARD: 1,
  AADHAAR: 2,
  PAN: 3,
  PHONE: 4,
};

/**
 * Runs all PII detectors and resolves overlapping spans by:
 * 1. Email matches ahead of numeric detectors (e.g. 9876543210@example.com -> single EMAIL)
 * 2. Longest match first
 * 3. Detector specificity priority (CREDIT_CARD -> AADHAAR -> PAN -> PHONE)
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectPii(text) {
  if (typeof text !== 'string' || !text) return [];

  /** @type {PiiMatch[]} */
  const candidates = [
    ...detectEmails(text),
    ...detectCreditCards(text),
    ...detectAadhaars(text),
    ...detectPans(text),
    ...detectPhones(text),
  ];

  candidates.sort((a, b) => {
    const aIsEmail = a.type === 'EMAIL' ? 0 : 1;
    const bIsEmail = b.type === 'EMAIL' ? 0 : 1;
    if (aIsEmail !== bIsEmail) return aIsEmail - bIsEmail;

    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;

    const prioDiff = (TYPE_PRIORITY[a.type] ?? 99) - (TYPE_PRIORITY[b.type] ?? 99);
    if (prioDiff !== 0) return prioDiff;

    return a.start - b.start;
  });

  /** @type {PiiMatch[]} */
  const accepted = [];
  for (const cand of candidates) {
    const overlaps = accepted.some((existing) => cand.start < existing.end && cand.end > existing.start);
    if (!overlaps) {
      accepted.push(cand);
    }
  }

  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}

export {
  detectAadhaars,
  detectCreditCards,
  detectEmails,
  detectPans,
  detectPhones,
};
