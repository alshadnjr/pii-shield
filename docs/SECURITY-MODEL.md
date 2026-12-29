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
| **Evidence log holds counts only** | `createEvidenceLog` builds each line from a fixed list of fields and known type names. The caller's model name is kept only if the detectors find nothing in it. The log is off by default, its folder is `0700` and its files are `0600` | `keeps no value, no part of a value and no placeholder of a request that is ...` and `creates nothing while it is off` ([`test/evidence.test.js`](../test/evidence.test.js)) |
| **Desk label is filtered** | `X-PII-Shield-Desk` must be 1 to 32 characters of `[a-z0-9-]` in which the detectors find nothing; anything else is dropped, and the header is never sent upstream. A person's name cannot be recognised here | `keeps a plain desk label, drops any other, and never sends it on` ([`test/evidence.test.js`](../test/evidence.test.js)) |
| **Evidence stays local** | The three evidence endpoints use the same `Host` check, send no CORS headers, and answer `404` while the log is off | `answers only local callers and lets no other site read the answer` ([`test/evidence.test.js`](../test/evidence.test.js)) |

## Browser extension

| Property | How It Is Enforced | Test Proving It |
| --- | --- | --- |
| **Hidden before sending** | Enter, clicks and form sends are held on the window before the page hears them, and checked again after the replacement; if a value is still there, nothing is sent | `hides before sending...` and `nothing is sent when the text box cannot be changed` ([`e2e/extension.spec.js`](../e2e/extension.spec.js)) |
| **Real values stay out of the page** | Restored replies are drawn in closed shadow roots; the page's own text keeps the placeholders | `...shows real values on screen only` ([`e2e/extension.spec.js`](../e2e/extension.spec.js)) |
| **Counts and types only** | `addToRecord` keeps known type names with whole numbers and drops everything else | `stores counts and types only, even when it is handed more` ([`test/extension.test.js`](../test/extension.test.js)) and `stores counts and types only, and the popup shows them` ([`e2e/extension.spec.js`](../e2e/extension.spec.js)) |
| **No network calls** | No network code in the content script; the popup's policy has `connect-src 'none'` | `the content script holds no code that could use the network`; every browser test also fails on an unexpected request ([`e2e/extension.spec.js`](../e2e/extension.spec.js)) |
| **Few permissions** | `storage` and two sites | `asks for storage and the two sites, and nothing else` ([`test/extension.test.js`](../test/extension.test.js)) |
