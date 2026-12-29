import {
  AMBIGUOUS_GIVEN_NAMES,
  COMMON_ENGLISH,
  FAMILY_NAMES,
  GIVEN_NAMES,
  MEDICINE_ENDING,
  MIDDLE,
  NOT_A_PERSON_AFTER,
  NOT_NAMES,
} from './nameLists.js';

/**
 * @typedef {import('./email.js').PiiMatch} PiiMatch
 *
 * @typedef {object} Word
 * @property {string} text
 * @property {string} lower
 * @property {number} start
 * @property {number} end
 * @property {boolean} isCapital starts with a capital letter
 * @property {boolean} isAllCaps two or more letters, all capital
 * @property {boolean} isInitial one capital letter, as in "R. Sharma"
 * @property {boolean} isListed on one of the name lists
 * @property {boolean} isStop never part of a name
 *
 * @typedef {{ first: number, last: number }} Run words first to last, both included
 */

const MAX_WORDS = 4;
// "@", "_" and digits next to a word mean an address, a placeholder or a code, not a name
const WORD_REGEX =
  /(?<![\p{L}\p{M}\p{N}@_])\p{L}(?:[\p{L}\p{M}]|['’-](?=\p{L}))*(?![\p{L}\p{M}\p{N}@_])/gu;
const SPACE_REGEX = /^[ \t]{1,2}$/;
const DOT_REGEX = /^\.[ \t]{0,2}$/;
// "Md. Rafi", "Kr. Singh", "Mohd. Imran"
const SHORT_FORMS = new Set(['md', 'mohd', 'kr', 'sk', 'st', 'ch']);

// "GitHub" and "JavaScript", but not "McDonald"
const PRODUCT_REGEX = /^(?!Mc|Mac|De|La)\p{L}*\p{Ll}\p{Lu}/u;

const NEXT = String.raw`(?:\.[ \t]{0,2}|[ \t]{1,2})`;
const RELATIVES = 'patient|husband|wife|brother|sister|son|daughter|father|mother|guardian|attendant|nominee|nurse|doctor';

/**
 * What stands in front of a name. A strong cue is enough for an unknown name; a weak one also has
 * other meanings ("MR scan", "tablet w/o sugar"), so it needs a word from the name lists.
 */
const TITLE_REGEX = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:mr|mrs|ms|miss|dr|prof|shri|shree|sri|smt|shrimati|kumari|kum)(?:\.?\)${NEXT}?|${NEXT})(?=\p{L})`,
  'giu'
);
const PATIENT_REGEX = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${RELATIVES})[ \t]{1,2}(?=\p{L})`, 'giu');
const RELATION_REGEX =
  /(?<![\p{L}\p{N}_])(?:[sdwc][ ]?\/[ ]?o|(?:son|daughter|wife|husband) of)(?![\p{L}\p{N}_])\.?[ \t]{0,2}[:-]?[ \t]{0,2}(?=\p{L})/giu;
