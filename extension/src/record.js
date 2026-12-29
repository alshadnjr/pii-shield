import { PII_TYPES } from '../../src/detectors/index.js';

/**
 * @typedef {object} Storage
 * @property {(keys: string | null) => Promise<Record<string, any>>} get
 * @property {(items: Record<string, unknown>) => Promise<void>} set
 * @property {(keys: string[]) => Promise<void>} remove
 *
 * @typedef {Partial<Record<string, number>>} Counts
 */

const KEY_REGEX = /^record:(\d{4}-\d{2}):(.+)$/;
const KEPT_MONTHS = 12;

/** @param {Date} date @returns {string} YYYY-MM in UTC, like the evidence log of the proxy */
export const monthOf = (date) => date.toISOString().slice(0, 7);

/**
 * Keeps only known type names with a whole number, so no text can ever reach the record.
 * @param {unknown} counts
 * @returns {Array<[string, number]>}
 */
function cleanCounts(counts) {
  const source = /** @type {Record<string, unknown>} */ (counts ?? {});
  return PII_TYPES.flatMap((type) => {
    const count = source[type];
    return typeof count === 'number' && Number.isInteger(count) && count > 0
      ? [/** @type {[string, number]} */ ([type, count])]
      : [];
  });
}

/**
 * Adds to this month's counts for one site. Nothing else is stored: no message, no value, no part
 * or hash of a value, and no placeholder.
 * @param {Storage} storage
 * @param {string} site
 * @param {Counts} counts
 * @param {Date} [now]
 */
export async function addToRecord(storage, site, counts, now = new Date()) {
  const key = `record:${monthOf(now)}:${site}`;
  const stored = await storage.get(null);
  const total = Object.fromEntries(cleanCounts(stored[key]));
  for (const [type, count] of cleanCounts(counts)) total[type] = (total[type] ?? 0) + count;
  await storage.set({ [key]: total });

  const oldest = monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - KEPT_MONTHS, 1)));
  const expired = Object.keys(stored).filter((name) => (KEY_REGEX.exec(name)?.[1] ?? oldest) < oldest);
  if (expired.length > 0) await storage.remove(expired);
}

/**
 * @param {Record<string, unknown>} stored
 * @returns {Record<string, Record<string, number>>} the counts by month, for all sites together
 */
export function readRecord(stored) {
  /** @type {Record<string, Record<string, number>>} */
  const months = {};
  for (const [name, counts] of Object.entries(stored)) {
    const month = KEY_REGEX.exec(name)?.[1];
    if (!month) continue;
    months[month] ??= {};
    for (const [type, count] of cleanCounts(counts)) {
      months[month][type] = (months[month][type] ?? 0) + count;
    }
  }
  return months;
}
