# PII Shield

Local OpenAI-compatible privacy proxy that detects and masks personal identifiers in chat completion prompts before forwarding requests upstream, then restores the original values in the model's reply.

## Playground Preview

The local React + Vite playground sends sample or synthetic prompts to `POST /api/preview` on `127.0.0.1` without calling any upstream model, needing an API key, logging bodies, or using external network requests, fonts, CDNs, or `localStorage`.

![PII Shield local playground screenshot](docs/playground-preview.png)

## Demo (No API Key Needed)

Run `npm run demo` after installing dependencies to see PII Shield mask fake data against an offline mock upstream and restore the reply:

```text
> pii-shield@0.1.0 demo
> node scripts/demo.js

1) Original prompt (client -> PII Shield):
   Verify account for alice.fake@example.com, phone +91 98765 43210, PAN ABCDE1234F, Aadhaar 2345 6789 0124, card 4111-1111-1111-1111.

2) Payload received by mock model (PII Shield -> upstream):
   Verify account for [EMAIL_1], phone [PHONE_1], PAN [PAN_1], Aadhaar [AADHAAR_1], card [CREDIT_CARD_1].

3) Restored reply (PII Shield -> client):
   Summary: reach out to alice.fake@example.com at +91 98765 43210 to verify PAN ABCDE1234F, Aadhaar 2345 6789 0124, and card 4111-1111-1111-1111.
```

## Problem

When an application sends prompts directly to an external LLM API, sensitive user identifiers embedded in messages (email addresses, phone numbers, Aadhaar numbers, PANs, or credit card numbers) leave your environment and can appear in provider logs or telemetry. PII Shield sits between your app and the model API so only placeholders leave the proxy while your caller still receives a complete response.

## Request Flow

```
  Client App                      PII Shield (127.0.0.1:3000)                 Upstream Model API
      │                                       │                                       │
      │  POST /v1/chat/completions            │                                       │
      │  {"messages":[{"content":"..."}]}     │                                       │
      ├──────────────────────────────────────>│                                       │
      │                                       ├─ 1. Check Content-Type & stream limit │
      │                                       ├─ 2. Validate allowlist & types        │
      │                                       │     (fail closed 400 on stream/tools) │
      │                                       ├─ 3. Detect & mask PII in memory Map   │
      │                                       │     (email, phone, Aadhaar, PAN, card)│
      │                                       │                                       │
      │                                       │  POST ${UPSTREAM_URL}/v1/chat/completions
      │                                       │  Headers: Authorization, Content-Type │
      │                                       │  Body: placeholders only              │
      │                                       ├──────────────────────────────────────>│
      │                                       │                                       │
      │                                       │  200 OK with [EMAIL_1], [PAN_1], etc. │
      │                                       │<──────────────────────────────────────┤
      │                                       │                                       │
      │                                       ├─ 4. Filter to allowlisted response    │
      │                                       │     fields only                       │
      │                                       ├─ 5. Single-pass restore from request  │
      │  200 OK with restored values          │     Map (discard map right after)     │
      │<──────────────────────────────────────┤                                       │
```

## Quick Start

Requires Node.js `20.19+`, `22.13+`, or `24+` (matching `engines.node` for ESLint 10 and Vite 8; CI pins Node `22.24.0`).

```bash
git clone https://github.com/alshadnjr/pii-shield.git
cd pii-shield
npm install
cp .env.example .env
npm start
```

Check that the proxy is listening on localhost:

```bash
curl -s http://127.0.0.1:3000/health
```

### Running the Local Playground (`127.0.0.1` Only)

Same-origin production mode (recommended):

```bash
npm run build
npm start
```

Then open `http://127.0.0.1:3000`. The Express server serves `web/dist` same-origin with no CORS headers and handles `POST /api/preview` offline on `127.0.0.1`.

Vite development mode (two terminals):

```bash
# Terminal 1: API & static server on 127.0.0.1:3000
npm start

# Terminal 2: Vite dev server on 127.0.0.1:5173 (proxies /api strictly to 127.0.0.1:3000)
npm --workspace=web run dev
```

### Running Tests, Checks & Playwright E2E

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Playwright end-to-end checks require installing Chromium once (not run in CI):

```bash
npx playwright install chromium
npm run e2e
```

## Example Request (Fake Data Only)

With PII Shield running on `http://127.0.0.1:3000`, send a standard Chat Completions request (replace `fake-api-key` with your upstream API key when talking to a real provider):

