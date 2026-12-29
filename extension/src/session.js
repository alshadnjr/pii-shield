import { detectPii } from '../../src/detectors/index.js';
import { collectReservedTokensFromText, createPlaceholders, restoreText } from '../../src/mask.js';

/**
 * @typedef {import('../../src/detectors/index.js').PiiType} PiiType
 * @typedef {{ start: number, end: number, placeholder: string }} Span
 * @typedef {Partial<Record<PiiType, number>>} Counts
 * @typedef {ReturnType<typeof createSession>} Session
 */

/** Holds the placeholders of one chat. They live in this object only and are never stored. */
export function createSession() {
  /** @type {Set<string>} */
  const reserved = new Set();
  const { getOrAssignPlaceholder, placeholderToValue } = createPlaceholders(reserved);

  return {
    /**
     * @param {string} text
     * @param {() => string} [readPage] placeholders on the page from before a reload keep their number
     * @returns {Span[]}
     */
    hide(text, readPage) {
      const matches = detectPii(text);
      if (matches.length === 0) return [];
      collectReservedTokensFromText(text, reserved);
      if (readPage) collectReservedTokensFromText(readPage(), reserved);
      return matches.map(({ type, value, start, end }) => ({
        start,
        end,
        placeholder: getOrAssignPlaceholder(type, value),
      }));
    },

    /** @param {string} text */
    restore: (text) => restoreText(text, placeholderToValue, false),

    /**
     * Counts this chat's placeholders in a text, by type.
     * @param {string} text
     * @returns {Counts}
     */
    count(text) {
      /** @type {Counts} */
      const counts = {};
      for (const [token, type] of text.matchAll(/\[([A-Z_]+)_\d+\]/g)) {
        if (!placeholderToValue.has(token)) continue;
        const key = /** @type {PiiType} */ (type);
        counts[key] = (counts[key] ?? 0) + 1;
      }
      return counts;
    },
  };
}

/**
 * @param {string} text
 * @param {Span[]} spans
 */
export function applySpans(text, spans) {
  let result = '';
  let cursor = 0;
  for (const { start, end, placeholder } of spans) {
    result += text.slice(cursor, start) + placeholder;
    cursor = end;
  }
  return result + text.slice(cursor);
}
