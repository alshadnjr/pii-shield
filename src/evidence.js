import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PII_TYPES, detectPii } from './detectors/index.js';

/**
 * @typedef {'sent' | 'refused' | 'upstream_error'} Outcome
 *
 * @typedef {object} EvidenceDetails
 * @property {unknown} [model]
 * @property {unknown} [desk] value of the X-PII-Shield-Desk header
 * @property {boolean} [stream]
 * @property {Partial<Record<string, number>>} [countsByType]
 * @property {Outcome} outcome
 * @property {number} status
 * @property {number} ms
 *
 * @typedef {object} EvidenceRow
 * @property {1} v
 * @property {string} at
 * @property {string} id
 * @property {string} route
 * @property {string} [model]
 * @property {string} [desk]
 * @property {boolean} stream
 * @property {Record<string, number>} masked
 * @property {number} total
 * @property {Outcome} outcome
 * @property {number} status
 * @property {number} ms
 *
 * @typedef {ReturnType<typeof createEvidenceLog>} EvidenceLog
 * @typedef {ReturnType<typeof summarize>} EvidenceSummary
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_REGEX = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const FILE_REGEX = /^(\d{4}-(?:0[1-9]|1[0-2]))\.jsonl$/;
const DESK_REGEX = /^[a-z0-9-]{1,32}$/;
const MODEL_REGEX = /^[\w.:/-]{1,100}$/;
const OUTCOMES = new Set(['sent', 'refused', 'upstream_error']);

/**
 * The caller writes the desk and the model name, so either could hold a private value by mistake.
 * @param {unknown} label
 * @param {RegExp} format
 * @returns {string | undefined}
 */
function safeLabel(label, format) {
  if (typeof label !== 'string' || !format.test(label)) return undefined;
  return detectPii(label).length === 0 ? label : undefined;
}

/** @param {unknown} value */
const isCount = (value) => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** @param {unknown} month */
export const isMonth = (month) => typeof month === 'string' && MONTH_REGEX.test(month);

/**
 * Reads one line. A line that was cut off or edited into another shape is skipped.
 * @param {string} line
 * @returns {EvidenceRow | null}
 */
function parseRow(line) {
  try {
    const row = JSON.parse(line);
    const isValid =
      row.v === 1 &&
      !Number.isNaN(Date.parse(row.at)) &&
      typeof row.masked === 'object' &&
      Object.values(row.masked).every(isCount) &&
      isCount(row.total) &&
      OUTCOMES.has(row.outcome);
    return isValid ? row : null;
  } catch {
    return null;
  }
}

/**
 * Writes one line per proxied request: which types were hidden and how many, never a value.
 * Nothing derived from a value is kept either, because a hash of a 12-digit number can be
 * reversed by trying every number.
 * @param {{ dir: string, retentionDays: number, now?: () => Date }} options
 */
