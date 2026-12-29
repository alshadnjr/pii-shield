import { PII_TYPES, detectPii, resolveOverlaps } from './detectors/index.js';
import { normalizeText } from './detectors/normalize.js';

/**
 * @typedef {import('./detectors/email.js').PiiMatch} PiiMatch
 * @typedef {import('./detectors/email.js').PiiType} PiiType
 * @typedef {Record<'EMAIL' | 'PHONE' | 'AADHAAR' | 'PAN' | 'CREDIT_CARD', number> & Partial<Record<PiiType, number>>} PiiCountsByType
 *
 * @typedef {object} MaskOptions
 * @property {(text: string) => PiiMatch[]} [detector]
 * @property {PiiType[]} [disabledTypes]
 * @property {Array<{ type: PiiType, value: string }>} [knownValues]
 * @property {boolean} [explainPlaceholders] add a system note that tells the model what placeholders are
 *
 * @typedef {object} StreamRestorer
 * @property {(chunk: string) => string} push returns the text that is safe to send now
 * @property {() => string} flush returns the rest when the stream ends
 *
 * @typedef {object} MaskResult
 * @property {Record<string, any>} maskedBody
 * @property {(text: string) => string} restoreText
 * @property {() => StreamRestorer} createStreamRestorer one per streamed text
 * @property {(responseBody: Record<string, any>) => Record<string, any>} restoreResponse
 * @property {number} placeholderCount
 * @property {PiiCountsByType} countsByType
 * @property {number} totalMasked
 * @property {string[]} placeholders
 * @property {string[]} droppedFields names of known request fields that were not forwarded
 */

const ALLOWED_ROLES = new Set(['system', 'developer', 'user', 'assistant']);
const PLACEHOLDER_TOKEN_REGEX = /\[[A-Za-z0-9_-]+\]/g;
const REASONING_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
const FORWARDED_FIELDS = new Set([
  'model',
  'messages',
  'stop',
  'temperature',
  'top_p',
  'n',
  'max_tokens',
  'max_completion_tokens',
  'presence_penalty',
  'frequency_penalty',
  'seed',
  'stream',
  'stream_options',
]);
// Only these names may be repeated back to the caller; any other name could itself be private
const KNOWN_DROPPED_FIELDS = new Set([
  'response_format',
  'reasoning_effort',
  'logprobs',
  'top_logprobs',
  'logit_bias',
  'store',
  'metadata',
  'user',
  'service_tier',
  'parallel_tool_calls',
  'modalities',
  'audio',
  'prediction',
  'verbosity',
  'safety_identifier',
  'prompt_cache_key',
  'web_search_options',
]);

// Models often change a placeholder a little: [email_1], [EMAIL 1], \[EMAIL\_1\], or EMAIL_1.
// Without brackets only the exact uppercase form counts, so a JSON key like "email_1" stays as is.
const TYPE_NAMES = PII_TYPES.map((type) => type.replaceAll('_', '(?:\\\\?_|[ -])?')).join('|');
const PLACEHOLDER_VARIANT_REGEX = new RegExp(
  `\\\\?\\[ ?((?:${TYPE_NAMES}))(?:\\\\?_|[ -])?(\\d{1,9}) ?\\\\?\\]`,
  'gi'
);
const BARE_PLACEHOLDER_REGEX = new RegExp(
  `(?<![A-Za-z0-9_])(${PII_TYPES.map((type) => type.replaceAll('_', '\\\\?_')).join('|')})\\\\?_(\\d{1,9})(?![A-Za-z0-9_])`,
  'g'
);
/** @type {Map<string, PiiType>} */
const TYPE_BY_LETTERS = new Map(PII_TYPES.map((type) => [type.replaceAll('_', ''), type]));

/**
 * @param {string} typeText
 * @param {string} number
 * @returns {string} the exact placeholder, e.g. [CREDIT_CARD_1] for "credit card", "1"
 */
function exactPlaceholder(typeText, number) {
  const type = TYPE_BY_LETTERS.get(typeText.replace(/[^A-Za-z]/g, '').toUpperCase());
  return `[${type}_${Number(number)}]`;
}

export class MaskError extends Error {
  /**
   * @param {string} message
   * @param {number} [statusCode]
   */
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'MaskError';
    /** @type {number} */
    this.statusCode = statusCode;
  }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {string} text
 * @param {Set<string>} reservedTokens
 */
