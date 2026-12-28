/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 * @typedef {import('./email.js').PiiType} PiiType
 */

/**
 * @param {string} value
 * @returns {string} a pattern for the value as whole words, with any spacing between them
 */
function wholeWords(value) {
  const words = value.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return `(?<![\\p{L}\\p{M}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{M}\\p{N}])`;
}

/**
 * Finds every place where a known name or address is written. After "Priya Sharma" is known,
 * "Priya" and "Sharma" alone count too, but only with the same capital letters.
 * @param {string} text
 * @param {Array<{ type: PiiType, value: string }>} knownValues
 * @returns {PiiMatch[]}
 */
export function detectKnownValues(text, knownValues) {
  /** @type {PiiMatch[]} */
  const matches = [];

  /**
   * @param {PiiType} type
   * @param {string} value
   * @param {string} flags
   */
  function addAll(type, value, flags) {
    for (const m of text.matchAll(new RegExp(wholeWords(value), flags))) {
      matches.push({ type, value: m[0], start: m.index, end: m.index + m[0].length });
    }
  }

  for (const { type, value } of knownValues) {
    addAll(type, value, 'giu');
    const parts = value.split(/\s+/);
    if (type !== 'PERSON_NAME' || parts.length < 2) continue;
    for (const part of parts) {
      if (/^\p{Lu}[\p{L}\p{M}'’-]{2,}$/u.test(part)) addAll(type, part, 'gu');
    }
  }
  return matches;
}