export function createEvidenceLog({ dir, retentionDays, now = () => new Date() }) {
  let failures = 0;

  /** @param {string} month */
  const fileOf = (month) => path.join(dir, `${month}.jsonl`);

  /** @returns {string[]} newest first */
  function months() {
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .flatMap((name) => FILE_REGEX.exec(name)?.[1] ?? [])
      .sort()
      .reverse();
  }

  /** @param {string} text */
  function append(text) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.appendFileSync(fileOf(now().toISOString().slice(0, 7)), text, { mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * shortcut: one server per folder. Two servers that share it could lose a line during clean-up;
   * use a lock file if that is ever needed.
   */
  function prune() {
    const cutoff = now().getTime() - retentionDays * DAY_MS;
    try {
      for (const month of months()) {
        const isOldMonth = month < new Date(cutoff).toISOString().slice(0, 7);
        const lines = fs.readFileSync(fileOf(month), 'utf8').split('\n').filter(Boolean);
        const kept = lines.filter((line) => {
          const row = parseRow(line);
          // A line that cannot be read has no date, so it goes with its month
          return row === null ? !isOldMonth : Date.parse(row.at) >= cutoff;
        });
        if (kept.length === lines.length) continue;
        if (kept.length === 0) {
          fs.rmSync(fileOf(month));
          continue;
        }
        // Rename last, so a crash half way never loses the rows that should stay
        const temporary = `${fileOf(month)}.tmp`;
        fs.writeFileSync(temporary, `${kept.join('\n')}\n`, { mode: 0o600 });
        fs.renameSync(temporary, fileOf(month));
      }
    } catch {
      failures += 1;
    }
  }

  prune();
  setInterval(prune, DAY_MS).unref();

  return {
    retentionDays,
    months,
    failures: () => failures,
    currentMonth: () => now().toISOString().slice(0, 7),

    /** Tells whether a line could be written now. Used before a stream, whose headers go out first. */
    canWrite: () => append(''),

    /**
     * @param {EvidenceDetails} details
     * @returns {boolean} false when the line could not be written
     */
    record({ model, desk, stream = false, countsByType = {}, outcome, status, ms }) {
      const masked = Object.fromEntries(
        PII_TYPES.flatMap((type) => (countsByType[type] ? [[type, countsByType[type]]] : []))
      );
      /** @type {EvidenceRow} */
      const row = {
        v: 1,
        at: now().toISOString(),
        id: `ev_${randomUUID()}`,
        route: 'chat.completions',
        model: safeLabel(model, MODEL_REGEX),
        desk: safeLabel(desk, DESK_REGEX),
        stream,
        masked,
        total: Object.values(masked).reduce((sum, count) => sum + count, 0),
        outcome,
        status,
        ms: Math.round(ms),
      };
      const isWritten = append(`${JSON.stringify(row)}\n`);
      if (!isWritten) failures += 1;
      return isWritten;
    },

    /**
     * shortcut: reads the whole month into memory; fine up to some 100,000 requests a month.
     * @param {string} month YYYY-MM
     * @returns {EvidenceRow[]}
     */
    readMonth(month) {
      if (!isMonth(month)) throw new Error('Invalid month.');
      if (!fs.existsSync(fileOf(month))) return [];
      return fs
        .readFileSync(fileOf(month), 'utf8')
        .split('\n')
        .flatMap((line) => parseRow(line) ?? []);
    },
  };
}

/**
 * @param {EvidenceRow[]} rows
 */
export function summarize(rows) {
  const outcomes = { sent: 0, refused: 0, upstream_error: 0 };
  /** @type {Map<string, number>} */
  const types = new Map();
  /** @type {Map<string, { requests: number, hidden: number }>} */
  const desks = new Map();
  /** @type {Map<string, { requests: number, hidden: number }>} */
  const days = new Map();
  let valuesHidden = 0;

  for (const row of rows) {
    outcomes[row.outcome] += 1;
    valuesHidden += row.total;
    for (const [type, count] of Object.entries(row.masked)) {
      types.set(type, (types.get(type) ?? 0) + count);
    }
    for (const [groups, key] of /** @type {const} */ ([
      [desks, row.desk ?? ''],
      [days, row.at.slice(0, 10)],
    ])) {
      const group = groups.get(key) ?? { requests: 0, hidden: 0 };
      groups.set(key, { requests: group.requests + 1, hidden: group.hidden + row.total });
    }
  }

  return {
    requests: rows.length,
    valuesHidden,
    outcomes,
    byType: [...types].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
    byDesk: [...desks]
      .map(([desk, group]) => ({ desk, ...group }))
      .sort((a, b) => b.requests - a.requests),
    byDay: [...days]
      .map(([day, group]) => ({ day, ...group }))
      .sort((a, b) => a.day.localeCompare(b.day)),
  };
}

/** @param {unknown} value */
function csvCell(value) {
  const text = String(value ?? '');
  // A leading = + - @ would run as a formula when a spreadsheet opens the file
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/**
 * @param {EvidenceRow[]} rows
 * @returns {string}
 */
export function toCsv(rows) {
  const fields = /** @type {const} */ ([
    'v', 'at', 'id', 'route', 'model', 'desk', 'stream', 'outcome', 'status', 'ms', 'total',
  ]);
  const lines = [
    [...fields, ...PII_TYPES],
    ...rows.map((row) => [
      ...fields.map((field) => row[field]),
      ...PII_TYPES.map((type) => row.masked[type] ?? 0),
    ]),
  ];
  return lines.map((cells) => `${cells.map(csvCell).join(',')}\r\n`).join('');
}
