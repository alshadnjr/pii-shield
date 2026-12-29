import 'dotenv/config';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { PII_TYPES } from './detectors/index.js';
import { createEvidenceLog, isMonth, summarize, toCsv } from './evidence.js';
import { REPORT_POLICY, renderReport } from './evidenceReport.js';
import { MaskError, collectTexts, maskRequestPayload } from './mask.js';
import { createNameFinder } from './names.js';
import { buildPreview } from './preview.js';
import { createChunkRestorer, readEventStream } from './stream.js';

/**
 * @typedef {import('express').Express} ExpressApp
 * @typedef {import('express').Request} ExpressRequest
 * @typedef {import('express').Response} ExpressResponse
 * @typedef {import('express').NextFunction} ExpressNext
 *
 * @typedef {object} ServerAppOptions
 * @property {string} [upstreamUrl]
 * @property {string | number} [maxBodySize]
 * @property {number} [upstreamTimeoutMs]
 * @property {typeof globalThis.fetch} [fetchImpl]
 * @property {string} [staticDir]
 * @property {string[]} [allowedHosts] extra host names accepted besides localhost
 * @property {boolean} [explainPlaceholders]
 * @property {string[]} [disabledTypes] data types that are not masked
 * @property {string} [nameModel] local model that finds names and addresses; empty means off
 * @property {string} [nameModelUrl]
 * @property {number} [nameModelTimeoutMs]
 * @property {string} [evidenceLog] 'on' writes one line of counts per proxied request
 * @property {string} [evidenceDir]
 * @property {string | number} [evidenceRetentionDays]
 * @property {string} [orgName] shown on the printable report
 */

export const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const DEFAULT_UPSTREAM_URL = 'https://api.openai.com';
const DEFAULT_MAX_BODY_SIZE = '1mb';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 30000;
const DEFAULT_NAME_MODEL_URL = 'http://127.0.0.1:11434';
const DEFAULT_NAME_MODEL_TIMEOUT_MS = 60000;
const DEFAULT_EVIDENCE_DIR = './evidence';
const DEFAULT_EVIDENCE_RETENTION_DAYS = 365;
// The caller hung up before the answer was complete
const CLIENT_CLOSED_STATUS = 499;
const MAX_REQUEST_URL_LENGTH = 2048;
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// Upstream statuses the caller can act on. The text is ours: upstream text may repeat the prompt.
/** @type {Record<number, string>} */
const RELAYED_UPSTREAM_ERRORS = {
  400: 'The model server rejected the request. Check the model name and settings.',
  401: 'The model server rejected the API key.',
  403: 'The model server denied access.',
  404: 'The model server could not find this model or address. Check the model name and UPSTREAM_URL.',
  413: 'The model server says the request is too large.',
  422: 'The model server could not process the request. Check the settings.',
  429: 'The model server is rate limiting. Try again later.',
};
const SAFE_UPSTREAM_CODES = new Set([
  'model_not_found',
  'context_length_exceeded',
  'invalid_api_key',
  'insufficient_quota',
  'rate_limit_exceeded',
  'unsupported_parameter',
  'unsupported_value',
]);

/**
 * @param {string} [list]
 * @returns {string[]}
 */
function splitList(list = '') {
  return list
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Checks type names, so a spelling mistake is an error and not a silently ignored setting.
 * @param {unknown} names
 * @returns {import('./detectors/index.js').PiiType[]}
 */
function parseTypes(names) {
  const types = Array.isArray(names) ? names.map((name) => String(name).toUpperCase()) : null;
  if (!types || types.some((type) => !PII_TYPES.some((known) => known === type))) {
    throw new MaskError(`Unknown data type. Use only: ${PII_TYPES.join(', ')}.`, 400);
  }
  return /** @type {import('./detectors/index.js').PiiType[]} */ (types);
}

/**
 * A spelling mistake must stop the start: a log that is silently off is found out too late.
 * @param {ServerAppOptions} options
 * @returns {import('./evidence.js').EvidenceLog | null}
 */
function openEvidenceLog(options) {
  const setting = (options.evidenceLog ?? process.env.EVIDENCE_LOG?.trim()) || 'off';
  if (setting !== 'on' && setting !== 'off') throw new Error('EVIDENCE_LOG must be "on" or "off".');
  if (setting === 'off') return null;
  const retentionDays = Number(
    options.evidenceRetentionDays ??
      (process.env.EVIDENCE_RETENTION_DAYS?.trim() || DEFAULT_EVIDENCE_RETENTION_DAYS)
  );
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error('EVIDENCE_RETENTION_DAYS must be a whole number of days, 1 or more.');
  }
  const dir = options.evidenceDir ?? (process.env.EVIDENCE_DIR?.trim() || DEFAULT_EVIDENCE_DIR);
  return createEvidenceLog({ dir: path.resolve(dir), retentionDays });
}