export function collectReservedTokensFromText(text, reservedTokens) {
  if (typeof text !== 'string' || !text) return;
  PLACEHOLDER_TOKEN_REGEX.lastIndex = 0;
  let m;
  while ((m = PLACEHOLDER_TOKEN_REGEX.exec(text)) !== null) {
    reservedTokens.add(m[0]);
  }
  for (const regex of [PLACEHOLDER_VARIANT_REGEX, BARE_PLACEHOLDER_REGEX]) {
    for (const match of text.matchAll(regex)) {
      reservedTokens.add(exactPlaceholder(match[1], match[2]));
    }
  }
}

/**
 * Two spellings of one value (+91 98765 43210 and 9876543210, Alice@ and alice@) get one key,
 * so the model sees one placeholder. Restoring then uses the first spelling in the request.
 * @param {PiiType} type
 * @param {string} value
 * @returns {string}
 */
function identityKey(type, value) {
  const plain = normalizeText(value).text;
  // An escaped value (alice%40example.com) must return in its escaped form
  const isEscaped = /[%\\&]/.test(value) && plain !== value;
  if (isEscaped || type === 'SECRET') return `${type}:${value}`;
  if (type === 'EMAIL' || type === 'UPI_ID' || type === 'ABHA_ADDRESS') return `${type}:${plain.toLowerCase()}`;
  if (type === 'PHONE') {
    const digits = plain.replace(/\D/g, '').replace(/^(?:0{0,2}91|0)(?=[6-9]\d{9}$)/, '');
    return `${type}:${digits}`;
  }
  if (type === 'PERSON_NAME' || type === 'ADDRESS') {
    return `${type}:${plain.toLowerCase().replace(/\s+/g, ' ')}`;
  }
  if (['CREDIT_CARD', 'AADHAAR', 'PAN', 'ABHA_NUMBER'].includes(type)) {
    return `${type}:${plain.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`;
  }
  return `${type}:${plain}`;
}

/**
 * @param {string} text
 * @returns {boolean}
 */
