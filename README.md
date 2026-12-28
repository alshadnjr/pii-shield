<div align="center">

# PII Shield

Local OpenAI-compatible privacy proxy that masks personal identifiers in prompts before forwarding and restores them in responses.

[![CI](https://github.com/alshadnjr/pii-shield/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/alshadnjr/pii-shield/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-20.19%2B%20%7C%2022.13%2B%20%7C%2024%2B-444444.svg)](package.json)

**[Live Demo](https://alshadnjr.github.io/pii-shield/)** · [Quick Start](#quick-start) · [Playground](#playground) · [API](#api-reference) · [Security](#security-and-privacy-model) · [Limitations](#limitations)

<br />

![PII Shield local playground showing original text, masked payload, counts by type, and simulated reply](docs/playground-preview.png)

</div>

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [How It Works](#how-it-works)
- [Supported Entity Types](#supported-entity-types)
- [Quick Start](#quick-start)
- [Playground](#playground)
- [API Reference](#api-reference)
- [Security and Privacy Model](#security-and-privacy-model)
- [Limitations](#limitations)
- [Comparison With Existing PII Masking Tools](#comparison-with-existing-pii-masking-tools)
- [Development](#development)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Security Reporting](#security-reporting)
- [License](#license)
- [Acknowledgments](#acknowledgments)

## Overview

When an application sends user prompts directly to third-party LLM APIs, personal identifiers embedded in message text leave your machine and can remain in upstream provider logs or telemetry. PII Shield runs on loopback (`127.0.0.1`) in front of your configured model endpoint, replacing supported identifiers with deterministic per-request placeholders before any network call is sent upstream. When the model responds, PII Shield restores original values in a single pass from that request's in-memory `Map`, then discards the map.

## Features

- **OpenAI-compatible proxy (`POST /v1/chat/completions`):** Local base URL for chat completion requests, streaming or not, with request masking and response restoration (`src/server.js`, `src/stream.js`, `src/mask.js`). `GET /v1/models` lists the upstream models.
- **Optional names and addresses:** A small model on your own computer can find person names and addresses before anything is sent (`src/names.js`).
- **Pattern and checksum detectors:** Detects emails, India/international phones, Aadhaar numbers (Verhoeff), Indian PANs, credit cards (Luhn), UPI ids, and labelled identifiers such as passport or bank account numbers (`src/detectors/`).
- **Copy-paste safe:** Special spaces and dashes, invisible characters, digits of other scripts, and JSON/URL/HTML escapes are read as plain characters before detection (`src/detectors/normalize.js`).
- **Collision-safe placeholders:** Existing bracketed tokens matching `\[[A-Za-z0-9_-]+\]` in caller text are reserved before generating `[TYPE_N]` placeholders so values never collide on restore (`src/mask.js`).
- **Tolerant restore:** Small spelling changes by the model (`EMAIL_1`, `[email_1]`, `[EMAIL 1]`, `\[EMAIL\_1\]`) are still restored, and a short system note tells the model what placeholders are.
- **Strict request and response allowlists:** Forwards only validated allowlisted fields, drops unlisted fields (such as `user` and `metadata`) and names them in the `X-PII-Shield-Dropped-Fields` response header, and filters upstream responses before restoring (`src/mask.js`, `src/server.js`).
- **Fail-closed schema checks:** Rejects non-JSON `Content-Type`, malformed JSON, tool calls, non-text content parts, and oversized payloads via incremental streaming abort (`MAX_BODY_SIZE`).
- **Self-hosted local playground (`web/`):** React + Vite interface backed by offline `POST /api/preview` with bundled `@fontsource` fonts and `@phosphor-icons/react` icons, Light/Dark themes, and zero external requests or `localStorage`.

## How It Works

```mermaid
sequenceDiagram
    participant C as Client App
    participant P as PII Shield (127.0.0.1:3000)
    participant U as Upstream LLM API

    C->>P: POST /v1/chat/completions (raw text)
    Note over P: Validate Content-Type, byte limit, JSON & allowlist
    Note over P: Mask detected PII into fresh per-request Map
    P->>U: POST ${UPSTREAM_URL}/v1/chat/completions (placeholders only)
    U-->>P: 200 OK (reply with [EMAIL_1], [PAN_1], ...)
    Note over P: Filter allowlisted response fields & restore in one pass
    P-->>C: 200 OK (restored reply, Map discarded)
```

Each request receives an isolated `Map` created inside `maskRequestPayload` with no global state or disk persistence. Unknown placeholders emitted by the upstream model remain untouched. Run `npm run demo` with no API key to execute this full round trip against an ephemeral local mock upstream using synthetic data.

## Supported Entity Types

Overlapping matches become one match that covers all of them (`src/detectors/index.js`). Its type is `EMAIL` first, then the longest match, then a fixed order.

| Type | Placeholder Format | Detection Method | Notes |
| --- | --- | --- | --- |
| `EMAIL` | `[EMAIL_1]` | Regex (`src/detectors/email.js`) | Matches email addresses including numeric local parts (e.g. `9876543210@example.com` masks as a single `EMAIL`). |
| `PHONE` | `[PHONE_1]` | Digit groups + length rules (`src/detectors/phone.js`) | Indian mobiles (`+91`, `0091`, leading `0`, 10 digits starting `6–9`) and landlines, international `+` numbers (7–15 digits), and North American numbers. Skips dates, decimals, and numbers labelled as order, invoice, or tracking numbers. |
| `AADHAAR` | `[AADHAAR_1]` | Digit groups + **Verhoeff checksum** (`src/detectors/aadhaar.js`) | 12-digit numbers starting with `2–9` that pass the checksum. |
| `PAN` | `[PAN_1]` | Regex (`src/detectors/pan.js`) | 5 letters, 4 digits, 1 letter, in any letter case, also in pieces (`PAN ABCDE 1234 F`). |
| `CREDIT_CARD` | `[CREDIT_CARD_1]` | Digit groups + **Luhn checksum** (`src/detectors/creditCard.js`) | 13–19 digit numbers that pass the checksum, also with an expiry date or CVV next to them. |
| `UPI_ID` | `[UPI_ID_1]` | Known bank handles (`src/detectors/upi.js`) | `name@okaxis`, `9876543210@ybl`; an unknown handle counts after a word such as "UPI". |
| `GSTIN`, `IFSC`, `SSN`, `DRIVING_LICENCE`, `IP_ADDRESS` | `[GSTIN_1]`, ... | Fixed format (`src/detectors/labelled.js`) | The format alone is enough. Loopback addresses are skipped. |
| `BANK_ACCOUNT`, `PASSPORT`, `VOTER_ID`, `DATE_OF_BIRTH` | `[PASSPORT_1]`, ... | Label + format (`src/detectors/labelled.js`) | **Found only after a label**, for example `passport A1234567` or `DOB: 12/05/1990`. |
| `SECRET` | `[SECRET_1]` | Key prefixes and labels (`src/detectors/labelled.js`) | API keys (`sk-`, `ghp_`, `AKIA`, ...), private keys, and values after `password:`, `api_key=`, `cvv`, and similar. |
| `PERSON_NAME`, `ADDRESS` | `[PERSON_NAME_1]`, ... | Local AI model (`src/names.js`) | **Off by default.** See [Names and Addresses](#names-and-addresses). |

One value gets one placeholder, however it is written: `+91 98765 43210` and `9876543210` both become `[PHONE_1]`. The restored reply uses the first spelling from the request.

### Switch Types Off

Set `DISABLED_TYPES` to the types you do not want masked, for example `DISABLED_TYPES=PHONE,IP_ADDRESS`, and restart. A wrong type name stops the start with an error. The playground has the same switches for trying it out.

### Names and Addresses

Patterns cannot find names, so this feature asks a model that runs on your own computer with [Ollama](https://ollama.com). It is free and needs no key:

```bash
NAME_MODEL=gemma4:e2b-it-q4_K_M npm start
```

- The local model reads the **unmasked** text. PII Shield refuses a `NAME_MODEL_URL` on another computer and Ollama `-cloud` models.
- If the local model fails, the request gets `503` and nothing is sent.
- It adds time to every request: about 1 second per 1,000 characters on the computer used for testing, plus a few seconds for the first request.
- **A model can overlook a name**, and text written to trick it can make it do so. Do not treat this as a guarantee.

## Quick Start

### Prerequisites

Node.js `^20.19.0 || ^22.13.0 || >=24.0.0` (matching `package.json` `engines.node`; GitHub Actions CI runs Node `22.24.0`).

### Install & Configure

```bash
git clone https://github.com/alshadnjr/pii-shield.git
cd pii-shield
npm install
cp .env.example .env
```

Environment variables in [`.env.example`](.env.example) (callers pass their own `Authorization` header per request; `.env` is gitignored):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Listening port (host is hardcoded to `127.0.0.1`) |
| `UPSTREAM_URL` | `https://api.openai.com` | Base `http:` or `https:` URL for the OpenAI-compatible upstream |
| `MAX_BODY_SIZE` | `1mb` | Maximum JSON body size (positive bytes or `b`/`kb`/`mb`) |
| `UPSTREAM_TIMEOUT_MS` | `30000` | Time limit for the upstream reply, in milliseconds; for a stream, the longest allowed silence |
| `ALLOWED_HOSTS` | empty | Extra host names that may call the proxy, separated by commas (for example `host.docker.internal`) |
| `DISABLED_TYPES` | empty | Data types that are not masked, separated by commas |
| `NAME_MODEL` | empty | Local Ollama model that finds names and addresses; empty means off |
| `NAME_MODEL_URL` | `http://127.0.0.1:11434` | Address of Ollama; must be on this computer |
| `NAME_MODEL_TIMEOUT_MS` | `60000` | Time limit for the local name model, in milliseconds |
| `EXPLAIN_PLACEHOLDERS` | `true` | Set to `false` to stop adding the system note about placeholders |

### Run & Verify (Fake Data Only)

Run the standalone offline demo against a local mock upstream (no `.env` edit or API key required):

```bash
npm run demo
```

Or run the proxy server and test from a second terminal:

```bash
# Terminal 1: start proxy on http://127.0.0.1:3000
npm start
```

```bash
# Terminal 2: health check + sample chat completion request
curl -s http://127.0.0.1:3000/health

curl -s http://127.0.0.1:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer fake-api-key" \
  -d '{
    "model": "gpt-4o-mini",
    "messages": [
      {
        "role": "user",
        "content": "Follow up with alice.fake@example.com on +91 98765 43210 regarding PAN ABCDE1234F."
      }
    ]
  }'
```

To test with a real model for free, run [Ollama](https://ollama.com) and start the proxy with `UPSTREAM_URL=http://127.0.0.1:11434 npm start`.

When configured with a valid upstream provider URL and key, upstream receives a short system note about placeholders and `Follow up with [EMAIL_1] on [PHONE_1] regarding PAN [PAN_1].`, and PII Shield restores those values in `choices[].message.content`.

## Playground

The local React + Vite playground serves exclusively on `127.0.0.1` using bundled fonts and icons with zero external requests, zero `localStorage`, and zero analytics.

**Same-origin build mode (recommended):**

```bash
npm run build
npm start
# Open http://127.0.0.1:3000
```

**Browser-only demo:** `npm run build:demo` writes `web/dist-demo/`, a static page that runs the same masking code inside the browser and sends nothing. The [live demo](https://alshadnjr.github.io/pii-shield/) is this page; the manual `Publish demo` workflow updates it.

**Vite hot-reload dev mode (two terminals):**

```bash
# Terminal 1: backend on 127.0.0.1:3000
npm start

# Terminal 2: Vite dev server on 127.0.0.1:5173 (proxies /api only to 127.0.0.1:3000)
npm --workspace=web run dev
```

The workbench provides **Load sample data** (fake identifiers only), a counts strip (`TOTAL`, `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, `CREDIT_CARD`, plus any other type found), a reminder that some data may be missed, Light/Dark toggle, a **Privacy notice** modal, and three inspection panes:

- **Original:** Unmodified caller prompt text before masking.
- **What the model receives:** Masked text with highlighted placeholders plus an expandable allowlisted JSON payload preview.
- **Simulated reply:** Split view comparing **Masked upstream reply** (emitted placeholders) against **Restored reply to caller** (swapped back from that request's `Map`).

## API Reference

### `GET /health`

Health endpoint returning `200 OK`:

```json
{
  "status": "ok",
  "service": "pii-shield"
}
```

### `POST /api/preview`

Offline inspection endpoint for the playground. Makes zero upstream calls, requires no API key, sets no CORS headers, and logs nothing.

**Request:**

```json
{
  "prompt": "Contact alice.fake@example.com about PAN ABCDE1234F."
}
```

An optional `disabledTypes` list, such as `["PHONE"]`, switches types off for this preview. `GET /api/settings` returns the known types and the server's current settings.

**Response (`200 OK`):**

```json
{
  "original": "Contact alice.fake@example.com about PAN ABCDE1234F.",
  "maskedPrompt": "Contact [EMAIL_1] about PAN [PAN_1].",
  "upstreamPayload": {
    "model": "gpt-4o-mini",
    "messages": [
      {
        "role": "system",
        "content": "Private values in this conversation were replaced by placeholders such as [EMAIL_1], [PAN_1]. ..."
      },
      {
        "role": "user",
        "content": "Contact [EMAIL_1] about PAN [PAN_1]."
      }
    ]
  },
  "simulatedReply": {
    "masked": "Processed request locally with placeholders: [EMAIL_1], [PAN_1].",
    "restored": "Processed request locally with placeholders: alice.fake@example.com, ABCDE1234F."
  },
  "countsByType": {
    "EMAIL": 1,
    "PHONE": 0,
    "AADHAAR": 0,
    "PAN": 1,
    "CREDIT_CARD": 0
  },
  "totalMasked": 2,
  "placeholders": ["[EMAIL_1]", "[PAN_1]"]
}
```

### `POST /v1/chat/completions`

Forwards allowlisted OpenAI Chat Completions requests to `UPSTREAM_URL` with masked identifiers, then filters and restores the response. With `"stream": true` the reply is an event stream; text that may be the start of a placeholder waits for the next chunk, and a stream that breaks ends with an `error` event instead of `[DONE]`.

**Request:**

```json
{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "user",
      "content": "Contact alice.fake@example.com about PAN ABCDE1234F."
    }
  ]
}
```

**Response (`200 OK`):**

```json
{
  "id": "chatcmpl-demo",
  "object": "chat.completion",
  "created": 1734360000,
  "model": "gpt-4o-mini",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "Confirmed for alice.fake@example.com regarding PAN ABCDE1234F."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 18,
    "completion_tokens": 12,
    "total_tokens": 30
  }
}
```

<details>
<summary>Allowlisted request/response fields and JSON error format</summary>

- **Allowed request fields (`src/mask.js`):** `model` (non-empty string), `messages` (`system`, `developer`, `user`, `assistant`; optional string `name`; string or `{ type: "text", text }` parts; `null` for `assistant`), optional `stop` (string or `string[]`), `temperature` (`0..2`), `top_p` (`0..1`), `n` (`>= 1` integer), `max_tokens` (`>= 1` integer), `max_completion_tokens` (`>= 1` integer), `presence_penalty` (`-2..2`), `frequency_penalty` (`-2..2`), `seed` (integer), `reasoning_effort`, `response_format` (`text`, `json_object`, or `json_schema` with its text masked), `stream`, and `stream_options.include_usage`. Other fields (`user`, `metadata`, `logprobs`, etc.) are dropped and named in the `X-PII-Shield-Dropped-Fields` response header.
- **Allowed response fields (`src/server.js`):** `id`, `object`, `created`, `model`, `choices` (`index`, `message.role`, restored `message.content`, restored `message.refusal` if present, `finish_reason`), and numeric `usage` counters.
- **Error envelope:** `{"error":{"message":"...","type":"invalid_request_error"|"proxy_error","code":"..."}}` (`code` only for a known upstream code such as `model_not_found`) without echoing input text, stack traces, or upstream error bodies.

</details>

### Implemented HTTP Status Codes

| Status | Meaning |
| --- | --- |
| `200` | Succeeded (`/health`, `/api/preview`, `/v1/chat/completions`, static/SPA GET) |
| `400` | Wrong `Content-Type`, bad JSON, validation error, tools, non-text part, null byte (`%00`), malformed URI encoding |
| `403` | Static path traversal (`..`, `%2e`, `%252e%252e`), dotfiles/dot-directories (`/.env`, `/.git/config`), escaping symlink, a foreign `Host` or `Origin`, or upstream `403` |
| `401` / `422` / `429` | Upstream status relayed with our own text, never the raw upstream body (`429` keeps `Retry-After`). Upstream `400`, `403`, `404`, and `413` are relayed the same way |
| `404` | Unknown API or non-GET static route, or a model the upstream does not have |
| `413` | Request body exceeds `MAX_BODY_SIZE` (aborted incrementally while streaming) |
| `414` | Request URI exceeds `2048` characters |
| `500` | Unexpected internal proxy error |
| `502` | Upstream `3xx` redirect, network failure, invalid upstream JSON, invalid response shape, or other non-OK upstream status |
| `503` | The local name model failed, so nothing was sent |
| `504` | Upstream request exceeded `UPSTREAM_TIMEOUT_MS` |

## Security and Privacy Model

| Property | How It Is Enforced | Test Proving It |
| --- | --- | --- |
| **Loopback-only binding** | `startServer` hardcodes `DEFAULT_HOST = '127.0.0.1'` and ignores `HOST` env vars | `hardcodes host to 127.0.0.1 with no HOST env override to 0.0.0.0` ([`test/server.test.js`](test/server.test.js#L466-L483)) |
| **No CORS headers** | No `Access-Control-*` headers emitted on API, preflight `OPTIONS`, or static responses | `POST /api/preview...` & `serves static / and non-/api GET SPA fallback same-origin with no CORS headers` ([`test/server.test.js`](test/server.test.js#L535-L724)) |
| **No body or secret logging** | Central error handler returns generic messages; request/upstream bodies & `Authorization` excluded from `console` and responses | `masks all PII...`, `rejects bad JSON...`, `never follows upstream redirects...`, `POST /api/preview...` ([`test/server.test.js`](test/server.test.js#L166-L668)) |
| **Streaming body size limit** | `createStreamingJsonParser` enforces `MAX_BODY_SIZE` on `content-length` and per chunk, destroying the socket on overflow without buffering | `aborts chunked streaming requests once MAX_BODY_SIZE is exceeded without buffering full body` ([`test/server.test.js`](test/server.test.js#L485-L533)) |
| **Hardened static server** | `inspectRequestUrlSafety` blocks `>2048`-char URIs (`414`), `%00`/bad encodings (`400`), traversal & dot-segments (`403`); `express.static(..., { dotfiles: 'deny' })` + `fs.realpathSync` containment blocks escaping symlinks (`403`) | Individual focused static-server tests covering SPA fallback, `404` isolation, traversal, dotfiles, `%00`/length, and escaping symlinks ([`test/server.test.js`](test/server.test.js#L708-L797)) |
| **Local callers only** | A foreign `Host` header, or a foreign `Origin` on a request that sends data, gets `403`; this blocks DNS rebinding | `accepts only local callers unless a host is allowed` ([`test/proxy.test.js`](test/proxy.test.js)) |
| **No upstream calls from `/api/preview`** | Handler runs `maskRequestPayload` + local synthetic restorer directly in memory without invoking `fetchImpl` | `POST /api/preview masks offline with zero upstream calls, no CORS, no API key, and no logs` ([`test/server.test.js`](test/server.test.js#L535-L668)) |

## Limitations

> [!WARNING]
> **Read before using PII Shield with real data:**
> - **Pattern-based only:** Only the types in the table above are detected. **Person names and street addresses pass through unmasked unless you turn on `NAME_MODEL`, and even then some can be missed.**
> - **Possible false positives and false negatives:** Mistyped numbers failing Verhoeff (Aadhaar) or Luhn (credit card) checksums, obfuscated values (`a l i c e @ ...`), a passport or bank account number without a label, or non-standard formats can pass through unmasked, while other text that fits a pattern can be masked.
> - **The model cannot see inside a placeholder:** It cannot answer questions about the hidden characters, such as the domain of an email address.
> - **Unsupported OpenAI features:** Tool/function calling and audio/image content parts are rejected (`400`). `/v1/responses` and `/v1/embeddings` do not exist (`404`).
> - **Not a compliance guarantee and not security-audited:** This is a learning prototype that has not undergone a third-party security audit and does not provide any regulatory or compliance guarantee for **GDPR**, **HIPAA**, **PCI-DSS**, or **India DPDP**.

## Comparison With Existing PII Masking Tools

*Last checked: 2026-12-16 against official repositories and vendor documentation. Claims not directly confirmed from primary sources in that review remain marked `unverified` (see [`REPORT.md`](REPORT.md)).*

| Tool | Runtime & License | Detection Method | Names & Addresses | Reversible Restoration | Built-in OpenAI `/v1/chat/completions` Proxy | Hosting / Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **[Microsoft Presidio](https://github.com/microsoft/presidio)** | Python, MIT | Hybrid NER (`spaCy` / transformers), regex, checksums, context words | Names via `PERSON` NER; built-in street address coverage `unverified` | Yes (`presidio-anonymizer` decrypt / deanonymize operators) | No (provides Python SDK & separate analyzer/anonymizer REST apps) | Self-hosted, free |
| **[Protect AI LLM Guard](https://github.com/protectai/llm-guard)** | Python, MIT | NER (`Presidio` / `spaCy` / transformers) + regex (`Anonymize`) | Detects person names; street address support `unverified` | Yes (`Anonymize` + `Vault` + `Deanonymize` output scanner) | Exposes `/analyze/*` & `/scan/*` API via [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api); drop-in OpenAI proxy `unverified` | Self-hosted, free |
| **[Google Cloud Sensitive Data Protection](https://cloud.google.com/sensitive-data-protection)** | Managed cloud API (proprietary) | Cloud DLP `infoTypes` (200+ ML/regex/checksum detectors) | Yes (`PERSON_NAME`, `STREET_ADDRESS`) | Yes (cryptographic tokenization & FPE via Cloud KMS) | No (content & storage de-identification API) | Managed GCP, pay-as-you-go (inspect & transform billing per GB/tier; see [official pricing](https://cloud.google.com/sensitive-data-protection/pricing), exact tier schedule `unverified`) |
| **[scrubadub](https://github.com/LeapBeyond/scrubadub)** | Python, Apache-2.0 | Modular detectors (regex, `python-phonenumbers`, optional NER) | Yes (`Names` via optional NLP plugins; `Addresses`/postal codes US, GB, CA) | No built-in restore (`scrubadub.clean` is one-way) | No (Python library only) | Self-hosted, free |
| **PII Shield** (`alshadnjr/pii-shield`) | Node.js `>=20.19` (`20.19+`, `22.13+`, `24+`; `web/` in React+Vite), MIT | Deterministic regex + checksums (Verhoeff, Luhn), 16 entity types, plus an optional local model | Optional, with a local Ollama model | Yes (single-pass per-request in-memory `Map`) | Yes (`POST /v1/chat/completions` + offline `/api/preview`) | Self-hosted localhost (`127.0.0.1`), free (learning prototype, unaudited) |

<details>
<summary>Verified official comparison sources (2026-12-16)</summary>

- **Microsoft Presidio:** [GitHub repository](https://github.com/microsoft/presidio) · [Official documentation](https://microsoft.github.io/presidio/)
- **Protect AI LLM Guard:** [GitHub repository](https://github.com/protectai/llm-guard) · [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api)
- **Google Cloud Sensitive Data Protection:** [Product overview](https://cloud.google.com/sensitive-data-protection) · [Official pricing](https://cloud.google.com/sensitive-data-protection/pricing)
- **scrubadub:** [GitHub repository](https://github.com/LeapBeyond/scrubadub) · [Read the Docs](https://scrubadub.readthedocs.io/)

</details>

## Development

### Verification Commands

```bash
npm run lint       # ESLint across src/, scripts/, test/, e2e/, and web/src/
npm run typecheck  # Strict JS/JSDoc checks via tsc --checkJs (root + web)
npm test           # Vitest suite (detectors, known leaks, masking, proxy, and server)
npm run build      # Node syntax check + Vite production bundle in web/dist/
```

End-to-end Playwright checks run locally against `127.0.0.1` (excluded from GitHub Actions CI to avoid unpinned Chromium downloads; see [`REPORT.md`](REPORT.md)):

```bash
npx playwright install chromium   # one-time Chromium download
npm run build && npm run build:demo
npm run e2e
```

### Project Structure

```text
pii-shield/
├── .github/workflows/ci.yml   # GitHub Actions CI workflow (lint, typecheck, test, build)
├── .env.example               # Runtime environment template
├── CHANGELOG.md               # What changed in each version
├── DESIGN.md                  # Playground design spec and NEVER USE rules
├── REPORT.md                  # UX laws, contrast measurements, verification results & gaps
├── SECURITY.md                # Supported versions and private vulnerability reporting policy
├── docs/
│   ├── SKILLS.md              # Pinned design and engineering skill SHAs
│   └── playground-preview.png # Local playground screenshot (synthetic data)
├── e2e/playground.spec.js     # Playwright E2E suite (1440x900 & 390x844, Light/Dark, a11y)
├── scripts/demo.js            # Offline mock upstream CLI demo (npm run demo)
├── src/
│   ├── detectors/             # one file per type, labelled identifiers, normalize (look-alike characters) + index
│   ├── mask.js                # Request allowlist validation, masking Map, single-pass restore
│   ├── names.js               # Optional local model that finds names and addresses
│   ├── preview.js             # Playground preview, shared by the server and the browser-only demo
│   ├── stream.js              # Event stream reading and restoring
│   └── server.js              # Hardcoded 127.0.0.1 Express proxy, /api/preview, static server
├── test/                      # Vitest unit & integration suites (synthetic data only)
└── web/                       # React + Vite local playground (self-hosted fonts & icons)
```

## Roadmap

- [ ] Tool and function calling with masked arguments.
- [ ] User-configurable custom regex patterns loaded from a local JSON policy file (with zero PII logging).
- [ ] Automated CI browser verification once a pinned/cached browser runner setup is standardized.

## Contributing

Contributions are welcome via [GitHub issues](https://github.com/alshadnjr/pii-shield/issues) and pull requests:

- Use **only synthetic/fake test data** (e.g. `@example.com` emails, documented test card numbers, synthetic PAN/Aadhaar fixtures) in code, tests, screenshots, and PRs.
- Keep `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` passing before pushing changes.

## Security Reporting

Report security or privacy boundary issues privately through the repository's **Security** tab → **"Report a vulnerability"** ([GitHub Security Advisories](https://github.com/alshadnjr/pii-shield/security/advisories/new)). Do **not** post vulnerability details, proof-of-concept payloads, real credentials, or real personal data in public issues. See [`SECURITY.md`](SECURITY.md) for supported versions and policy details.

## License

[MIT](LICENSE) © 2026 Alshadh

## Acknowledgments

Built with design and engineering review guidance from the eight project-local skills pinned in [`docs/SKILLS.md`](docs/SKILLS.md) (`frontend-design`, `ui-ux-pro-max`, `impeccable`, `design-taste-frontend`, `web-design-guidelines`, `hallmark`, `ponytail`, and `unslop`).