```bash
curl -s http://127.0.0.1:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer fake-api-key" \
  -d '{
    "model": "gpt-4o-mini",
    "messages": [
      {
        "role": "user",
        "content": "Draft a follow-up for alice@example.com on +91 98765 43210 regarding PAN ABCDE1234F."
      }
    ]
  }'
```

The upstream server receives only:

```json
{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "user",
      "content": "Draft a follow-up for [EMAIL_1] on [PHONE_1] regarding PAN [PAN_1]."
    }
  ]
}
```

When the model replies with those placeholders (`[EMAIL_1]`, `[PHONE_1]`, `[PAN_1]`), PII Shield restores `alice@example.com`, `+91 98765 43210`, and `ABCDE1234F` in `choices[].message.content` before returning the JSON response to your client.

## Configuration

See [`.env.example`](.env.example). The bind host is hardcoded strictly to `127.0.0.1` and cannot be overridden via environment variables.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Port the proxy listens on (always bound to `127.0.0.1`) |
| `UPSTREAM_URL` | `https://api.openai.com` | Base URL for the OpenAI-compatible upstream API |
| `MAX_BODY_SIZE` | `1mb` | Maximum accepted JSON request body size |
| `UPSTREAM_TIMEOUT_MS` | `30000` | Timeout in milliseconds for upstream requests |

## Detectors

Each detector lives in `src/detectors/`:

- **Email** (`email.js`): RFC-style email addresses. Takes priority ahead of numeric detectors during overlap resolution so `9876543210@example.com` masks as a single `[EMAIL_1]`.
- **Phone** (`phone.js`): India (`+91`, leading `0`, 10-digit mobile formats with spaces/hyphens) and international numbers (`+` country codes and parenthesized area codes), excluding ISO dates and short numbers.
- **Aadhaar** (`aadhaar.js`): 12-digit numbers (plain, spaced, or hyphenated, first digit `2` through `9`) validated with the Verhoeff checksum.
- **PAN** (`pan.js`): Indian Permanent Account Number (`[A-Z]{5}[0-9]{4}[A-Z]`).
- **Credit Card** (`creditCard.js`): 13 to 19 digit card numbers (plain, spaced, or hyphenated) validated with the Luhn checksum.

Overlap resolution selects the longest match first, with email winning over number detectors at identical spans.

## Security Design

- **Per-request in-memory mapping only:** Each request gets its own fresh `Map` inside `maskRequestPayload`. There is no global map, database, or file persistence of masked values.
- **Collision-safe placeholders:** Before masking, existing tokens matching `\[[A-Za-z0-9_-]+\]` in the prompt are reserved so generated placeholders never collide with user text.
- **Single-pass restoration:** `restoreText` replaces placeholders in one regex pass so restored values are never re-processed, and unknown placeholders stay unchanged.
- **Strict request allowlist and fail-closed validation:** Only `model`, `messages` (`system`, `developer`, `user`, `assistant`, optional string `name`, string content or `text` parts), `stop`, `temperature`, `top_p`, `n`, `max_tokens`, `max_completion_tokens`, `presence_penalty`, `frequency_penalty`, `seed`, and `stream: false` are forwarded. Unlisted fields (such as `response_format`, `user`, or custom metadata) are dropped. Non-JSON content types, bad JSON, streaming (`stream: true`), tool/function calls, image parts, and masking errors fail closed with zero upstream calls.
- **Streaming body size enforcement & static path hardening:** Requests exceeding `MAX_BODY_SIZE` are aborted incrementally while streaming (`413`) without buffering the rest of the payload. Static file serving rejects single- or multi-encoded `..` traversals, dot-prefixed paths (`/.env`, `/.git/config`), escaping symlinks (`403`), null bytes or malformed encodings (`400`), URIs over `2048` characters (`414`), and adds zero CORS headers (`Access-Control-*`).
- **Isolated upstream requests:** Upstream URL is constructed solely from `UPSTREAM_URL` (never from request headers, query params, or paths), HTTP redirects are not followed (`redirect: 'manual'`), and upstream headers are built from scratch with `Content-Type` and `Authorization` only. `POST /api/preview` makes zero upstream calls and requires no API key.
- **Allowlisted responses and silent error handling:** Upstream responses are filtered to `id`, `object`, `created`, `model`, `choices`, and numeric `usage` fields; placeholders are restored in `choices[].message.content` (and `refusal` if present) and unlisted fields are dropped. Error responses never log or echo raw request bodies, upstream error bodies, or `Authorization` headers.
- **Hardcoded localhost binding:** Always binds strictly to `127.0.0.1` (`HOST` environment overrides are ignored).

## Comparison With Existing PII Masking Tools