class UpstreamError extends MaskError {
  /**
   * @param {number} status
   * @param {string} [code]
   * @param {string} [retryAfter]
   */
  constructor(status, code, retryAfter) {
    const message = RELAYED_UPSTREAM_ERRORS[status];
    super(message ?? 'Upstream model request failed.', message ? status : 502);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/**
 * Reads only a known error code and the retry delay from a failed upstream reply.
 * @param {Response} upstreamRes
 * @returns {Promise<UpstreamError>}
 */
async function toUpstreamError(upstreamRes) {
  const body = await upstreamRes.json().catch(() => null);
  const code = isPlainObject(body) && isPlainObject(body.error) ? body.error.code : undefined;
  const retryAfter = upstreamRes.headers.get('retry-after') ?? '';
  return new UpstreamError(
    upstreamRes.status,
    SAFE_UPSTREAM_CODES.has(code) ? code : undefined,
    /^(?:\d{1,6}|[A-Za-z]{3}, [\w: ]{10,30})$/.test(retryAfter) ? retryAfter : undefined
  );
}

/**
 * Refuses requests addressed to, or sent from, any site other than this machine. Without this a
 * web page could point its own domain at 127.0.0.1 (DNS rebinding) and use the proxy.
 * @param {string[]} extraHosts
 * @returns {import('express').RequestHandler}
 */
function allowLocalCallersOnly(extraHosts) {
  const allowed = new Set([...LOCAL_HOSTS, ...extraHosts.map((host) => host.toLowerCase())]);
  /** @param {string} url */
  const isAllowed = (url) => {
    try {
      return allowed.has(new URL(url).hostname);
    } catch {
      return false;
    }
  };
  return (req, res, next) => {
    // Reading a static page needs no origin check: without CORS headers other sites cannot see it
    const origin = req.method === 'GET' || req.method === 'HEAD' ? undefined : req.get('origin');
    if (isAllowed(`http://${req.get('host')}`) && (origin === undefined || isAllowed(origin))) {
      next();
      return;
    }
    res.status(403).json({
      error: {
        message: 'This host or origin is not allowed. Add its host name to ALLOWED_HOSTS if you trust it.',
        type: 'invalid_request_error',
      },
    });
  };
}
const DEFAULT_STATIC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../web/dist'
);

/**
 * Validates raw request URLs against oversized URIs, null bytes, malformed encodings,
 * multi-encoded traversal sequences, and dot-prefixed segments.
 * @param {string} rawUrl
 * @returns {{ status: number, message: string } | null}
 */
function inspectRequestUrlSafety(rawUrl) {
  if (rawUrl.length > MAX_REQUEST_URL_LENGTH) {
    return { status: 414, message: 'Request URI exceeds allowed length.' };
  }
  if (rawUrl.includes('\0') || /%00/i.test(rawUrl)) {
    return { status: 400, message: 'Invalid null byte in request URI.' };
  }

  let current = rawUrl;
  for (let pass = 0; pass < 5; pass += 1) {
    if (current.includes('..') || current.includes('\\') || /%2e/i.test(current)) {
      return { status: 403, message: 'Forbidden path.' };
    }
    const pathOnly = current.split(/[?#]/)[0];
    if (pathOnly.split('/').some((segment) => segment.startsWith('.'))) {
      return { status: 403, message: 'Forbidden path.' };
    }

    let decoded;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return { status: 400, message: 'Malformed request URI encoding.' };
    }
    if (decoded.includes('\0')) {
      return { status: 400, message: 'Invalid null byte in request URI.' };
    }
    if (decoded === current) {
      break;
    }
    current = decoded;
  }

  if (current.includes('..') || current.includes('\\')) {
    return { status: 403, message: 'Forbidden path.' };
  }
  const finalPath = current.split(/[?#]/)[0];
  if (finalPath.split('/').some((segment) => segment.startsWith('.'))) {
    return { status: 403, message: 'Forbidden path.' };
  }
  return null;
}

/**
 * Parses a numeric or unit byte limit (e.g. 1024, "512kb", "1mb").
 * @param {string | number} rawLimit
 * @returns {number}
 */
export function parseByteLimit(rawLimit) {
  if (typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0) {
    return Math.floor(rawLimit);
  }
  if (typeof rawLimit === 'string') {
    const match = /^\s*(\d+(?:\.\d+)?)\s*(b|kb|mb)?\s*$/i.exec(rawLimit);
    if (match) {
      const value = Number(match[1]);
      const unit = (match[2] || 'b').toLowerCase();
      const scale = unit === 'mb' ? 1024 * 1024 : unit === 'kb' ? 1024 : 1;
      const bytes = Math.floor(value * scale);
      if (Number.isFinite(bytes) && bytes > 0) {
        return bytes;
      }
    }
  }
  throw new Error('MAX_BODY_SIZE must be a positive byte count or size string (e.g. "1mb").');
}

/**
 * Streaming JSON parser that enforces maxBytes incrementally on each incoming chunk
 * and aborts immediately when exceeded instead of draining or buffering the rest.
 * @param {number} maxBytes
 * @returns {import('express').RequestHandler}
 */
function createStreamingJsonParser(maxBytes) {
  return (req, res, next) => {
    const contentLengthHeader = req.headers['content-length'];
    if (typeof contentLengthHeader === 'string') {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        req.pause();
        res.set('Connection', 'close');
        res.once('finish', () => req.destroy());
        next(new MaskError('Request body exceeds the maximum allowed size.', 413));
        return;
      }
    }

    /** @type {Buffer[]} */
    let chunks = [];
    let receivedBytes = 0;
    let settled = false;

    const cleanupListeners = () => {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('aborted', onAborted);
    };

    /** @param {Buffer | string} chunk */
    const onData = (chunk) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      receivedBytes += buf.length;
      if (receivedBytes > maxBytes) {
        settled = true;
        chunks = [];
        cleanupListeners();
        req.pause();
        res.set('Connection', 'close');
        res.once('finish', () => req.destroy());
        next(new MaskError('Request body exceeds the maximum allowed size.', 413));
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      const rawText = Buffer.concat(chunks).toString('utf8');
      chunks = [];
      try {
        req.body = JSON.parse(rawText);
      } catch {
        next(new MaskError('Invalid JSON request body.', 400));
        return;
      }
      next();
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      chunks = [];
      cleanupListeners();
      next(new MaskError('Invalid request stream.', 400));
    };

    const onAborted = () => {
      if (settled) return;
      settled = true;
      chunks = [];
      cleanupListeners();
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Resolves the upstream chat completions URL solely from configuration,
 * never from incoming request URLs, headers, or body fields.
 * @param {string} rawBaseUrl
 * @returns {string}
 */
export function buildUpstreamChatCompletionsUrl(rawBaseUrl) {
  const value = typeof rawBaseUrl === 'string' && rawBaseUrl.trim() ? rawBaseUrl.trim() : '';
  if (!value) {
    throw new Error('UPSTREAM_URL must be a non-empty http or https URL.');
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('UPSTREAM_URL must be a valid URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('UPSTREAM_URL must use http or https protocol.');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = cleanPath.endsWith('/v1')
    ? `${cleanPath}/chat/completions`
    : `${cleanPath}/v1/chat/completions`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

/**
 * @param {unknown} details
 * @returns {Record<string, number> | undefined}
 */
function sanitizeUsageDetails(details) {
  if (!isPlainObject(details)) return undefined;
  /** @type {Record<string, number>} */
  const out = {};
  for (const [key, val] of Object.entries(details)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[key] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * @param {unknown} usage
 * @returns {Record<string, any> | undefined}
 */
function sanitizeUsage(usage) {
  if (!isPlainObject(usage)) return undefined;
  /** @type {Record<string, any>} */
  const out = {};
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
    if (typeof usage[key] === 'number' && Number.isFinite(usage[key])) {
      out[key] = usage[key];
    }
  }
  const promptDetails = sanitizeUsageDetails(usage.prompt_tokens_details);
  if (promptDetails) out.prompt_tokens_details = promptDetails;
  const completionDetails = sanitizeUsageDetails(usage.completion_tokens_details);
  if (completionDetails) out.completion_tokens_details = completionDetails;
  return out;
}

/**
 * Keeps only allowlisted OpenAI chat completion response fields and restores
 * placeholders inside choices[].message.content (and refusal if present).
 * Any unexpected or un-restored text fields are dropped.
 * @param {unknown} rawJson
 * @param {(responseBody: Record<string, any>) => Record<string, any>} restoreResponse
 * @param {(text: string) => string} restoreText
 * @returns {Record<string, any>}
 */
function sanitizeAndRestoreResponse(rawJson, restoreResponse, restoreText) {
  if (!isPlainObject(rawJson) || !Array.isArray(rawJson.choices)) {
    throw new MaskError('Upstream returned an unexpected response structure.', 502);
  }

  const restored = restoreResponse(rawJson);
  /** @type {Record<string, any>} */
  const out = {};

  if (typeof restored.id === 'string') out.id = restored.id;
  if (typeof restored.object === 'string') out.object = restored.object;
  if (typeof restored.created === 'number' && Number.isFinite(restored.created)) {
    out.created = restored.created;
  }
  if (typeof restored.model === 'string') out.model = restored.model;

  out.choices = restored.choices.map((/** @type {unknown} */ choice, /** @type {number} */ idx) => {
    if (!isPlainObject(choice) || !isPlainObject(choice.message)) {
      throw new MaskError('Upstream returned an invalid choice entry.', 502);
    }

    const msg = choice.message;
    /** @type {string | Array<{ type: 'text', text: string }> | null} */
    let safeContent = null;
    if (typeof msg.content === 'string') {
      safeContent = msg.content;
    } else if (Array.isArray(msg.content)) {
      safeContent = msg.content
        .filter(
          (/** @type {unknown} */ part) =>
            isPlainObject(part) && part.type === 'text' && typeof part.text === 'string'
        )
        .map((/** @type {Record<string, any>} */ part) => ({ type: 'text', text: part.text }));
    } else if (msg.content !== null && msg.content !== undefined) {
      throw new MaskError('Upstream returned unsupported message content.', 502);
    }

    /** @type {Record<string, any>} */
    const safeMessage = {
      role: typeof msg.role === 'string' ? msg.role : 'assistant',
      content: safeContent,
    };

    if (typeof msg.refusal === 'string') {
      safeMessage.refusal = restoreText(msg.refusal);
    }

    return {
      index:
        typeof choice.index === 'number' && Number.isInteger(choice.index) ? choice.index : idx,
      message: safeMessage,
      finish_reason:
        typeof choice.finish_reason === 'string' || choice.finish_reason === null
          ? choice.finish_reason
          : null,
    };
  });

  if (restored.usage !== undefined) {
    const safeUsage = sanitizeUsage(restored.usage);
    if (safeUsage) {
      out.usage = safeUsage;
    }
  }

  return out;
}

/**
 * Rejects non-JSON Content-Type headers before parsing request bodies.
 * @param {ExpressRequest} req
 * @param {ExpressResponse} _res
 * @param {ExpressNext} next
 */
function requireJsonContentType(req, _res, next) {
  if (!req.is('application/json')) {
    next(new MaskError('Content-Type must be application/json.', 400));
    return;
  }
  next();
}

/** @param {unknown} error */
const statusOf = (error) => (error instanceof MaskError ? error.statusCode : 500);

/**
 * Creates the Express app for PII Shield without opening a network socket,
 * allowing tests to mount or bind it on an ephemeral port.
 * @param {ServerAppOptions} [options]
 * @returns {ExpressApp}
 */
export function createApp(options = {}) {
  const upstreamEndpoint = buildUpstreamChatCompletionsUrl(
    options.upstreamUrl || process.env.UPSTREAM_URL || DEFAULT_UPSTREAM_URL
  );
  const maxBodyBytes = parseByteLimit(
    options.maxBodySize || process.env.MAX_BODY_SIZE || DEFAULT_MAX_BODY_SIZE
  );
  const upstreamTimeoutMs =
    options.upstreamTimeoutMs ??
    (Number(process.env.UPSTREAM_TIMEOUT_MS) || DEFAULT_UPSTREAM_TIMEOUT_MS);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const allowedHosts = options.allowedHosts ?? splitList(process.env.ALLOWED_HOSTS);
  const explainPlaceholders =
    options.explainPlaceholders ?? process.env.EXPLAIN_PLACEHOLDERS !== 'false';
  const disabledTypes = parseTypes(options.disabledTypes ?? splitList(process.env.DISABLED_TYPES));
  const nameModel = options.nameModel ?? process.env.NAME_MODEL?.trim();
  const findNames = nameModel
    ? createNameFinder({
        model: nameModel,
        baseUrl: options.nameModelUrl || process.env.NAME_MODEL_URL || DEFAULT_NAME_MODEL_URL,
        timeoutMs:
          options.nameModelTimeoutMs ??
          (Number(process.env.NAME_MODEL_TIMEOUT_MS) || DEFAULT_NAME_MODEL_TIMEOUT_MS),
      })
    : null;
  const evidence = openEvidenceLog(options);
  const orgName = options.orgName ?? process.env.ORG_NAME?.trim() ?? '';

  /**
   * Prepares the one evidence line of a proxied request. Handlers add what they learn to
   * res.locals.evidence; the first call of res.locals.recordEvidence writes the line.
   * @type {import('express').RequestHandler}
   */
  const trackEvidence = (req, res, next) => {
    const started = performance.now();
    let isRecorded = evidence === null;
    res.locals.evidence = {};
    res.locals.recordEvidence = (/** @type {number} */ status, /** @type {unknown} */ error) => {
      if (isRecorded) return;
      isRecorded = true;
      const { wasForwarded, ...details } = res.locals.evidence;
      const isWritten = evidence?.record({
        ...details,
        desk: req.get('x-pii-shield-desk'),
        outcome: !wasForwarded ? 'refused' : error ? 'upstream_error' : 'sent',
        status,
        ms: performance.now() - started,
      });
      if (!isWritten && !res.headersSent) res.set('X-PII-Shield-Evidence', 'failed');
    };
    // The caller may leave before there is an answer
    res.once('close', () => res.locals.recordEvidence(CLIENT_CLOSED_STATUS));
    next();
  };

  /**
   * @param {string[]} texts
   * @param {string[]} offTypes
   * @param {AbortSignal} signal
   */
  async function findKnownValues(texts, offTypes, signal) {
    const isOff = offTypes.includes('PERSON_NAME') && offTypes.includes('ADDRESS');
    return findNames && !isOff ? findNames(texts, signal) : [];
  }

  /**
   * Calls the model server. Headers are built from scratch, so caller headers never leak.
   * @param {ExpressRequest} req
   * @param {string} url
   * @param {AbortSignal} signal
   * @param {Record<string, any>} [body]
   * @returns {Promise<Response>}
   */
  async function callUpstream(req, url, signal, body) {
    /** @type {Record<string, string>} */
    const headers = body ? { 'Content-Type': 'application/json' } : {};
    const authHeader = req.get('authorization');
    if (typeof authHeader === 'string' && authHeader.trim()) headers.Authorization = authHeader;

    let upstreamRes;
    try {
      upstreamRes = await fetchImpl(url, {
        method: body ? 'POST' : 'GET',
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
        signal,
      });
    } catch {
      throw new MaskError('Upstream request failed.', 502);
    }
    if (
      upstreamRes.type === 'opaqueredirect' ||
      (upstreamRes.status >= 300 && upstreamRes.status < 400)
    ) {
      throw new MaskError('Upstream redirects are not permitted.', 502);
    }
    if (!upstreamRes.ok) throw await toUpstreamError(upstreamRes);
    return upstreamRes;
  }

  /**
   * Runs a handler with one abort signal for the whole exchange: it fires when the caller leaves
   * (so a model call does not keep running and costing money) or when the model is silent too long.
   * @param {(req: ExpressRequest, res: ExpressResponse, signal: AbortSignal, startTimer: () => void) => Promise<void>} handler
   * @returns {import('express').RequestHandler}
   */
  function withUpstreamLimits(handler) {
    return async (req, res, next) => {
      const controller = new AbortController();
      let timedOut = false;
      /** @type {NodeJS.Timeout | undefined} */
      let timer;
      const startTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, upstreamTimeoutMs);
      };
      res.once('close', () => {
        if (!res.writableFinished) controller.abort();
      });
      try {
        await handler(req, res, controller.signal, startTimer);
      } catch (err) {
        if (res.destroyed) return;
        const error = timedOut ? new MaskError('Upstream request timed out.', 504) : err;
        if (!res.headersSent) {
          next(error);
          return;
        }
        // The status is already sent, so the error must travel inside the stream
        res.locals.recordEvidence?.(statusOf(error), error);
        const message =
          error instanceof MaskError ? error.message : 'The model stream broke before it ended.';
        res.end(`data: ${JSON.stringify({ error: { message, type: 'proxy_error' } })}\n\n`);
      } finally {
        clearTimeout(timer);
      }
    };
  }

  const app = express();
  app.disable('x-powered-by');
  const jsonParser = createStreamingJsonParser(maxBodyBytes);

  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': CONTENT_SECURITY_POLICY,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.use(allowLocalCallersOnly(allowedHosts));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'pii-shield',
    });
  });

  // Local-only playground preview endpoint: never sets CORS headers, never calls upstream,
  // requires no API key, and never logs or persists caller inputs.
  app.post(
    '/api/preview',
    requireJsonContentType,
    jsonParser,
    withUpstreamLimits(async (req, res, signal) => {
      const { prompt, disabledTypes: chosenTypes } = isPlainObject(req.body) ? req.body : {};
      const offTypes = chosenTypes === undefined ? disabledTypes : parseTypes(chosenTypes);
      const knownValues =
        typeof prompt === 'string' ? await findKnownValues([prompt], offTypes, signal) : [];
      res
        .status(200)
        .json(buildPreview(prompt, { explainPlaceholders, disabledTypes: offTypes, knownValues }));
    })
  );

  app.get('/api/settings', (_req, res) => {
    res.status(200).json({
      types: PII_TYPES,
      disabledTypes,
      findsNames: findNames !== null,
      ...(evidence ? { evidenceLog: true } : {}),
    });
  });

  /**
   * Serves a page or file about one month of the evidence log, or 404 while the log is off.
   * @param {(res: ExpressResponse, log: import('./evidence.js').EvidenceLog, month: string) => void} send
   * @returns {import('express').RequestHandler}
   */
  const evidenceRoute = (send) => (req, res, next) => {
    if (!evidence) {
      next(new MaskError('Route not found.', 404));
      return;
    }
    const month = req.query.month ?? evidence.currentMonth();
    if (typeof month !== 'string' || !isMonth(month)) {
      next(new MaskError('Invalid "month"; expected YYYY-MM.', 400));
      return;
    }
    res.set('Cache-Control', 'no-store');
    send(res, evidence, month);
  };

  app.get(
    '/api/evidence',
    evidenceRoute((res, log, month) => {
      res.json({
        month,
        months: log.months(),
        retentionDays: log.retentionDays,
        failures: log.failures(),
        ...summarize(log.readMonth(month)),
      });
    })
  );

  app.get(
    '/api/evidence/report.csv',
    evidenceRoute((res, log, month) => {
      res.attachment(`pii-shield-evidence-${month}.csv`).send(toCsv(log.readMonth(month)));
    })
  );

  app.get(
    '/evidence/report',
    evidenceRoute((res, log, month) => {
      res.set('Content-Security-Policy', REPORT_POLICY).type('html').send(
        renderReport({
          orgName,
          month,
          failures: log.failures(),
          retentionDays: log.retentionDays,
          summary: summarize(log.readMonth(month)),
        })
      );
    })
  );

  app.get(
    '/v1/models',
    withUpstreamLimits(async (req, res, signal, startTimer) => {
      startTimer();
      const url = upstreamEndpoint.replace(/chat\/completions$/, 'models');
      const upstreamRes = await callUpstream(req, url, signal);
      const list = await upstreamRes.json().catch(() => null);
      if (!isPlainObject(list) || !Array.isArray(list.data)) {
        throw new MaskError('Upstream returned an unexpected response structure.', 502);
      }
      const data = list.data
        .filter((model) => isPlainObject(model) && typeof model.id === 'string')
        .map(({ id, created, owned_by }) => ({ id, object: 'model', created, owned_by }));
      res.status(200).json({ object: 'list', data });
    })
  );

  app.post(
    '/v1/chat/completions',
    trackEvidence,
    requireJsonContentType,
    jsonParser,
    withUpstreamLimits(async (req, res, signal, startTimer) => {
      const knownValues = await findKnownValues(collectTexts(req.body), disabledTypes, signal);
      const {
        maskedBody,
        restoreResponse,
        restoreText,
        createStreamRestorer,
        droppedFields,
        countsByType,
      } = maskRequestPayload(req.body, { explainPlaceholders, disabledTypes, knownValues });
      if (droppedFields.length > 0) {
        res.set('X-PII-Shield-Dropped-Fields', droppedFields.join(', '));
      }

      // Covers the whole reply, because a model can also stall half way through the body
      startTimer();
      res.locals.evidence = {
        model: maskedBody.model,
        stream: maskedBody.stream === true,
        countsByType,
        wasForwarded: true,
      };
      const upstreamRes = await callUpstream(req, upstreamEndpoint, signal, maskedBody);

      if (!maskedBody.stream) {
        const upstreamJson = await upstreamRes.json().catch(() => {
          throw new MaskError('Upstream returned invalid JSON.', 502);
        });
        const reply = sanitizeAndRestoreResponse(upstreamJson, restoreResponse, restoreText);
        res.locals.recordEvidence(200);
        res.status(200).json(reply);
        return;
      }

      if (!upstreamRes.body || !/event-stream/.test(upstreamRes.headers.get('content-type') ?? '')) {
        throw new MaskError('Upstream did not return a stream.', 502);
      }
      // The line is written when the stream ends, but by then no header can report a failure
      if (evidence && !evidence.canWrite()) res.set('X-PII-Shield-Evidence', 'failed');
      res.status(200).set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      const { restore, hasFinished } = createChunkRestorer(createStreamRestorer, sanitizeUsage);
      for await (const chunk of readEventStream(upstreamRes.body)) {
        // A long answer is fine while it keeps coming; only silence counts as a timeout
        startTimer();
        if (!res.write(`data: ${JSON.stringify(restore(chunk))}\n\n`)) {
          await once(res, 'drain', { signal });
        }
      }
      if (!hasFinished()) throw new Error('No finish reason');
      res.locals.recordEvidence(200);
      res.end('data: [DONE]\n\n');
    })
  );

  // Every proxied request that ends in an error before any answer was sent
  app.use(
    '/v1/chat/completions',
    (
      /** @type {any} */ err,
      /** @type {ExpressRequest} */ _req,
      /** @type {ExpressResponse} */ res,
      /** @type {ExpressNext} */ next
    ) => {
      res.locals.recordEvidence?.(statusOf(err), err);
      next(err);
    }
  );

  app.use((req, res, next) => {
    const uriIssue = inspectRequestUrlSafety(req.originalUrl);
    if (uriIssue) {
      res.status(uriIssue.status).json({
        error: {
          message: uriIssue.message,
          type: 'invalid_request_error',
        },
      });
      return;
    }
    next();
  });

  const staticDir = options.staticDir ?? DEFAULT_STATIC_DIR;
  const indexHtmlPath = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    const resolvedStaticDir = fs.realpathSync(staticDir);
    const resolvedIndexHtml = fs.realpathSync(indexHtmlPath);

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const relativeUrlPath = req.path.replace(/^\/+/, '');
      if (relativeUrlPath) {
        const candidatePath = path.resolve(resolvedStaticDir, relativeUrlPath);
        const insideLogicalRoot =
          candidatePath === resolvedStaticDir ||
          candidatePath.startsWith(`${resolvedStaticDir}${path.sep}`);
        if (!insideLogicalRoot) {
          res.status(403).json({
            error: {
              message: 'Forbidden path.',
              type: 'invalid_request_error',
            },
          });
          return;
        }

        let hasEntry = false;
        try {
          fs.lstatSync(candidatePath);
          hasEntry = true;
        } catch {
          // Non-existent static path proceeds cleanly to SPA fallback check
        }

        if (hasEntry) {
          let realTarget;
          try {
            realTarget = fs.realpathSync(candidatePath);
          } catch {
            res.status(403).json({
              error: {
                message: 'Forbidden path.',
                type: 'invalid_request_error',
              },
            });
            return;
          }
          const insideRealRoot =
            realTarget === resolvedStaticDir ||
            realTarget.startsWith(`${resolvedStaticDir}${path.sep}`);
          if (!insideRealRoot) {
            res.status(403).json({
              error: {
                message: 'Forbidden path.',
                type: 'invalid_request_error',
              },
            });
            return;
          }
        }
      }
      next();
    });

    app.use(express.static(resolvedStaticDir, { dotfiles: 'deny' }));
    app.use((req, res, next) => {
      if (
        req.method !== 'GET' ||
        req.path === '/health' ||
        req.path === '/api' ||
        req.path.startsWith('/api/') ||
        req.path === '/v1' ||
        req.path.startsWith('/v1/')
      ) {
        next();
        return;
      }
      if (!resolvedIndexHtml.startsWith(`${resolvedStaticDir}${path.sep}`)) {
        res.status(403).json({
          error: {
            message: 'Forbidden path.',
            type: 'invalid_request_error',
          },
        });
        return;
      }
      res.sendFile(resolvedIndexHtml);
    });
  }

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        message: 'Route not found.',
        type: 'invalid_request_error',
      },
    });
  });

  // Central JSON error handler: never returns or logs raw bodies, auth headers, or upstream text.
  app.use(
    (
      /** @type {any} */ err,
      /** @type {ExpressRequest} */ _req,
      /** @type {ExpressResponse} */ res,
      /** @type {ExpressNext} */ _next
    ) => {
      if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        res.status(413).json({
          error: {
            message: 'Request body exceeds the maximum allowed size.',
            type: 'invalid_request_error',
          },
        });
        return;
      }

      if (
        err &&
        (err.type === 'entity.parse.failed' ||
          (err instanceof SyntaxError && 'status' in err && err.status === 400))
      ) {
        res.status(400).json({
          error: {
            message: 'Invalid JSON request body.',
            type: 'invalid_request_error',
          },
        });
        return;
      }

      if (err instanceof MaskError) {
        const { code, retryAfter } = err instanceof UpstreamError ? err : {};
        if (retryAfter) res.set('Retry-After', retryAfter);
        res.status(err.statusCode).json({
          error: {
            message: err.message,
            type: err.statusCode >= 500 ? 'proxy_error' : 'invalid_request_error',
            ...(code ? { code } : {}),
          },
        });
        return;
      }

      res.status(500).json({
        error: {
          message: 'Internal proxy error.',
          type: 'proxy_error',
        },
      });
    }
  );

  return app;
}

/**
 * Starts the HTTP server bound strictly to 127.0.0.1 (never overridable by env vars).
 * @param {ServerAppOptions & { port?: number }} [options]
 * @returns {import('node:http').Server}
 */
export function startServer(options = {}) {
  const host = DEFAULT_HOST;
  const port = options.port ?? Number(process.env.PORT || DEFAULT_PORT);
  const app = createApp(options);
  return app.listen(port, host, () => {
    console.log(`PII Shield listening on http://${host}:${port}`);
  });
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  startServer();
}
