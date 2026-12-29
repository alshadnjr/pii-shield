# Security and privacy model

[Back to the README](../README.md)

Each promise below is held in place by code and checked by a test.

| Property | How It Is Enforced | Test Proving It |
| --- | --- | --- |
| **Loopback-only binding** | `startServer` hardcodes `DEFAULT_HOST = '127.0.0.1'` and ignores `HOST` env vars | `hardcodes host to 127.0.0.1 with no HOST env override to 0.0.0.0` ([`test/server.test.js`](../test/server.test.js#L466-L483)) |
| **No CORS headers** | No `Access-Control-*` headers emitted on API, preflight `OPTIONS`, or static responses | `POST /api/preview...` & `serves static / and non-/api GET SPA fallback same-origin with no CORS headers` ([`test/server.test.js`](../test/server.test.js#L535-L724)) |
| **No body or secret logging** | Central error handler returns generic messages; request/upstream bodies & `Authorization` excluded from `console` and responses | `masks all PII...`, `rejects bad JSON...`, `never follows upstream redirects...`, `POST /api/preview...` ([`test/server.test.js`](../test/server.test.js#L166-L668)) |
| **Streaming body size limit** | `createStreamingJsonParser` enforces `MAX_BODY_SIZE` on `content-length` and per chunk, destroying the socket on overflow without buffering | `aborts chunked streaming requests once MAX_BODY_SIZE is exceeded without buffering full body` ([`test/server.test.js`](../test/server.test.js#L485-L533)) |
| **Hardened static server** | `inspectRequestUrlSafety` blocks `>2048`-char URIs (`414`), `%00`/bad encodings (`400`), traversal & dot-segments (`403`); `express.static(..., { dotfiles: 'deny' })` + `fs.realpathSync` containment blocks escaping symlinks (`403`) | Individual focused static-server tests covering SPA fallback, `404` isolation, traversal, dotfiles, `%00`/length, and escaping symlinks ([`test/server.test.js`](../test/server.test.js#L708-L797)) |
| **Local callers only** | A foreign `Host` header, or a foreign `Origin` on a request that sends data, gets `403`; this blocks DNS rebinding | `accepts only local callers unless a host is allowed` ([`test/proxy.test.js`](../test/proxy.test.js)) |
| **No upstream calls from `/api/preview`** | Handler runs `maskRequestPayload` + local synthetic restorer directly in memory without invoking `fetchImpl` | `POST /api/preview masks offline with zero upstream calls, no CORS, no API key, and no logs` ([`test/server.test.js`](../test/server.test.js#L535-L668)) |