*Last checked: 2026-12-16 against official repositories and vendor documentation. Claims not directly confirmed from primary sources in this session are marked `unverified` (see [`REPORT.md`](REPORT.md)).*

| Tool | Runtime & License | Detection Method | Names & Addresses | Reversible Restoration | Built-in OpenAI `/v1/chat/completions` Proxy | Hosting / Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **[Microsoft Presidio](https://github.com/microsoft/presidio)** | Python, MIT | Hybrid NER (`spaCy` / transformers), regex, checksums, context words | Names via `PERSON` NER; built-in street address coverage `unverified` | Yes (`presidio-anonymizer` decrypt / deanonymize operators) | No (provides Python SDK & separate analyzer/anonymizer REST apps) | Self-hosted, free |
| **[Protect AI LLM Guard](https://github.com/protectai/llm-guard)** | Python, MIT | NER (`Presidio` / `spaCy` / transformers) + regex (`Anonymize`) | Detects person names; street address support `unverified` | Yes (`Anonymize` + `Vault` + `Deanonymize` output scanner) | Exposes `/analyze/*` & `/scan/*` API via [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api); drop-in OpenAI proxy `unverified` | Self-hosted, free |
| **[Google Cloud Sensitive Data Protection](https://cloud.google.com/sensitive-data-protection)** | Managed cloud API (proprietary) | Cloud DLP `infoTypes` (200+ ML/regex/checksum detectors) | Yes (`PERSON_NAME`, `STREET_ADDRESS`) | Yes (cryptographic tokenization & FPE via Cloud KMS) | No (content & storage de-identification API) | Managed GCP, pay-as-you-go (inspect & transform billing per GB/tier; see [official pricing](https://cloud.google.com/sensitive-data-protection/pricing), exact tier schedule `unverified`) |
| **[scrubadub](https://github.com/LeapBeyond/scrubadub)** | Python, Apache-2.0 | Modular detectors (regex, `python-phonenumbers`, optional NER) | Yes (`Names` via optional NLP plugins; `Addresses`/postal codes US, GB, CA) | No built-in restore (`scrubadub.clean` is one-way) | No (Python library only) | Self-hosted, free |
| **PII Shield** (`alshadnjr/pii-shield`) | Node.js `>=20.19` (`20.19+`, `22.13+`, `24+`; `web/` in React+Vite), MIT | Deterministic regex + checksums (Verhoeff, Luhn), 5 entity types | No (free-text names and addresses pass through unmasked) | Yes (single-pass per-request in-memory `Map`) | Yes (`POST /v1/chat/completions` + offline `/api/preview`) | Self-hosted localhost (`127.0.0.1`), free (learning prototype, unaudited) |

Verified official sources (`2026-12-16`): Microsoft Presidio ([repo](https://github.com/microsoft/presidio), [docs](https://microsoft.github.io/presidio/)), Protect AI LLM Guard ([repo](https://github.com/protectai/llm-guard), [`llm_guard_api`](https://github.com/protectai/llm-guard/tree/main/llm_guard_api)), Google Cloud Sensitive Data Protection ([product](https://cloud.google.com/sensitive-data-protection), [pricing](https://cloud.google.com/sensitive-data-protection/pricing)), scrubadub ([repo](https://github.com/LeapBeyond/scrubadub), [docs](https://scrubadub.readthedocs.io/)).

## Limitations

- **Regex- and checksum-based across five entity types only; no names or addresses:** Detection is deterministic pattern and checksum matching limited to `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, and `CREDIT_CARD`. Free-text person names, street addresses, and unstructured context pass through unmasked.
- **Possible false positives and false negatives:** Numbers that fail Verhoeff (Aadhaar) or Luhn (credit cards) checksums, obfuscated values (`a l i c e @ ...`), or non-standard formats can pass through unmasked (false negatives), and synthetic or non-PII strings matching a pattern/checksum can be masked (false positives).
- **Unsupported OpenAI features:** Streaming (`stream: true`), tool/function calling, audio/image content parts, and `response_format` schemas are rejected or dropped rather than forwarded.
- **Not a compliance guarantee and not security-audited:** This is a learning project that has not undergone a third-party security audit and does not provide any regulatory or compliance guarantee (such as GDPR, HIPAA, PCI-DSS, or India DPDP).

## Roadmap

- Optional local NER sidecar/plugin for detecting person names and street addresses without external API calls.
- Bounded lookbehind stream buffer to support SSE `stream: true` responses safely.
- User-configurable custom regex patterns loaded from a local JSON policy file (no PII logging).
- Automated CI browser verification once self-hosted or cached browser runner setup is standardized.

## License

[MIT](LICENSE) © 2026 Alshadh
