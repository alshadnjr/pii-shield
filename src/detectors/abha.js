import {
  digitWindows,
  findDigitClusters,
  hasNonPersonalLabel,
  isPartOfDecimal,
  mergeOverlappingSpans,
} from './digits.js';
import { findLocalPartStart } from './email.js';

/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 */

const ABHA_LABEL_REGEX =
  /(?<![A-Za-z])(?:abha|health[\W_]{0,2}(?:id|account))(?:[\W_]{0,3}(?:card|id|number|num|no|account|is|was))*[\W_]{0,6}$/i;
// Assumption: the public pages give the length (14 digits) but not this grouping or a check digit.
// So the grouping is only a hint for numbers without a label, and no checksum is applied.
const ABHA_SHAPE = '2-4-4-4';
// @sbx is the test system and @ndhm the older name. "abdm.gov.in" is a normal email domain.
const ABHA_HANDLE_REGEX = /@(?:abdm|sbx|ndhm)(?![A-Za-z0-9-]|\.[A-Za-z0-9])/gi;

/**
 * Detects 14-digit ABHA (Indian health account) numbers after a label, or written as 2-4-4-4.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectAbhaNumbers(text) {
  if (typeof text !== 'string' || !text) return [];
  const spans = [];

  for (const cluster of findDigitClusters(text)) {
    for (const window of digitWindows(cluster, 14, 14)) {
      const { start, end, separators } = window;
      const hasLabel = ABHA_LABEL_REGEX.test(text.slice(Math.max(0, start - 60), start));
      const [separator] = separators;
      const isGrouped =
        window.shape === ABHA_SHAPE &&
        (separator === ' ' || separator === '-') &&
        separators.every((other) => other === separator) &&
        // Part of a longer number written the same way
        cluster.separators[window.first - 1] !== separator &&
        cluster.separators[window.last] !== separator;
      if (!hasLabel && !isGrouped) continue;
      if (hasNonPersonalLabel(text, start) || isPartOfDecimal(text, start, end)) continue;
      spans.push({ start, end });
    }
  }

  return mergeOverlappingSpans(spans).map(({ start, end }) => ({
    type: 'ABHA_NUMBER',
    value: text.slice(start, end),
    start,
    end,
  }));
}

/**
 * Detects ABHA addresses such as name@abdm.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectAbhaAddresses(text) {
  if (typeof text !== 'string' || !text) return [];
  /** @type {PiiMatch[]} */
  const matches = [];
  for (const handle of text.matchAll(ABHA_HANDLE_REGEX)) {
    const start = findLocalPartStart(text, handle.index);
    if (start === handle.index) continue;
    const end = handle.index + handle[0].length;
    matches.push({ type: 'ABHA_ADDRESS', value: text.slice(start, end), start, end });
  }
  return matches;
}
