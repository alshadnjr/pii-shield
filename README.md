# PII Shield

Local OpenAI-compatible privacy proxy that detects and masks personal identifiers in prompts before forwarding requests upstream, then restores the original values in the model's reply.

[![CI](https://github.com/alshadnjr/pii-shield/actions/workflows/ci.yml/badge.svg?branch=feat%2Fplayground)](https://github.com/alshadnjr/pii-shield/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![PII Shield local playground showing original text, masked payload, entity counts, and simulated reply](docs/playground-preview.png)

## Why This Exists

When an application sends user prompts directly to third-party LLM APIs, personal identifiers inside message text leave your environment and can be retained in provider logs or telemetry. PII Shield runs locally on `127.0.0.1` in front of your upstream endpoint, replacing supported identifiers with scoped placeholders before any network call leaves your machine. Once the model replies, PII Shield restores those original values in memory so the caller receives a complete response.

## Features

- **OpenAI-compatible proxy (`POST /v1/chat/completions`):** Drop-in base URL swap for non-streaming chat completion requests with per-request masking and single-pass restoration (`src/server.js`, `src/mask.js`).
- **Five pattern and checksum detectors:** Detects email addresses, India/international phone numbers, Aadhaar numbers (Verhoeff), Indian PANs, and credit card numbers (Luhn) with email-first, longest-match overlap resolution (`src/detectors/`).
- **Collision-safe placeholders:** Existing bracketed tokens matching `\[[A-Za-z0-9_-]+\]` in caller text are reserved before generating new `[TYPE_N]` placeholders so values never collide on restore.
- **Strict request and response allowlists:** Forwards only allowlisted chat completion parameters, drops unlisted metadata (such as `response_format` and `user`), and filters upstream responses to `id`, `object`, `created`, `model`, `choices`, and numeric `usage`.
- **Fail-closed input handling:** Rejects non-JSON `Content-Type`, malformed JSON, `stream: true`, tool/function calls, image/non-text content parts, and oversized payloads via an incremental streaming byte-limit parser (`MAX_BODY_SIZE`).
- **Local playground (`web/`):** Self-hosted React + Vite inspector backed by offline `POST /api/preview` with bundled fonts and icons, zero external network requests, zero `localStorage`, and Light/Dark themes.

## How It Works

```mermaid
sequenceDiagram
    participant C as Client App
    participant P as PII Shield (127.0.0.1:3000)
    participant U as Upstream Model API

    C->>P: POST /v1/chat/completions (raw identifiers)
    Note over P: 1. Validate headers, streaming size cap, JSON & allowlist
    Note over P: 2. Detect PII & populate request-scoped Map
    P->>U: POST ${UPSTREAM_URL}/v1/chat/completions (placeholders only)
    U-->>P: 200 OK (response with [EMAIL_1], [PAN_1], ...)
    Note over P: 3. Filter allowlisted response fields
    Note over P: 4. Single-pass restore from Map, then discard Map
    P-->>C: 200 OK (restored identifiers)
```

Each request gets a fresh in-memory `Map` created inside `maskRequestPayload` and discarded immediately after the response is built. No mapping or prompt text is stored across requests or written to disk. Run `npm run demo` with no API key to watch this round trip execute against an ephemeral local mock upstream using synthetic data.

## Supported Entity Types

Overlapping spans are resolved in `src/detectors/index.js` by prioritizing `EMAIL` ahead of numeric detectors, then longest match length, then `CREDIT_CARD` > `AADHAAR` > `PAN` > `PHONE`.

| Type | Example Placeholder | Detection Method | Notes |
| --- | --- | --- | --- |
| `EMAIL` | `[EMAIL_1]` | Regex (`src/detectors/email.js`) | Matches standard email formats including numeric local parts (e.g. `9876543210@example.com` masks as one email). |
| `PHONE` | `[PHONE_1]` | Multi-pattern regex + digit bounds (`src/detectors/phone.js`) | Matches Indian (`+91`, leading `0`, 10-digit `6–9` mobiles with spaces/hyphens), international `+` (7–15 digits), and formatted 10-digit North American numbers while avoiding ISO dates. |
| `AADHAAR` | `[AADHAAR_1]` | Regex + **Verhoeff checksum** (`src/detectors/aadhaar.js`) | Matches 12-digit numbers starting with `2–9` (plain, spaced, or hyphenated) that pass Verhoeff validation. |
| `PAN` | `[PAN_1]` | Regex (`src/detectors/pan.js`) | Matches Indian Permanent Account Numbers formatted as `[A-Z]{5}[0-9]{4}[A-Z]`. |
| `CREDIT_CARD` | `[CREDIT_CARD_1]` | Regex + **Luhn checksum** (`src/detectors/creditCard.js`) | Matches 13–19 digit sequences (plain, spaced, or hyphenated, excluding all-zeros, double hyphens, or double spaces) that pass Luhn mod-10 validation. |

## Quick Start

### Prerequisites

Node.js `^20.19.0 || ^22.13.0 || >=24.0.0` (matching `engines.node` in `package.json`; CI runs Node `22.24.0`).

### Install and Configure

```bash
git clone https://github.com/alshadnjr/pii-shield.git
cd pii-shield
npm install
cp .env.example .env
```

Configuration variables in [`.env.example`](.env.example) (no API keys are stored on the server; callers supply their own `Authorization` header):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on (bind host is always hardcoded to `127.0.0.1`) |
| `UPSTREAM_URL` | `https://api.openai.com` | Base `http:` or `https:` URL of the OpenAI-compatible upstream API |
| `MAX_BODY_SIZE` | `1mb` | Maximum JSON request body size (positive bytes or `b`/`kb`/`mb` string) |
| `UPSTREAM_TIMEOUT_MS` | `30000` | Upstream request timeout in milliseconds |

### Run and Test with `curl` (Fake Data Only)

Try the offline mock demo first (no `.env` edit or API key needed):

```bash
npm run demo
```

Or start the proxy locally:

```bash
npm start
curl -s http://127.0.0.1:3000/health
```

Send a Chat Completions request (forwarding your provider `Authorization` header when calling a real `UPSTREAM_URL`):

```bash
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

The upstream model only sees:

```json
{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "user",
      "content": "Follow up with [EMAIL_1] on [PHONE_1] regarding PAN [PAN_1]."
    }
  ]
}
```

## Playground

The local React + Vite playground runs entirely on `127.0.0.1` using bundled `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`, and `@phosphor-icons/react` assets (zero external requests, zero `localStorage`, zero analytics).

Same-origin production mode (recommended):

```bash
npm run build
npm start
```

Open `http://127.0.0.1:3000` in your browser. For hot-reload development, run `npm start` in one terminal (`127.0.0.1:3000`) and `npm --workspace=web run dev` in a second terminal (`http://127.0.0.1:5173`, proxying `/api` only to `127.0.0.1:3000`).

