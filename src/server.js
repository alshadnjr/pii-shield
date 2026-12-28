import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { MaskError, maskRequestPayload } from './mask.js';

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
 */

export const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const DEFAULT_UPSTREAM_URL = 'https://api.openai.com';
const DEFAULT_MAX_BODY_SIZE = '1mb';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 30000;
const DEFAULT_PREVIEW_MODEL = 'gpt-4o-mini';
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
 * @param {ExpressResponse} res
 * @param {ExpressNext} next
 */
function requireJsonContentType(req, res, next) {
  if (!req.is('application/json')) {
    res.status(400).json({
      error: {
        message: 'Content-Type must be application/json.',
        type: 'invalid_request_error',
      },
    });
    return;
  }
  next();
}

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
  const allowedHosts =
    options.allowedHosts ??
    (process.env.ALLOWED_HOSTS || '')
      .split(',')
      .map((host) => host.trim())
      .filter(Boolean);
  const explainPlaceholders =
    options.explainPlaceholders ?? process.env.EXPLAIN_PLACEHOLDERS !== 'false';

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
  app.post('/api/preview', requireJsonContentType, jsonParser, (req, res, next) => {
    try {
      if (
        !isPlainObject(req.body) ||
        typeof req.body.prompt !== 'string' ||
        !req.body.prompt.trim()
      ) {
        throw new MaskError('Invalid "prompt" field; expected non-empty string.', 400);
      }

      const original = req.body.prompt;
      const { maskedBody, restoreResponse, countsByType, totalMasked, placeholders } =
        maskRequestPayload(
          {
            model: DEFAULT_PREVIEW_MODEL,
            messages: [{ role: 'user', content: original }],
          },
          { explainPlaceholders }
        );

      // The user turn is last: a system note about placeholders may stand before it
      const maskedPrompt = maskedBody.messages.at(-1).content;

      const simulatedMaskedReply =
        placeholders.length > 0
          ? `Processed request locally with placeholders: ${placeholders.join(', ')}.`
          : 'Nothing was masked. PII Shield can miss private data, so check the text yourself.';

      const restoredSim = restoreResponse({
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: simulatedMaskedReply,
            },
            finish_reason: 'stop',
          },
        ],
      });

      const restoredReplyText =
        typeof restoredSim.choices?.[0]?.message?.content === 'string'
          ? restoredSim.choices[0].message.content
          : simulatedMaskedReply;

      res.status(200).json({
        original,
        maskedPrompt,
        upstreamPayload: maskedBody,
        simulatedReply: {
          masked: simulatedMaskedReply,
          restored: restoredReplyText,
        },
        countsByType,
        totalMasked,
        placeholders,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/v1/chat/completions', requireJsonContentType, jsonParser, async (req, res, next) => {
    const controller = new AbortController();
    let timedOut = false;
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    // Stop the model call when the caller leaves, so it does not keep running and costing money
    res.once('close', () => {
      if (!res.writableFinished) controller.abort();
    });

    try {
      const { maskedBody, restoreResponse, restoreText, droppedFields } = maskRequestPayload(
        req.body,
        { explainPlaceholders }
      );
      if (droppedFields.length > 0) {
        res.set('X-PII-Shield-Dropped-Fields', droppedFields.join(', '));
      }

      // Build upstream headers strictly from scratch so caller headers never leak.
      /** @type {Record<string, string>} */
      const upstreamHeaders = {
        'Content-Type': 'application/json',
      };
      const authHeader = req.get('authorization');
      if (typeof authHeader === 'string' && authHeader.trim()) {
        upstreamHeaders.Authorization = authHeader;
      }

      // The limit covers the whole reply, because a model can also stall half way through the body
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, upstreamTimeoutMs);

      let upstreamRes;
      try {
        upstreamRes = await fetchImpl(upstreamEndpoint, {
          method: 'POST',
          headers: upstreamHeaders,
          body: JSON.stringify(maskedBody),
          redirect: 'manual',
          signal: controller.signal,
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

      if (!upstreamRes.ok) {
        throw await toUpstreamError(upstreamRes);
      }

      let upstreamJson;
      try {
        upstreamJson = await upstreamRes.json();
      } catch {
        throw new MaskError('Upstream returned invalid JSON.', 502);
      }

      const safeResponse = sanitizeAndRestoreResponse(upstreamJson, restoreResponse, restoreText);
      res.status(200).json(safeResponse);
    } catch (err) {
      if (res.destroyed) return;
      next(timedOut ? new MaskError('Upstream request timed out.', 504) : err);
    } finally {
      clearTimeout(timer);
    }
  });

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
