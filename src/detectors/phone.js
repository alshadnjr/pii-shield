import {
  digitWindows,
  findDigitClusters,
  hasNonPersonalLabel,
  isPartOfDecimal,
  mergeOverlappingSpans,
} from './digits.js';

/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 * @typedef {import('./digits.js').DigitCluster} DigitCluster
 */

// Total digits, with country code, for codes whose length is fixed
const FIXED_LENGTHS = /** @type {const} */ ([
  ['91', 12],
  ['1', 11],
  ['44', 12],
]);

// Ways people group a 10-digit mobile number besides 9876543210 and 98765 43210
const LOOSE_MOBILE_SHAPES = new Set([
  '4-3-3',
  '3-3-4',
  '3-4-3',
  '2-4-4',
  '4-2-4',
  '4-4-2',
  '4-6',
  '6-4',
  '3-7',
  '2-8',
  '2-2-2-2-2',
  '1-1-1-1-1-1-1-1-1-1',
]);

const PHONE_LABEL_REGEX =
  /(?<![A-Za-z])(?:phone|mobile|mob|cell|tel|telephone|ph|call|contact|whatsapp|fax|number|no)[^\w\n]{0,4}$/i;

/**
 * Splits clusters at line breaks: a column of short numbers is not one phone number.
 * @param {DigitCluster[]} clusters
 * @returns {DigitCluster[]}
 */
function splitAtLineBreaks(clusters) {
  /** @type {DigitCluster[]} */
  const lines = [];
  for (const { groups, separators } of clusters) {
    let first = 0;
    for (let i = 0; i <= separators.length; i += 1) {
      if (i < separators.length && !/[\r\n]/.test(separators[i])) continue;
      lines.push({ groups: groups.slice(first, i + 1), separators: separators.slice(first, i) });
      first = i + 1;
    }
  }
  return lines;
}

/**
 * Digits may touch a normal word ("Phone9876543210") but not a mixed code ("a9876543210f").
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {boolean}
 */
function isInsideMixedCode(text, start, end) {
  const before = text.slice(Math.max(0, start - 33), start);
  const after = text.slice(end, end + 33);
  const badBefore = /[A-Za-z]$/.test(before) && !/(?:^|[^A-Za-z0-9])[A-Za-z]{2,}$/.test(before);
  const badAfter = /^[A-Za-z]/.test(after) && !/^[A-Za-z]{2,}(?![A-Za-z0-9])/.test(after);
  return badBefore || badAfter;
}

/**
 * Finds a number written with its country code (+91 ..., 0091 ...) at the start of a cluster.
 * @param {string} text
 * @param {DigitCluster} cluster
 * @returns {{ start: number, end: number } | null}
 */
function findInternational(text, cluster) {
  const { groups } = cluster;
  const plus = /\+[ (]{0,2}$/.exec(text.slice(Math.max(0, groups[0].start - 3), groups[0].start));
  const hasDoubleZero = /^00[1-9]/.test(groups[0].digits);
  if (!plus && !hasDoubleZero) return null;

  const start = plus ? groups[0].start - plus[0].length : groups[0].start;
  if (/\d/.test(text[start - 1] ?? '') || isInsideMixedCode(text, start, start)) return null;

  let digits = '';
  let end = -1;
  for (const group of groups) {
    digits += group.digits;
    const number = plus ? digits : digits.slice(2);
    if (number.length > 15) break;
    if (number.length < 7) continue;
    end = group.end;
    if (FIXED_LENGTHS.some(([code, total]) => number.startsWith(code) && number.length === total)) {
      break;
    }
  }
  return end === -1 ? null : { start, end };
}

/**
 * @param {{ digits: string, shape: string }} window
 * @returns {{ digits: string, shape: string }} the number without a leading 0 or 91
 */
function dropTrunkPrefix(window) {
  const prefix = /^(?:0?91|0)(?=[6-9]\d{9}$)/.exec(window.digits)?.[0];
  if (!prefix) return window;
  const [firstLength, ...rest] = window.shape.split('-').map(Number);
  const left = firstLength - prefix.length;
  return {
    digits: window.digits.slice(prefix.length),
    shape: (left > 0 ? [left, ...rest] : rest).join('-'),
  };
}

/**
 * Detects Indian mobiles and landlines, North American numbers, and international "+" numbers
 * while avoiding dates, decimals, and numbers labelled as an order or tracking number.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectPhones(text) {
  if (typeof text !== 'string' || !text) return [];
  const spans = [];

  for (const cluster of splitAtLineBreaks(findDigitClusters(text))) {
    const international = findInternational(text, cluster);
    if (international) spans.push(international);

    for (const window of digitWindows(cluster, 10, 13)) {
      let { start } = window;
      const { end } = window;
      const mobile = dropTrunkPrefix(window);
      const isMobile = /^[6-9]\d{9}$/.test(mobile.digits);
      const isLandlineLength = /^0[1-9]\d{9}$/.test(window.digits);
      const isNorthAmericanLength = /^1?\d{10}$/.test(window.digits);
      if (!isMobile && !isLandlineLength && !isNorthAmericanLength) continue;

      const isSingle = window.first === window.last;
      if (isSingle && (isPartOfDecimal(text, start, end) || hasNonPersonalLabel(text, start))) {
        continue;
      }
      if (isInsideMixedCode(text, start, end)) continue;

      const { shape, separators } = window;
      const isAlone =
        window.isWholeCluster || PHONE_LABEL_REGEX.test(text.slice(Math.max(0, start - 16), start));
      const isIndianMobile =
        isMobile &&
        (mobile.shape === '10' ||
          mobile.shape === '5-5' ||
          (isAlone && LOOSE_MOBILE_SHAPES.has(mobile.shape)));
      const isLandline = isLandlineLength && (isSingle || (isAlone && /^[2-5]-/.test(shape)));

      const hasParentheses = text[start - 1] === '(' && (separators[0] ?? '').startsWith(')');
      const isJoinedToMore =
        /^[.-]\d/.test(text.slice(end, end + 2)) ||
        /\d[.-]$/.test(text.slice(Math.max(0, start - 2), start));
      const isNorthAmerican =
        (shape === '3-3-4' &&
          !isJoinedToMore &&
          (hasParentheses || separators[0] === separators[1])) ||
        (isAlone && shape === '1-3-3-4' && window.digits.startsWith('1'));

      if (!isIndianMobile && !isLandline && !isNorthAmerican) continue;
      if (hasParentheses) start -= 1;
      spans.push({ start, end });
    }
  }

  return mergeOverlappingSpans(spans).map(({ start, end }) => ({
    type: 'PHONE',
    value: text.slice(start, end),
    start,
    end,
  }));
}
