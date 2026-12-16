import 'dotenv/config';
import { pathToFileURL } from 'node:url';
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
 */

export const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const DEFAULT_UPSTREAM_URL = 'https://api.openai.com';
const DEFAULT_MAX_BODY_SIZE = '1mb';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 30000;
const DEFAULT_PREVIEW_MODEL = 'gpt-4o-mini';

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
  const maxBodySize = options.maxBodySize || process.env.MAX_BODY_SIZE || DEFAULT_MAX_BODY_SIZE;
  const upstreamTimeoutMs =
    options.upstreamTimeoutMs ??
    (Number(process.env.UPSTREAM_TIMEOUT_MS) || DEFAULT_UPSTREAM_TIMEOUT_MS);
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  const app = express();
  app.disable('x-powered-by');
  const jsonParser = express.json({ limit: maxBodySize });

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
        maskRequestPayload({
          model: DEFAULT_PREVIEW_MODEL,
          messages: [{ role: 'user', content: original }],
        });

      const maskedPrompt =
        typeof maskedBody.messages[0]?.content === 'string' ? maskedBody.messages[0].content : '';

      const simulatedMaskedReply =
        placeholders.length > 0
          ? `Processed request locally with placeholders: ${placeholders.join(', ')}.`
          : 'No supported personal identifiers were detected in the prompt.';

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
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/v1/chat/completions', requireJsonContentType, jsonParser, async (req, res, next) => {
    try {
      const { maskedBody, restoreResponse, restoreText } = maskRequestPayload(req.body);

      // Build upstream headers strictly from scratch so caller headers never leak.
      /** @type {Record<string, string>} */
      const upstreamHeaders = {
        'Content-Type': 'application/json',
      };
      const authHeader = req.get('authorization');
      if (typeof authHeader === 'string' && authHeader.trim()) {
        upstreamHeaders.Authorization = authHeader;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), upstreamTimeoutMs);

      let upstreamRes;
      try {
        upstreamRes = await fetchImpl(upstreamEndpoint, {
          method: 'POST',
          headers: upstreamHeaders,
          body: JSON.stringify(maskedBody),
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw new MaskError('Upstream request timed out.', 504);
        }
        throw new MaskError('Upstream request failed.', 502);
      } finally {
        clearTimeout(timer);
      }

      if (
        upstreamRes.type === 'opaqueredirect' ||
        (upstreamRes.status >= 300 && upstreamRes.status < 400)
      ) {
        throw new MaskError('Upstream redirects are not permitted.', 502);
      }

      if (!upstreamRes.ok) {
        const safeStatus =
          upstreamRes.status === 401 || upstreamRes.status === 403 || upstreamRes.status === 429
            ? upstreamRes.status
            : 502;
        throw new MaskError('Upstream model request failed.', safeStatus);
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
      next(err);
    }
  });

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
        res.status(err.statusCode).json({
          error: {
            message: err.message,
            type: err.statusCode >= 500 ? 'proxy_error' : 'invalid_request_error',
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
 * Starts the HTTP server bound to 127.0.0.1 by default.
 * @param {ServerAppOptions & { host?: string, port?: number }} [options]
 * @returns {import('node:http').Server}
 */
export function startServer(options = {}) {
  const host = options.host || process.env.HOST || DEFAULT_HOST;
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
