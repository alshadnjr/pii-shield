/**
 * @typedef {object} DigitGroup
 * @property {string} digits
 * @property {number} start
 * @property {number} end
 *
 * @typedef {object} DigitCluster
 * @property {DigitGroup[]} groups
 * @property {string[]} separators separators[i] sits between groups[i] and groups[i + 1]
 */

const SEPARATOR_REGEX = /^[ \t\r\n().-]{1,4}$/;
const SENTENCE_BREAK_REGEX = /\.[ \t\r\n]/;
const NON_PERSONAL_LABEL_REGEX =
  /(?<!\bto )(?<![A-Za-z])(?:order|invoice|tracking|awb|shipment|parcel|ticket|transaction|txn)(?:[ _]?(?:id|no|num|number|code|ref))?\.? {0,2}[:#=-]? {0,2}#?$/i;

/**
 * Splits text into runs of digit groups, e.g. "4111 1111-1111" is one cluster of three groups.
 * Detectors then test windows of whole groups, so extra digits next to a number
 * (an expiry date, a CVV, a list number) cannot hide it.
 * @param {string} text
 * @returns {DigitCluster[]}
 */
export function findDigitClusters(text) {
  /** @type {DigitCluster[]} */
  const clusters = [];
  /** @type {DigitCluster | null} */
  let current = null;

  for (const match of text.matchAll(/\d+/g)) {
    const group = { digits: match[0], start: match.index, end: match.index + match[0].length };
    if (current) {
      const separator = text.slice(current.groups[current.groups.length - 1].end, group.start);
      if (SEPARATOR_REGEX.test(separator) && !SENTENCE_BREAK_REGEX.test(separator)) {
        current.separators.push(separator);
        current.groups.push(group);
        continue;
      }
    }
    current = { groups: [group], separators: [] };
    clusters.push(current);
  }
  return clusters;
}

/** Neighbouring digit groups read as one number. Details are computed only when a detector asks. */
class DigitWindow {
  /**
   * @param {DigitCluster} cluster
   * @param {number} first
   * @param {number} last
   * @param {string} digits
   */
  constructor(cluster, first, last, digits) {
    this.cluster = cluster;
    this.first = first;
    this.last = last;
    this.digits = digits;
  }

  get start() {
    return this.cluster.groups[this.first].start;
  }

  get end() {
    return this.cluster.groups[this.last].end;
  }

  /** Group lengths, e.g. "4-4-4-4" */
  get shape() {
    return this.cluster.groups
      .slice(this.first, this.last + 1)
      .map((group) => group.digits.length)
      .join('-');
  }

  get separators() {
    return this.cluster.separators.slice(this.first, this.last);
  }

  get isWholeCluster() {
    return this.first === 0 && this.last === this.cluster.groups.length - 1;
  }
}

// Real numbers are written in at most 5 pieces, unless every digit is spaced out
const MAX_GROUPS = 5;

/**
 * Yields every window of up to MAX_GROUPS neighbouring groups, plus the whole cluster,
 * that holds between min and max digits.
 * @param {DigitCluster} cluster
 * @param {number} min
 * @param {number} max
 */
export function* digitWindows(cluster, min, max) {
  const { groups } = cluster;
  for (let first = 0; first < groups.length; first += 1) {
    let digits = '';
    const limit = Math.min(groups.length, first + MAX_GROUPS);
    for (let last = first; last < limit; last += 1) {
      digits += groups[last].digits;
      if (digits.length > max) break;
      if (digits.length >= min) yield new DigitWindow(cluster, first, last, digits);
    }
  }
  if (groups.length > MAX_GROUPS && groups.length <= max) {
    const digits = groups.map((group) => group.digits).join('');
    if (digits.length >= min && digits.length <= max) {
      yield new DigitWindow(cluster, 0, groups.length - 1, digits);
    }
  }
}

/**
 * True when the digits are part of a decimal number such as 9876543210.5
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {boolean}
 */
export function isPartOfDecimal(text, start, end) {
  return (
    /^\.\d+(?![\d/.-])/.test(text.slice(end, end + 24)) ||
    /\d\.$/.test(text.slice(Math.max(0, start - 2), start))
  );
}

/**
 * True when a label right before the number says it is an order or tracking number.
 * @param {string} text
 * @param {number} start
 * @returns {boolean}
 */
export function hasNonPersonalLabel(text, start) {
  return NON_PERSONAL_LABEL_REGEX.test(text.slice(Math.max(0, start - 40), start));
}

/**
 * Joins overlapping spans of one type, so no digit of any possible reading is left behind.
 * @template {{ start: number, end: number }} T
 * @param {T[]} spans
 * @returns {T[]}
 */
export function mergeOverlappingSpans(spans) {
  /** @type {T[]} */
  const merged = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const previous = merged[merged.length - 1];
    if (previous && span.start < previous.end) {
      previous.end = Math.max(previous.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}