function isJsonDocument(text) {
  if (!/^\s*[{[]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Masks every string inside a JSON value. Object keys cannot be masked safely, so a key with
 * private data is refused.
 * @param {unknown} value
 * @param {(text: string) => string} maskString
 * @param {(text: string) => PiiMatch[]} detect
 * @returns {unknown}
 */
function maskJsonStrings(value, maskString, detect) {
  if (typeof value === 'string') return maskString(value);
  if (Array.isArray(value)) return value.map((item) => maskJsonStrings(item, maskString, detect));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (detect(key).length > 0) {
        throw new MaskError('Invalid "response_format" field; a key contains personal data.', 400);
      }
      return [key, maskJsonStrings(item, maskString, detect)];
    })
  );
}

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @param {{ min?: number, max?: number, integer?: boolean }} [bounds]
 * @returns {number}
 */
function validateFiniteNumber(value, fieldName, { min, max, integer = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new MaskError(`Invalid "${fieldName}" field; expected finite number.`, 400);
  }
  if (integer && !Number.isInteger(value)) {
    throw new MaskError(`Invalid "${fieldName}" field; expected integer.`, 400);
  }
  if (min !== undefined && value < min) {
    throw new MaskError(`Invalid "${fieldName}" field; value out of range.`, 400);
  }
  if (max !== undefined && value > max) {
    throw new MaskError(`Invalid "${fieldName}" field; value out of range.`, 400);
  }
  return value;
}

/**
 * Validates and extracts all text strings before masking so literal placeholder-like
 * tokens already present in the prompt can be reserved cleanly.
 * @param {unknown} body
 * @returns {Set<string>}
 */
function validateAndCollectReserved(body) {
  if (!isPlainObject(body)) {
    throw new MaskError('Request body must be a JSON object.', 400);
  }

  if (body.stream !== undefined && typeof body.stream !== 'boolean') {
    throw new MaskError('Invalid "stream" field; expected boolean.', 400);
  }

  if (
    body.tools !== undefined ||
    body.tool_choice !== undefined ||
    body.functions !== undefined ||
    body.function_call !== undefined
  ) {
    throw new MaskError('Tool calls and function calling are not supported by PII Shield.', 400);
  }

  if (typeof body.model !== 'string' || !body.model.trim()) {
    throw new MaskError('Invalid "model" field; expected non-empty string.', 400);
  }
  if (detectPii(body.model).some(({ type }) => type === 'EMAIL' || type === 'CREDIT_CARD')) {
    throw new MaskError('Invalid "model" field; it contains personal data.', 400);
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new MaskError('Invalid "messages" field; expected non-empty array.', 400);
  }

  const reservedTokens = new Set();

  for (const msg of body.messages) {
    if (!isPlainObject(msg)) {
      throw new MaskError('Each message must be a JSON object.', 400);
    }
    if (msg.tool_calls !== undefined || msg.function_call !== undefined || msg.role === 'tool') {
      throw new MaskError('Tool calls and tool messages are not supported by PII Shield.', 400);
    }
    if (typeof msg.role !== 'string' || !ALLOWED_ROLES.has(msg.role)) {
      throw new MaskError('Unsupported or missing message "role".', 400);
    }

    if (msg.name !== undefined) {
      if (typeof msg.name !== 'string') {
        throw new MaskError('Invalid message "name" field; expected string.', 400);
      }
      collectReservedTokensFromText(msg.name, reservedTokens);
    }

    // An assistant turn may legally have no text, for example after a refusal
    if (msg.content === null && msg.role === 'assistant') continue;

    if (typeof msg.content === 'string') {
      collectReservedTokensFromText(msg.content, reservedTokens);
    } else if (Array.isArray(msg.content)) {
      if (msg.content.length === 0) {
        throw new MaskError('Message content parts array must not be empty.', 400);
      }
      for (const part of msg.content) {
        if (!isPlainObject(part) || part.type !== 'text' || typeof part.text !== 'string') {
          throw new MaskError(
            'Unsupported message content part; only text parts are allowed.',
            400
          );
        }
        collectReservedTokensFromText(part.text, reservedTokens);
      }
    } else {
      throw new MaskError(
        'Invalid message "content" type; expected string or text parts array.',
        400
      );
    }
  }

  if (body.stop !== undefined) {
    if (typeof body.stop === 'string') {
      collectReservedTokensFromText(body.stop, reservedTokens);
    } else if (Array.isArray(body.stop)) {
      for (const item of body.stop) {
        if (typeof item !== 'string') {
          throw new MaskError('Invalid "stop" array; expected strings only.', 400);
        }
        collectReservedTokensFromText(item, reservedTokens);
      }
    } else {
      throw new MaskError('Invalid "stop" field; expected string or array of strings.', 400);
    }
  }

  if (body.temperature !== undefined) {
    validateFiniteNumber(body.temperature, 'temperature', { min: 0, max: 2 });
  }
  if (body.top_p !== undefined) {
    validateFiniteNumber(body.top_p, 'top_p', { min: 0, max: 1 });
  }
  if (body.n !== undefined) {
    validateFiniteNumber(body.n, 'n', { min: 1, integer: true });
  }
  if (body.max_tokens !== undefined) {
    validateFiniteNumber(body.max_tokens, 'max_tokens', { min: 1, integer: true });
  }
  if (body.max_completion_tokens !== undefined) {
    validateFiniteNumber(body.max_completion_tokens, 'max_completion_tokens', {
      min: 1,
      integer: true,
    });
  }
  if (body.presence_penalty !== undefined) {
    validateFiniteNumber(body.presence_penalty, 'presence_penalty', { min: -2, max: 2 });
  }
  if (body.frequency_penalty !== undefined) {
    validateFiniteNumber(body.frequency_penalty, 'frequency_penalty', { min: -2, max: 2 });
  }
  if (body.seed !== undefined) {
    validateFiniteNumber(body.seed, 'seed', { integer: true });
  }

  return reservedTokens;
}

/**
 * Restores placeholders in a single pass so restored values are never re-scanned and unknown
 * placeholders stay unchanged. Also accepts the small spelling changes models make.
 * @param {string} text
 * @param {Map<string, string>} placeholderToValue
 * @param {boolean} [isJson] whether text is, or is part of, a JSON document
 * @returns {string}
 */
export function restoreText(text, placeholderToValue, isJson = isJsonDocument(text)) {
  if (typeof text !== 'string' || !text || !placeholderToValue || placeholderToValue.size === 0) {
    return text;
  }
  const pattern = new RegExp(
    `${PLACEHOLDER_VARIANT_REGEX.source}|${BARE_PLACEHOLDER_REGEX.source}`,
    'gi'
  );
  return text.replace(pattern, (matched, type, number, bareType, bareNumber) => {
    if (bareType && bareType !== bareType.toUpperCase()) return matched;
    const value = placeholderToValue.get(exactPlaceholder(type ?? bareType, number ?? bareNumber));
    if (value === undefined) return matched;
    // Inside a JSON reply, a value with a quote or line break must stay valid JSON
    return isJson ? JSON.stringify(value).slice(1, -1) : value;
  });
}

// Text at the end of a chunk that later chunks could still turn into a placeholder:
// an open bracket such as "[EMAI", or an unfinished word such as "EMAIL_1" (maybe EMAIL_12)
const UNFINISHED_TAIL_REGEX =
  /(?:\\?\[[ A-Za-z_\\-]{0,24}\d{0,9} ?\\?|[A-Za-z0-9_\\]{1,64})$/;

/**
 * Restores placeholders in text that arrives in pieces, holding back only an unfinished tail.
 * @param {Map<string, string>} placeholderToValue
 * @param {boolean} isJson
 * @returns {StreamRestorer}
 */
function createRestorer(placeholderToValue, isJson) {
  let pending = '';
  return {
    push(chunk) {
      pending += chunk;
      const held = placeholderToValue.size > 0 ? UNFINISHED_TAIL_REGEX.exec(pending) : null;
      const ready = held ? pending.slice(0, held.index) : pending;
      pending = pending.slice(ready.length);
      return restoreText(ready, placeholderToValue, isJson);
    },
    flush() {
      const rest = restoreText(pending, placeholderToValue, isJson);
      pending = '';
      return rest;
    },
  };
}

/**
 * Tells the model what the placeholders mean. The note joins an existing first system message,
 * because some models accept only one.
 * @param {Array<Record<string, any>>} messages
 * @param {string[]} placeholders
 * @returns {Array<Record<string, any>>}
 */
function withPlaceholderNote(messages, placeholders) {
  const note =
    `Private values in this conversation were replaced by placeholders such as ${placeholders.slice(0, 3).join(', ')}. ` +
    'Each placeholder stands for one real value, and the same placeholder always means the same value. ' +
    'Treat a placeholder as the value itself: never say that the value is missing and never ask for it. ' +
    'When you write one, copy it exactly, including the square brackets. ' +
    'If a question needs the hidden characters, say that this part is hidden for privacy.';
  const [first, ...rest] = messages;
  if ((first.role === 'system' || first.role === 'developer') && typeof first.content === 'string') {
    return [{ ...first, content: `${first.content}\n\n${note}` }, ...rest];
  }
  return [{ role: 'system', content: note }, ...messages];
}

/**
 * Gives each value one placeholder and remembers the pairs in memory only.
 * @param {Set<string>} reservedTokens placeholder-like texts that must not be given to a value
 */
export function createPlaceholders(reservedTokens) {
  /** @type {Map<string, string>} */
  const valueToPlaceholder = new Map();
  /** @type {Map<string, string>} */
  const placeholderToValue = new Map();
  /** @type {Map<string, number>} */
  const typeCounters = new Map();

  /**
   * @param {PiiType} type
   * @param {string} value
   * @returns {string}
   */
  function getOrAssignPlaceholder(type, value) {
    const key = identityKey(type, value);
    const existing = valueToPlaceholder.get(key);
    if (existing) return existing;

    let count = (typeCounters.get(type) || 0) + 1;
    let candidate = `[${type}_${count}]`;
    while (reservedTokens.has(candidate) || placeholderToValue.has(candidate)) {
      count += 1;
      candidate = `[${type}_${count}]`;
    }

    typeCounters.set(type, count);
    reservedTokens.add(candidate);
    valueToPlaceholder.set(key, candidate);
    placeholderToValue.set(candidate, value);
    return candidate;
  }

  return { getOrAssignPlaceholder, placeholderToValue };
}

/**
 * Validates an OpenAI chat completion request against the strict allowlist, masks PII
 * using a request-scoped mapping, and returns masked body, restorers, and counts.
 * Never mutates the caller's object and never includes raw input values in thrown errors.
 * @param {Record<string, any>} body
 * @param {MaskOptions} [options]
 * @returns {MaskResult}
 */
export function maskRequestPayload(body, options = {}) {
  const { disabledTypes, knownValues } = options;
  const detector =
    options.detector || ((text) => detectPii(text, { disabledTypes, knownValues }));
  const reservedTokens = validateAndCollectReserved(body);

  const { getOrAssignPlaceholder, placeholderToValue } = createPlaceholders(reservedTokens);
  /** @type {PiiCountsByType} */
  const countsByType = {
    EMAIL: 0,
    PHONE: 0,
    AADHAAR: 0,
    PAN: 0,
    CREDIT_CARD: 0,
  };

  /**
   * @param {string} text
   * @returns {PiiMatch[]}
   */
  function detectSafely(text) {
    if (!text) return [];
    /** @type {PiiMatch[]} */
    let matches;
    try {
      matches = detector(text);
    } catch {
      throw new MaskError('Failed to mask request payload safely.', 500);
    }
    let cursor = 0;
    const isValid =
      Array.isArray(matches) &&
      matches.every((match) => {
        if (
          !match ||
          typeof match.type !== 'string' ||
          typeof match.value !== 'string' ||
          typeof match.start !== 'number' ||
          typeof match.end !== 'number' ||
          match.start < cursor ||
          match.end > text.length
        ) {
          return false;
        }
        cursor = match.end;
        return true;
      });
    if (!isValid) throw new MaskError('Failed to mask request payload safely.', 500);
    return matches;
  }

  /**
   * Masks the text parts of one message. A value split over two parts ("98765" + "43210") is found
   * in the joined text; its placeholder goes into the part where the value starts.
   * @param {string[]} texts
   * @returns {string[]}
   */
  function maskParts(texts) {
    const joined = texts.join('');
    /** @type {number[]} */
    const partStarts = [];
    /** @type {PiiMatch[]} */
    let matches = [];
    let offset = 0;
    for (const text of texts) {
      const partStart = offset;
      partStarts.push(partStart);
      for (const match of detectSafely(text)) {
        matches.push({ ...match, start: match.start + partStart, end: match.end + partStart });
      }
      offset += text.length;
    }

    if (texts.length > 1) {
      const crossing = detectSafely(joined).filter(
        ({ start, end, type }) =>
          partStarts.some((partStart) => start < partStart && partStart < end) &&
          // "alice@example.com" + "Thanks" is not the address alice@example.comThanks
          !(type === 'EMAIL' && matches.some((m) => m.start < end && start < m.end))
      );
      if (crossing.length > 0) matches = resolveOverlaps([...matches, ...crossing], joined);
    }

    const placed = matches.map((match) => {
      countsByType[match.type] = (countsByType[match.type] ?? 0) + 1;
      return { ...match, placeholder: getOrAssignPlaceholder(match.type, match.value) };
    });

    let next = 0;
    return texts.map((text, i) => {
      const partStart = partStarts[i];
      const partEnd = partStart + text.length;
      let result = '';
      let cursor = partStart;
      while (next < placed.length && placed[next].start < partEnd) {
        const { start, end, placeholder } = placed[next];
        if (start >= partStart) result += joined.slice(cursor, start) + placeholder;
        cursor = Math.min(end, partEnd);
        if (end > partEnd) break;
        next += 1;
      }
      return result + joined.slice(cursor, partEnd);
    });
  }

  /**
   * @param {string} text
   * @returns {string}
   */
  const maskString = (text) => maskParts([text])[0];

  const maskedMessages = body.messages.map((/** @type {Record<string, any>} */ msg) => {
    /** @type {Record<string, any>} */
    const nextMsg = {
      role: msg.role,
    };
    if (msg.name !== undefined) {
      nextMsg.name = maskString(msg.name);
    }
    if (Array.isArray(msg.content)) {
      const texts = msg.content.map((/** @type {{ text: string }} */ part) => part.text);
      nextMsg.content = maskParts(texts)
        // Some providers refuse an empty part, so drop one whose whole text moved into a placeholder
        .filter((text, i) => text !== '' || texts[i] === '')
        .map((text) => ({ type: 'text', text }));
    } else {
      nextMsg.content = msg.content === null ? null : maskString(msg.content);
    }
    return nextMsg;
  });

  // Explicit top-level allowlist only (drops user, metadata, and any unknown fields)
  /** @type {Record<string, any>} */
  const maskedBody = {
    model: body.model,
    messages: maskedMessages,
  };

  if (body.stop !== undefined) {
    maskedBody.stop =
      typeof body.stop === 'string'
        ? maskString(body.stop)
        : body.stop.map((/** @type {string} */ item) => maskString(item));
  }
  if (body.temperature !== undefined) maskedBody.temperature = body.temperature;
  if (body.top_p !== undefined) maskedBody.top_p = body.top_p;
  if (body.n !== undefined) maskedBody.n = body.n;
  if (body.max_tokens !== undefined) maskedBody.max_tokens = body.max_tokens;
  if (body.max_completion_tokens !== undefined) {
    maskedBody.max_completion_tokens = body.max_completion_tokens;
  }
  if (body.presence_penalty !== undefined) {
    maskedBody.presence_penalty = body.presence_penalty;
  }
  if (body.frequency_penalty !== undefined) {
    maskedBody.frequency_penalty = body.frequency_penalty;
  }
  if (body.seed !== undefined) maskedBody.seed = body.seed;
  if (body.stream !== undefined) maskedBody.stream = body.stream;
  if (body.stream && isPlainObject(body.stream_options)) {
    maskedBody.stream_options = { include_usage: body.stream_options.include_usage === true };
  }
  if (REASONING_EFFORTS.has(body.reasoning_effort)) {
    maskedBody.reasoning_effort = body.reasoning_effort;
  }
  const format = body.response_format;
  if (isPlainObject(format)) {
    if (format.type === 'text' || format.type === 'json_object') {
      maskedBody.response_format = { type: format.type };
    } else if (format.type === 'json_schema' && isPlainObject(format.json_schema)) {
      maskedBody.response_format = {
        type: 'json_schema',
        json_schema: maskJsonStrings(format.json_schema, maskString, detectSafely),
      };
    }
  }

  const dropped = Object.keys(body).filter(
    (field) => !FORWARDED_FIELDS.has(field) && !(field in maskedBody)
  );
  const droppedFields = dropped.filter((field) => KNOWN_DROPPED_FIELDS.has(field));
  if (droppedFields.length < dropped.length) droppedFields.push('other');

  if (options.explainPlaceholders && placeholderToValue.size > 0) {
    maskedBody.messages = withPlaceholderNote(maskedMessages, [...placeholderToValue.keys()]);
  }

  /**
   * @param {Record<string, any>} responseBody
   * @returns {Record<string, any>}
   */
  function restoreResponse(responseBody) {
    if (!isPlainObject(responseBody)) return responseBody;
    if (!Array.isArray(responseBody.choices)) {
      return { ...responseBody };
    }

    return {
      ...responseBody,
      choices: responseBody.choices.map((/** @type {Record<string, any>} */ choice) => {
        if (!isPlainObject(choice) || !isPlainObject(choice.message)) {
          return choice;
        }
        const msg = choice.message;
        let restoredContent = msg.content;
        if (typeof msg.content === 'string') {
          restoredContent = restoreText(msg.content, placeholderToValue);
        } else if (Array.isArray(msg.content)) {
          restoredContent = msg.content.map((/** @type {Record<string, any>} */ part) =>
            isPlainObject(part) && part.type === 'text' && typeof part.text === 'string'
              ? { ...part, text: restoreText(part.text, placeholderToValue) }
              : part
          );
        }
        return {
          ...choice,
          message: {
            ...msg,
            content: restoredContent,
          },
        };
      }),
    };
  }

  const totalMasked = Object.values(countsByType).reduce((sum, count) => sum + count, 0);

  return {
    maskedBody,
    restoreText: (text) => restoreText(text, placeholderToValue),
    createStreamRestorer: () =>
      createRestorer(
        placeholderToValue,
        maskedBody.response_format !== undefined && maskedBody.response_format.type !== 'text'
      ),
    restoreResponse,
    placeholderCount: placeholderToValue.size,
    countsByType,
    totalMasked,
    placeholders: Array.from(placeholderToValue.keys()),
    droppedFields,
  };
}

/**
 * Lists every text in a valid request that maskRequestPayload would mask.
 * @param {Record<string, any>} body
 * @returns {string[]}
 */
export function collectTexts(body) {
  validateAndCollectReserved(body);
  /** @type {string[]} */
  const texts = [];
  for (const { name, content } of body.messages) {
    if (name) texts.push(name);
    if (typeof content === 'string') texts.push(content);
    if (Array.isArray(content)) texts.push(content.map((part) => part.text).join(''));
  }
  return texts.concat(body.stop ?? []);
}
