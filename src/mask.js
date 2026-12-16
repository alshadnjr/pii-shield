import { detectPii } from './detectors/index.js';

/**
 * @typedef {import('./detectors/email.js').PiiMatch} PiiMatch
 * @typedef {import('./detectors/email.js').PiiType} PiiType
 * @typedef {Record<PiiType, number>} PiiCountsByType
 *
 * @typedef {object} MaskOptions
 * @property {(text: string) => PiiMatch[]} [detector]
 *
 * @typedef {object} MaskResult
 * @property {Record<string, any>} maskedBody
 * @property {(text: string) => string} restoreText
 * @property {(responseBody: Record<string, any>) => Record<string, any>} restoreResponse
 * @property {number} placeholderCount
 * @property {PiiCountsByType} countsByType
 * @property {number} totalMasked
 * @property {string[]} placeholders
 */

const ALLOWED_ROLES = new Set(['system', 'developer', 'user', 'assistant']);
const PLACEHOLDER_TOKEN_REGEX = /\[[A-Za-z0-9_-]+\]/g;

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
 * @param {string} str
 * @returns {string}
 */
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
function collectReservedTokensFromText(text, reservedTokens) {
  if (typeof text !== 'string' || !text) return;
  PLACEHOLDER_TOKEN_REGEX.lastIndex = 0;
  let m;
  while ((m = PLACEHOLDER_TOKEN_REGEX.exec(text)) !== null) {
    reservedTokens.add(m[0]);
  }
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

  if (body.stream !== undefined) {
    if (typeof body.stream !== 'boolean') {
      throw new MaskError('Invalid "stream" field; expected boolean.', 400);
    }
    if (body.stream === true) {
      throw new MaskError('Streaming is not supported by PII Shield.', 400);
    }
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
 * Restores masked placeholders in a string in a single regex pass so restored
 * values are never re-scanned and unknown placeholders stay unchanged.
 * @param {string} text
 * @param {Map<string, string>} placeholderToValue
 * @returns {string}
 */
export function restoreText(text, placeholderToValue) {
  if (typeof text !== 'string' || !text || !placeholderToValue || placeholderToValue.size === 0) {
    return text;
  }
  const keys = Array.from(placeholderToValue.keys()).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(keys.map(escapeRegExp).join('|'), 'g');
  return text.replace(pattern, (matched) => placeholderToValue.get(matched) ?? matched);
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
  const detector = options.detector || detectPii;
  const reservedTokens = validateAndCollectReserved(body);

  /** @type {Map<string, string>} */
  const valueToPlaceholder = new Map();
  /** @type {Map<string, string>} */
  const placeholderToValue = new Map();
  /** @type {Map<string, number>} */
  const typeCounters = new Map();
  /** @type {PiiCountsByType} */
  const countsByType = {
    EMAIL: 0,
    PHONE: 0,
    AADHAAR: 0,
    PAN: 0,
    CREDIT_CARD: 0,
  };

  /**
   * @param {PiiType} type
   * @param {string} value
   * @returns {string}
   */
  function getOrAssignPlaceholder(type, value) {
    const key = `${type}:${value}`;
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

  /**
   * @param {string} text
   * @returns {string}
   */
  function maskString(text) {
    if (typeof text !== 'string' || !text) return text;
    /** @type {PiiMatch[]} */
    let matches;
    try {
      matches = detector(text);
    } catch {
      throw new MaskError('Failed to mask request payload safely.', 500);
    }

    if (!Array.isArray(matches)) {
      throw new MaskError('Failed to mask request payload safely.', 500);
    }
    if (matches.length === 0) return text;

    let result = '';
    let cursor = 0;
    for (const match of matches) {
      if (
        !match ||
        typeof match.type !== 'string' ||
        typeof match.value !== 'string' ||
        typeof match.start !== 'number' ||
        typeof match.end !== 'number' ||
        match.start < cursor ||
        match.end > text.length
      ) {
        throw new MaskError('Failed to mask request payload safely.', 500);
      }
      result += text.slice(cursor, match.start);
      result += getOrAssignPlaceholder(match.type, match.value);
      countsByType[match.type] = (countsByType[match.type] || 0) + 1;
      cursor = match.end;
    }
    result += text.slice(cursor);
    return result;
  }

  const maskedMessages = body.messages.map((/** @type {Record<string, any>} */ msg) => {
    /** @type {Record<string, any>} */
    const nextMsg = {
      role: msg.role,
    };
    if (msg.name !== undefined) {
      nextMsg.name = maskString(msg.name);
    }
    nextMsg.content =
      typeof msg.content === 'string'
        ? maskString(msg.content)
        : msg.content.map((/** @type {{ type: string, text: string }} */ part) => ({
            type: 'text',
            text: maskString(part.text),
          }));
    return nextMsg;
  });

  // Explicit top-level allowlist only (drops response_format, user, and any unknown fields)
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
    restoreResponse,
    placeholderCount: placeholderToValue.size,
    countsByType,
    totalMasked,
    placeholders: Array.from(placeholderToValue.keys()),
  };
}