The interface includes **Load sample data** (synthetic PII only), a 6-cell counts strip (`TOTAL`, `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, `CREDIT_CARD`), Light/Dark mode, a **Privacy notice** modal, and three inspection panes:

- **Original:** The raw caller prompt text before masking.
- **What the model receives:** Inline highlighted placeholders plus an expandable view of the exact allowlisted JSON payload sent to `POST /v1/chat/completions`.
- **Simulated reply:** Side-by-side **Masked upstream reply** (placeholders returned before restoration) and **Restored reply to caller** (values swapped back via that request's `Map`).

## API Reference

### `GET /health`

Returns `200 OK`:

```json
{
  "status": "ok",
  "service": "pii-shield"
}
```

### `POST /api/preview`

Offline inspection endpoint for the playground. Never calls `UPSTREAM_URL`, requires no `Authorization` header, omits CORS headers, and logs nothing.

Request (`Content-Type: application/json`):

```json
{
  "prompt": "Contact alice.fake@example.com about PAN ABCDE1234F."
}
```

Response (`200 OK`):

```json
{
  "original": "Contact alice.fake@example.com about PAN ABCDE1234F.",
  "maskedPrompt": "Contact [EMAIL_1] about PAN [PAN_1].",
  "upstreamPayload": {
    "model": "gpt-4o-mini",
    "messages": [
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
  "totalMasked": 2
}
```

### `POST /v1/chat/completions`

Allowlisted request fields (`src/mask.js`): `model` (required non-empty string), `messages` (non-empty array with role `system`, `developer`, `user`, or `assistant`, optional string `name`, and string or `text` parts content), plus optional validated `stop`, `temperature`, `top_p`, `n`, `max_tokens`, `max_completion_tokens`, `presence_penalty`, `frequency_penalty`, `seed`, and `stream: false`. Other fields are dropped; `stream: true` and tool/function calling are rejected with `400`.

Allowlisted response fields (`src/server.js`): `id`, `object`, `created`, `model`, `choices` (`index`, `message.role`, restored `message.content`, restored `message.refusal` if present, `finish_reason`), and numeric `usage` counters.

### HTTP Status Codes

Errors return JSON in the form `{"error":{"message":"...","type":"invalid_request_error"|"proxy_error"}}` without raw request text or upstream bodies:

| Status | Meaning |
| --- | --- |
| `200` | Request succeeded (health, preview, chat completions, or static/SPA asset) |
| `400` | Wrong `Content-Type`, malformed JSON, schema/type validation failure, `stream: true`, tool call, non-text part, null byte (`%00`), or malformed URI encoding |
| `403` | Static path traversal (`..`, `%2e`, `%252e%252e`), dotfile/dot-directory (`/.env`, `/.git/config`), escaping symlink, or upstream `403` |
| `401` / `429` | Upstream authentication (`401`) or rate-limit (`429`) status relayed cleanly without raw upstream body |
| `404` | Unknown API/static route (non-`/api` GET requests do not hijack `/api/*` or `/v1/*`) |
| `413` | Request payload exceeds `MAX_BODY_SIZE` (aborted incrementally while streaming) |
| `414` | Request URI exceeds `2048` characters |
| `500` | Unexpected internal proxy error |
| `502` | Upstream redirect (`3xx`), network error, invalid upstream JSON, unexpected response structure, or other non-OK upstream status |
| `504` | Upstream request exceeded `UPSTREAM_TIMEOUT_MS` |

## Security and Privacy Model

Code and automated tests in `test/server.test.js` verify the following isolation properties (without making blanket guarantees):

- **Loopback-only binding:** `startServer` hardcodes `127.0.0.1` (`DEFAULT_HOST`) and ignores `HOST` environment overrides.
- **No CORS headers:** Neither API endpoints nor static file responses emit `Access-Control-*` headers; `OPTIONS` preflights receive no CORS grants.
- **No body or secret logging:** Raw request bodies, caller PII, `Authorization` headers, and upstream error text are excluded from console output and JSON error responses.
- **Streaming body size enforcement:** `createStreamingJsonParser` checks incoming chunk byte totals against `MAX_BODY_SIZE` incrementally and destroys the stream on overflow without buffering the full payload.
- **Hardened static serving:** `express.static(..., { dotfiles: 'deny' })` is paired with pre-routing URL inspection (`414`, `400`, `403`), bounded multi-pass decode checks, dot-segment blocking, and `fs.realpathSync` containment to block symlinks escaping `web/dist`.
- **Isolated upstream transport:** Target URL is built solely from `UPSTREAM_URL` (`http:`/`https:` only), headers are rebuilt from scratch with only `Content-Type` and `Authorization`, and `redirect: 'manual'` rejects upstream `3xx` redirects. `/api/preview` makes zero upstream calls.

## Limitations

- **Regex- and checksum-based across five entity types only; no names or addresses:** Detection is deterministic pattern and checksum matching limited to `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, and `CREDIT_CARD`. Free-text person names, street addresses, and unstructured context pass through unmasked.
- **Possible false positives and false negatives:** Numbers that fail Verhoeff (Aadhaar) or Luhn (credit cards) checksums, obfuscated values (`a l i c e @ ...`), or non-standard formats can pass through unmasked (false negatives), and synthetic or non-PII strings matching a pattern/checksum can be masked (false positives).
- **Unsupported OpenAI features:** Streaming (`stream: true`), tool/function calling, audio/image content parts, and `response_format` schemas are rejected or dropped rather than forwarded.
- **Not a compliance guarantee and not security-audited:** This is a learning project that has not undergone a third-party security audit and does not provide any regulatory or compliance guarantee (such as GDPR, HIPAA, PCI-DSS, or India DPDP).

## Comparison With Existing PII Masking Tools

*Last checked: 2026-12-16 against official repositories and vendor documentation. Claims not directly confirmed from primary sources in that review are marked `unverified` (see [`REPORT.md`](REPORT.md)).*

| Tool | Runtime & License | Detection Method | Names & Addresses | Reversible Restoration | Built-in OpenAI `/v1/chat/completions` Proxy | Hosting / Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **[Microsoft Presidio](https://github.com/microsoft/presidio)** | Python, MIT | Hybrid NER (`spaCy` / transformers), regex, checksums, context words | Names via `PERSON` NER; built-in street address coverage `unverified` | Yes (`presidio-anonymizer` decrypt / deanonymize operators) | No (provides Python SDK & separate analyzer/anonymizer REST apps) | Self-hosted, free |
| **[Protect AI LLM Guard](https://github.com/protectai/llm-guard)** | Python, MIT | NER (`Presidio` / `spaCy` / transformers) + regex (`Anonymize`) | Detects person names; street address support `unverified` | Yes (`Anonymize` + `Vault` + `Deanonymize` output scanner) | Exposes `/analyze/*` & `/scan/*` API via [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api); drop-in OpenAI proxy `unverified` | Self-hosted, free |
| **[Google Cloud Sensitive Data Protection](https://cloud.google.com/sensitive-data-protection)** | Managed cloud API (proprietary) | Cloud DLP `infoTypes` (200+ ML/regex/checksum detectors) | Yes (`PERSON_NAME`, `STREET_ADDRESS`) | Yes (cryptographic tokenization & FPE via Cloud KMS) | No (content & storage de-identification API) | Managed GCP, pay-as-you-go (inspect & transform billing per GB/tier; see [official pricing](https://cloud.google.com/sensitive-data-protection/pricing), exact tier schedule `unverified`) |
| **[scrubadub](https://github.com/LeapBeyond/scrubadub)** | Python, Apache-2.0 | Modular detectors (regex, `python-phonenumbers`, optional NER) | Yes (`Names` via optional NLP plugins; `Addresses`/postal codes US, GB, CA) | No built-in restore (`scrubadub.clean` is one-way) | No (Python library only) | Self-hosted, free |
| **PII Shield** (`alshadnjr/pii-shield`) | Node.js `>=20.19` (`20.19+`, `22.13+`, `24+`; `web/` in React+Vite), MIT | Deterministic regex + checksums (Verhoeff, Luhn), 5 entity types | No (free-text names and addresses pass through unmasked) | Yes (single-pass per-request in-memory `Map`) | Yes (`POST /v1/chat/completions` + offline `/api/preview`) | Self-hosted localhost (`127.0.0.1`), free (learning prototype, unaudited) |

Verified official sources (`2026-12-16`): Microsoft Presidio ([repo](https://github.com/microsoft/presidio), [docs](https://microsoft.github.io/presidio/)), Protect AI LLM Guard ([repo](https://github.com/protectai/llm-guard), [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api)), Google Cloud Sensitive Data Protection ([product](https://cloud.google.com/sensitive-data-protection), [pricing](https://cloud.google.com/sensitive-data-protection/pricing)), scrubadub ([repo](https://github.com/LeapBeyond/scrubadub), [docs](https://scrubadub.readthedocs.io/)).

## Development

### Verification Commands

```bash
npm run lint       # ESLint across root, scripts, tests, e2e, and web/src
npm run typecheck  # Strict JSDoc/JS checking via tsc --checkJs (root + web)
npm test           # Vitest suite (29 tests across detectors, masking, and HTTP server)
npm run build      # Node syntax check + Vite production bundle in web/dist
```

End-to-end browser verification runs locally against a real `127.0.0.1` server (excluded from GitHub Actions CI; see [`REPORT.md`](REPORT.md)):

```bash
npx playwright install chromium   # one-time browser install
npm run e2e
```

### Project Structure

```text
pii-shield/
├── .github/workflows/ci.yml   # GitHub Actions CI workflow (lint, typecheck, test, build)
├── .env.example               # Runtime environment template
├── DESIGN.md                  # Playground design specification and NEVER USE rules
├── REPORT.md                  # UX laws, measured contrast ratios, verification results & gaps
├── SECURITY.md                # Supported versions and private vulnerability reporting policy
├── docs/
│   ├── SKILLS.md              # Pinned design/engineering skill SHAs
│   └── playground-preview.png # Local playground screenshot (synthetic data)
├── e2e/playground.spec.js     # Playwright E2E suite (desktop/mobile, Light/Dark, contrast, a11y)
├── scripts/demo.js            # Offline mock upstream CLI demo (npm run demo)
├── src/
│   ├── detectors/             # email, phone, aadhaar (Verhoeff), pan, creditCard (Luhn) + index
│   ├── mask.js                # Request validation, per-request masking Map, single-pass restore
│   └── server.js              # Hardcoded 127.0.0.1 Express proxy, /api/preview, static server
├── test/                      # Vitest unit & integration suites (fake/synthetic data only)
└── web/                       # React + Vite local playground (self-hosted fonts and icons)
```

## Roadmap

- Optional local NER sidecar/plugin for detecting person names and street addresses without external API calls.
- Bounded lookbehind stream buffer to support SSE `stream: true` responses without splitting placeholders.
- User-configurable custom regex patterns loaded from a local JSON policy file (no PII logging).
- Automated CI browser verification once a cached/pinned browser runner setup is standardized.

## Contributing

Contributions are welcome via [GitHub issues](https://github.com/alshadnjr/pii-shield/issues) and pull requests:

- Use **only fake/synthetic test data** (e.g. `@example.com` emails, documented test card numbers, synthetic PAN/Aadhaar fixtures) in tests, samples, screenshots, and PR descriptions.
- Keep `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` passing cleanly before opening or updating a pull request.

## Security Reporting

If you discover a security or privacy boundary issue in PII Shield, report it privately via the repository's **Security** tab → **"Report a vulnerability"** ([GitHub Security Advisories](https://github.com/alshadnjr/pii-shield/security/advisories/new)). Please do **not** post vulnerability details, exploit payloads, real credentials, or private data in public issues. See [`SECURITY.md`](SECURITY.md) for supported versions and reporting details.

## License

[MIT](LICENSE) © 2026 Alshadh

## Acknowledgments

Built with design and engineering review guidance from the eight project-local skills pinned in [`docs/SKILLS.md`](docs/SKILLS.md) (`frontend-design`, `ui-ux-pro-max`, `impeccable`, `design-taste-frontend`, `web-design-guidelines`, `hallmark`, `ponytail`, and `unslop`).