const LABEL_REGEX = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:(?:(\p{L}{1,20})(?:['’]s)?[ \t_]{1,2})?name(?:[ \t]of[ \t](?:the[ \t])?(?:${RELATIVES}|applicant|candidate|student|employee))?|${RELATIVES})` +
    String.raw`["'*_]{0,3}(?:[ \t]{0,3}[:=|][:=|\s"'*_]{0,6}|[ \t]{1,3}-[ \t]{0,3}|[ \t]is[ \t]{1,2})(?=\p{L})`,
  'giu'
);
// "Company name: ..." is not about a person
const NOT_A_PERSON_BEFORE =
  /^(?:app|application|area|bank|book|brand|branch|building|business|city|class|clinic|college|column|company|country|course|disease|district|domain|drug|event|field|file|firm|folder|function|generic|host|hospital|institute|item|medicine|model|module|organisation|organization|package|place|plan|product|project|road|salt|scheme|school|server|service|shop|society|state|store|street|table|team|test|town|university|user|variable|village)$/i;

/**
 * @param {string} text
 * @returns {Word[]}
 */
function findWords(text) {
  return Array.from(text.matchAll(WORD_REGEX), (match) => {
    const word = match[0].replace(/['’]s$/i, '');
    const lower = word.toLowerCase();
    const isListed =
      GIVEN_NAMES.has(lower) || AMBIGUOUS_GIVEN_NAMES.has(lower) || FAMILY_NAMES.has(lower);
    const isInitial = word.length === 1 && /\p{Lu}/u.test(word);
    return {
      text: word,
      lower,
      start: match.index,
      end: match.index + word.length,
      isCapital: /^\p{Lu}/u.test(word),
      isAllCaps: word.length > 1 && !/\p{Ll}/u.test(word) && /\p{Lu}/u.test(word),
      isInitial,
      isListed,
      isStop:
        !isListed &&
        // "A" and "I" are words unless a dot makes them initials; the "S" of "S/o" is no initial
        (isInitial
          ? (/[AI]/.test(word) && text[match.index + 1] !== '.') || text[match.index + 1] === '/'
          : NOT_NAMES.has(lower) || MEDICINE_ENDING.test(lower) || PRODUCT_REGEX.test(word)),
    };
  });
}

/**
 * Finds person names, mainly Indian ones, with rules only: a title or label in front ("Smt",
 * "patient", "S/o"), or a word from a small list of common names. No model is needed.
 * @param {string} text
 * @returns {PiiMatch[]}
 */
export function detectPersonNames(text) {
  if (typeof text !== 'string' || !text) return [];
  const words = findWords(text);
  if (words.length === 0) return [];
  const indexByStart = new Map(words.map((word, index) => [word.start, index]));
  const indexByEnd = new Map(words.map((word, index) => [word.end, index]));
  /** @type {Run[]} */
  const runs = [];

  /** @param {number} index @returns {boolean} whether this word and the next can be one name */
  function isJoined(index) {
    const word = words[index];
    const next = words[index + 1];
    if (!word || !next || next.start - word.end > 3) return false;
    const gap = text.slice(word.end, next.start);
    return (
      SPACE_REGEX.test(gap) ||
      ((word.isInitial || SHORT_FORMS.has(word.lower)) && DOT_REGEX.test(gap))
    );
  }

  /** @param {Word} word */
  const canBeName = (word) => !word.isStop && (word.isCapital || word.isListed);

  /**
   * Reads a name to the right. It ends at a stop word, or at an unknown word after a family name.
   * @param {number} first
   * @returns {Run | null}
   */
  function readRun(first) {
    let last = first - 1;
    let hasFamilyName = false;
    while (last - first + 1 < MAX_WORDS) {
      const word = words[last + 1];
      if (!word || (last >= first && !isJoined(last)) || !canBeName(word)) break;
      if (last >= first && !word.isListed && !word.isInitial) {
        if (hasFamilyName || NOT_A_PERSON_AFTER.has(word.lower)) break;
        // "Rahul UPI": an unknown code after a normally written name
        if (word.isAllCaps && !words[last].isAllCaps && !words[last].isInitial) break;
      }
      if (last >= first && FAMILY_NAMES.has(word.lower) && !MIDDLE.has(word.lower)) {
        hasFamilyName = true;
      }
      last += 1;
    }
    return last < first || (last === first && words[first].isInitial) ? null : { first, last };
  }

  /** @param {Run} run */
  const hasListedWord = ({ first, last }) => words.slice(first, last + 1).some((word) => word.isListed);

  /** @param {Run} run @returns {boolean} true for "Rajiv Gandhi Hospital", false for "Gandhi Bank: HDFC" */
  function isPlaceOrCompany({ last }) {
    const word = words[last + 1];
    if (!isJoined(last) || !word.isCapital || !NOT_A_PERSON_AFTER.has(word.lower)) return false;
    return !/^[ \t]*(?::|a\/c|account|no\b|details)/i.test(text.slice(word.end, word.end + 12));
  }

  /**
   * @param {RegExp} regex
   * @param {(cue: RegExpExecArray, run: Run) => boolean} accept
   */
  function readAfterCues(regex, accept) {
    for (const cue of text.matchAll(regex)) {
      const first = indexByStart.get(cue.index + cue[0].length);
      const run = first === undefined ? null : readRun(first);
      if (run && accept(cue, run)) runs.push(run);
    }
  }

  readAfterCues(TITLE_REGEX, ([cue], run) => {
    const isCode = /^[A-Z]{2,}[ \t]/.test(cue) || /^miss/i.test(cue);
    return !isCode || hasListedWord(run);
  });

  readAfterCues(PATIENT_REGEX, ([cue], run) => {
    const { isAllCaps } = words[run.first];
    // "Patient Feedback Form" is a heading and "patient HRCT" a test
    if (/^\p{Lu}/u.test(cue) || isAllCaps) return hasListedWord(run) && !isPlaceOrCompany(run);
    return !isPlaceOrCompany(run);
  });

  readAfterCues(LABEL_REGEX, (cue, run) => {
    if (cue[1] && NOT_A_PERSON_BEFORE.test(cue[1])) return false;
    // "| Name | Type |" is the head of a table
    if (cue[0].includes('|') && !hasListedWord(run)) return false;
    return !isPlaceOrCompany(run);
  });

  readAfterCues(RELATION_REGEX, (cue, run) => {
    // "w/o" also means "without" and "c/o" "complains of"
    if (/^[wc]/i.test(cue[0]) && cue[0].includes('/') && !hasListedWord(run)) return false;
    // The person before "S/o" is named too
    const before = /(?:[ \t]is(?:[ \t]the)?[ \t]|[ \t,]{1,3})$/.exec(text.slice(Math.max(0, cue.index - 8), cue.index));
    const nameEnd = cue.index - (before?.[0].length ?? 0);
    let first = indexByEnd.get(nameEnd) ?? -1;
    if (first !== -1 && canBeName(words[first])) {
      const last = first;
      while (last - first + 1 < MAX_WORDS && isJoined(first - 1) && canBeName(words[first - 1])) first -= 1;
      runs.push({ first, last });
    }
    return true;
  });

  // Names from the lists, without a cue
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (!word.isListed) continue;
    const previous = isJoined(index - 1) ? words[index - 1] : undefined;
    const next = isJoined(index) ? words[index + 1] : undefined;
    const isGiven = GIVEN_NAMES.has(word.lower);
    const isFamily = FAMILY_NAMES.has(word.lower);

    let first = -1;
    if (isGiven && (word.isCapital || (next && FAMILY_NAMES.has(next.lower)))) {
      first = index;
    } else if (word.isCapital && isFamily && previous && !previous.isStop && previous.isCapital) {
      // "Zorvan Thakre", "R. Sharma", "Ram Singh"
      first = index - 1;
    }
    if (first === -1) continue;
    while (index - first + 1 < MAX_WORDS && isJoined(first - 1)) {
      const left = words[first - 1];
      const isPart = left.isListed || left.isInitial || SHORT_FORMS.has(left.lower);
      if (left.isStop || !left.isCapital || !isPart) break;
      first -= 1;
    }
    const run = readRun(first);
    if (!run) continue;
    if (!isPlaceOrCompany(run)) runs.push(run);
    index = Math.max(index, run.last);
  }

  // A name that was found once is hidden everywhere, also when only a part of it is written
  const parts = new Set(
    runs
      .flatMap(({ first, last }) => words.slice(first, last + 1))
      .filter(({ text: part, isCapital, lower }) => isCapital && part.length > 2 && !COMMON_ENGLISH.has(lower))
      .map(({ text: part }) => part)
  );
  words.forEach((word, index) => {
    if (parts.has(word.text)) runs.push({ first: index, last: index });
  });

  return mergeRuns(runs).map(({ first, last }) => {
    const { start } = words[first];
    const { end } = words[last];
    return { type: 'PERSON_NAME', value: text.slice(start, end), start, end };
  });
}

/**
 * @param {Run[]} runs
 * @returns {Run[]} without overlaps
 */
function mergeRuns(runs) {
  /** @type {Run[]} */
  const merged = [];
  for (const run of [...runs].sort((a, b) => a.first - b.first || b.last - a.last)) {
    const previous = merged[merged.length - 1];
    if (previous && run.first <= previous.last) previous.last = Math.max(previous.last, run.last);
    else merged.push({ ...run });
  }
  return merged;
}
