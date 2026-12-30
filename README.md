<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo-light.svg" alt="PII Shield" height="80">
</picture>

**Share the prompt, not the private data.**

PII Shield runs on your computer, between your app and an AI model.<br>
It swaps emails, phone numbers, cards and IDs for placeholders, then puts the real values back in the reply.

[![CI](https://github.com/alshadnjr/pii-shield/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/alshadnjr/pii-shield/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-4d3a4d.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-20.19%2B%20%7C%2022.13%2B%20%7C%2024%2B-be5ca9.svg)](package.json)

[**Live Demo**](https://alshadnjr.github.io/pii-shield/) · [Video](https://alshadnjr.github.io/pii-shield/clinic-demo.mp4) · [Quick start](#quick-start) · [What it finds](#what-it-finds) · [Limitations](#limitations) · [API](docs/API.md)

<br>

![A sample prompt, what the model receives, and the restored reply in the PII Shield playground](docs/playground-preview.png)

</div>

## What happens to a prompt

| | |
| --- | --- |
| **You write** | Email `alice.fake@example.com` about PAN `ABCDE1234F`. |
| **The model reads** | Email `[EMAIL_1]` about PAN `[PAN_1]`. |
| **The model answers** | Sent to `[EMAIL_1]`. |
| **You get back** | Sent to `alice.fake@example.com`. |

The list that links placeholders to real values lives in memory for one request and is then thrown away.

## Quick start

You need Node.js 20.19, 22.13, 24, or newer.

```bash
git clone https://github.com/alshadnjr/pii-shield.git
cd pii-shield
npm install
npm run build
npm start
```

Open **http://127.0.0.1:3000** to try the playground with made-up data. Then point your app at PII Shield. Only the address changes:

```js
const client = new OpenAI({
  baseURL: 'http://127.0.0.1:3000/v1',
  apiKey: process.env.OPENAI_API_KEY,
});
```

```python
client = OpenAI(
    base_url="http://127.0.0.1:3000/v1",
    api_key=os.environ["OPENAI_API_KEY"],
)
```

**No API key?** `npm run demo` shows the full round trip with a pretend model. For a real model without cost, run [Ollama](https://ollama.com) and start with `UPSTREAM_URL=http://127.0.0.1:11434 npm start`.

> [!WARNING]
> PII Shield can miss private data, and nobody outside the project has audited it. Read the [limitations](#limitations) before you use it with real data.

## Features

- **Works with OpenAI-style apps.** It supports `POST /v1/chat/completions`, with or without streaming, and `GET /v1/models`.
- **Finds 19 types of data** with patterns, checksums and name rules, and more names and addresses with an optional local model.
- **Handles copied text.** Odd spaces, invisible characters, and digits from other scripts do not hide a number.
- **Forgives the model.** `EMAIL_1`, `[email_1]`, and `[EMAIL 1]` are all restored.
- **Refuses what it cannot check.** Tool calls, images, and broken requests get an error and are not sent on.
- **Keeps records without values.** An optional [evidence log](#evidence-log) counts what was hidden, and never stores the data itself.
- **Stays on your computer.** It listens on `127.0.0.1` only and logs no prompts. [See how each promise is tested](docs/SECURITY-MODEL.md).

## Browser extension

A Chrome extension for the ChatGPT and Gemini websites uses the same detectors. It hides values before a message is sent, and shows them again in the reply on your screen only. [Watch it on a mock chat page](docs/demo/extension-demo.mp4), then see [how to install it and what it cannot do](extension/README.md). It worked on both live sites on 30 December 2026 while signed out. It has not been tested while signed in.

## What it finds

| Type | Placeholder Format | Detection Method | Notes |
| --- | --- | --- | --- |
| `EMAIL` | `[EMAIL_1]` | Regex (`src/detectors/email.js`) | Matches email addresses including numeric local parts (e.g. `9876543210@example.com` masks as a single `EMAIL`). |
| `PHONE` | `[PHONE_1]` | Digit groups + length rules (`src/detectors/phone.js`) | Indian mobiles (`+91`, `0091`, leading `0`, 10 digits starting `6–9`) and landlines, international `+` numbers (7–15 digits), and North American numbers. Skips dates, decimals, and numbers labelled as order, invoice, or tracking numbers. |
| `AADHAAR` | `[AADHAAR_1]` | Digit groups + **Verhoeff checksum** (`src/detectors/aadhaar.js`) | 12-digit numbers starting with `2–9` that pass the checksum. |
| `ABHA_NUMBER` | `[ABHA_NUMBER_1]` | Label or grouping (`src/detectors/abha.js`) | Indian health account number: 14 digits after a label such as "ABHA" or "health ID", or written as `91-1234-5678-9012`. **No checksum is applied**, and the 2-4-4-4 grouping is an assumption. |
| `ABHA_ADDRESS` | `[ABHA_ADDRESS_1]` | Known handles (`src/detectors/abha.js`) | `name@abdm`, `name@sbx`, and the older `name@ndhm`. |
| `PAN` | `[PAN_1]` | Regex (`src/detectors/pan.js`) | 5 letters, 4 digits, 1 letter, in any letter case, also in pieces (`PAN ABCDE 1234 F`). |
| `CREDIT_CARD` | `[CREDIT_CARD_1]` | Digit groups + **Luhn checksum** (`src/detectors/creditCard.js`) | 13–19 digit numbers that pass the checksum, also with an expiry date or CVV next to them. |
| `UPI_ID` | `[UPI_ID_1]` | Known bank handles (`src/detectors/upi.js`) | `name@okaxis`, `9876543210@ybl`; an unknown handle counts after a word such as "UPI". |
| `GSTIN`, `IFSC`, `SSN`, `DRIVING_LICENCE`, `IP_ADDRESS` | `[GSTIN_1]`, ... | Fixed format (`src/detectors/labelled.js`) | The format alone is enough. Loopback addresses are skipped. |
| `BANK_ACCOUNT`, `PASSPORT`, `VOTER_ID`, `DATE_OF_BIRTH` | `[PASSPORT_1]`, ... | Label + format (`src/detectors/labelled.js`) | **Found only after a label**, for example `passport A1234567` or `DOB: 12/05/1990`. |
| `SECRET` | `[SECRET_1]` | Key prefixes and labels (`src/detectors/labelled.js`) | API keys (`sk-`, `ghp_`, `AKIA`, ...), private keys, and values after `password:`, `api_key=`, `cvv`, and similar. |
| `PERSON_NAME` | `[PERSON_NAME_1]` | Rules + a small name list (`src/detectors/personName.js`) | Names after a title or label (`Dr`, `Smt`, `patient`, `name:`, `S/o`), and common Indian names. **It misses uncommon names without such a cue.** |
| `ADDRESS` (and more names) | `[ADDRESS_1]` | Local AI model (`src/names.js`) | **Off by default.** See [Names and Addresses](#names-and-addresses). |

One value gets one placeholder, however it is written: `+91 98765 43210` and `9876543210` both become `[PHONE_1]`. When two matches overlap, the whole stretch is masked.

### Names and Addresses

Rules find names after a title or label, and common Indian names, without any setup. They work for names in Latin letters, and they leave city, medicine and month names alone. A family name on its own (`call Sharma`) stays visible unless the full name is also in the text.

For other names and for addresses, PII Shield can also ask a model that runs on your own computer with [Ollama](https://ollama.com). It is free and needs no key:

```bash
NAME_MODEL=gemma4:e2b-it-q4_K_M npm start
```

- The local model reads the **unmasked** text. PII Shield refuses a `NAME_MODEL_URL` on another computer and Ollama `-cloud` models.
- If the local model fails, the request gets `503` and nothing is sent.
- It adds time to every request: about 1 second per 1,000 characters on the computer used for testing, plus a few seconds for the first request.
- **A model can overlook a name**, and text written to trick it can make it do so. Do not treat this as a guarantee.

## Settings

Copy `.env.example` to `.env` to change a setting, then restart. Every setting is optional.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Listening port (host is hardcoded to `127.0.0.1`) |
| `UPSTREAM_URL` | `https://api.openai.com` | Base `http:` or `https:` URL for the OpenAI-compatible upstream |
| `MAX_BODY_SIZE` | `1mb` | Maximum JSON body size (positive bytes or `b`/`kb`/`mb`) |
| `UPSTREAM_TIMEOUT_MS` | `30000` | Time limit for the upstream reply, in milliseconds; for a stream, the longest allowed silence |
| `ALLOWED_HOSTS` | empty | Extra host names that may call the proxy, separated by commas (for example `host.docker.internal`) |
| `DISABLED_TYPES` | empty | Data types that are not masked, separated by commas |
| `NAME_MODEL` | empty | Local Ollama model that finds addresses and more names; empty means rules only |
| `NAME_MODEL_URL` | `http://127.0.0.1:11434` | Address of Ollama; must be on this computer |
| `NAME_MODEL_TIMEOUT_MS` | `60000` | Time limit for the local name model, in milliseconds |
| `EVIDENCE_LOG` | `off` | `on` turns the [evidence log](#evidence-log) on; off means no file is created |
| `EVIDENCE_DIR` | `./evidence` | Folder for the monthly evidence files |
| `EVIDENCE_RETENTION_DAYS` | `365` | Older lines are deleted at start and once a day |
| `ORG_NAME` | empty | Name at the top of the printable report |
| `EXPLAIN_PLACEHOLDERS` | `true` | Set to `false` to stop adding the system note about placeholders |

To keep a type readable, list it in `DISABLED_TYPES`, for example `DISABLED_TYPES=PHONE,IP_ADDRESS`. A wrong type name stops the start with an error.

## Evidence log

Records for your DPDP files. This shows what PII Shield hid. It is not a legal certificate.

```bash
EVIDENCE_LOG=on ORG_NAME="Asha Clinic" npm start
```

Each proxied request then adds one line to `evidence/YYYY-MM.jsonl`:

```json
{"v":1,"at":"2026-12-30T10:42:07.120Z","id":"ev_...","route":"chat.completions","model":"gpt-4o-mini","desk":"front-desk","stream":false,"masked":{"AADHAAR":1,"ABHA_NUMBER":1},"total":2,"outcome":"sent","status":200,"ms":812}
```

- **It never stores** the message, the answer, a hidden value, a part or a hash of a value, the list of placeholders, API keys, or IP addresses.
- **See it** in the Evidence tab of the playground, as a CSV file, or as a printable report.
- **Tell desks apart** with an optional `X-PII-Shield-Desk: front-desk` header: 1 to 32 characters of `a-z`, `0-9` and `-`. Use a desk or a role, never a person's name. PII Shield drops labels that look like private data, but it cannot recognise a name.
- **A full disk does not stop your work.** If a line cannot be written, the request still goes through, the reply carries `X-PII-Shield-Evidence: failed`, and the Evidence tab counts the failure.
- Checks in the playground are not logged. Days and months follow UTC.

`npm run demo:clinic` shows the round trip of a made-up clinic letter and its evidence line, with a pretend model and no network.

## Playground

![The PII Shield playground on a grainy sunset gradient](docs/playground-hero.png)

Write or paste a prompt and see exactly what a model would receive. Click a type to pick out its placeholders, switch types off, and follow the four-step setup guide at the end of the page to get the settings for your own app.

The [live demo](https://alshadnjr.github.io/pii-shield/) runs the same masking code inside your browser and sends nothing. The local playground loads nothing from other sites and stores nothing in the browser.

## How it works

```mermaid
sequenceDiagram
    participant A as Your app
    participant P as PII Shield (127.0.0.1)
    participant M as AI model
    A->>P: Prompt with real values
    Note over P: Check the request, mask private values
    P->>M: Prompt with placeholders only
    M-->>P: Reply with placeholders
    Note over P: Put the real values back, forget the list
    P-->>A: Reply with real values
```

## Limitations

- **Pattern-based only:** Only the types in the table above are detected. **Uncommon person names and all street addresses pass through unmasked unless you turn on `NAME_MODEL`, and even then some can be missed.**
- **Possible false positives and false negatives:** Mistyped numbers failing Verhoeff (Aadhaar) or Luhn (credit card) checksums, obfuscated values (`a l i c e @ ...`), a passport or bank account number without a label, or non-standard formats can pass through unmasked, while other text that fits a pattern can be masked.
- **The model cannot see inside a placeholder:** It cannot answer questions about the hidden characters, such as the domain of an email address.
- **Unsupported OpenAI features:** Tool/function calling and audio/image content parts are rejected (`400`). `/v1/responses` and `/v1/embeddings` do not exist (`404`).
- **The evidence log counts only what was found.** It cannot show what was missed, anyone with access to the computer can edit its files, and it is not a legal certificate.
- **Not a compliance guarantee and not security-audited:** This is a learning prototype that has not undergone a third-party security audit and does not provide any regulatory or compliance guarantee for **GDPR**, **HIPAA**, **PCI-DSS**, or **India DPDP**.

See [how it compares with Presidio, LLM Guard, and other tools](docs/COMPARISON.md).

## Development

```bash
npm run lint       # code style
npm run typecheck  # types in JSDoc comments
npm test           # detectors, masking, proxy, and server
npm run build      # playground in web/dist/
```

The browser tests need Chromium once:

```bash
npx playwright install chromium
npm run build && npm run build:demo
npm run e2e
```

To work on the playground with hot reload, run `npm start` in one terminal and `npm --workspace=web run dev` in another, then open http://127.0.0.1:5173.

<details>
<summary>Project structure</summary>

```text
pii-shield/
├── .github/workflows/ci.yml   # GitHub Actions CI workflow (lint, typecheck, test, build)
├── .env.example               # Runtime environment template
├── CHANGELOG.md               # What changed in each version
├── DESIGN.md                  # Colours, type, layout, and motion rules
├── REPORT.md                  # UX laws, contrast measurements, verification results & gaps
├── SECURITY.md                # Supported versions and private vulnerability reporting policy
├── docs/
│   ├── API.md                 # Endpoints, fields, and status codes
│   ├── SECURITY-MODEL.md      # Each privacy promise and the test that proves it
│   ├── COMPARISON.md          # Other PII masking tools
│   └── *.svg, *.png           # Logo and screenshots (made-up data)
├── extension/                 # Chrome extension for the ChatGPT and Gemini websites
├── e2e/                       # Playwright E2E suites (1440x900 & 390x844, Light/Dark, a11y) and the demo video
├── scripts/                   # Offline demos with a pretend model (npm run demo, npm run demo:clinic)
├── src/
│   ├── detectors/             # one file per type, labelled identifiers, normalize (look-alike characters) + index
│   ├── evidence.js            # Evidence log: counts and types only, retention, totals, CSV
│   ├── evidenceReport.js      # Printable evidence report
│   ├── mask.js                # Request allowlist validation, masking Map, single-pass restore
│   ├── names.js               # Optional local model that finds names and addresses
│   ├── preview.js             # Playground preview, shared by the server and the browser-only demo
│   ├── stream.js              # Event stream reading and restoring
│   └── server.js              # Hardcoded 127.0.0.1 Express proxy, /api/preview, static server
├── test/                      # Vitest unit & integration suites (synthetic data only)
└── web/                       # React + Vite local playground (self-hosted fonts & icons)
```

</details>

## Roadmap

- [ ] Tool and function calling with masked arguments
- [ ] Your own patterns from a local file
- [ ] Browser tests in CI

## Contributing

[Issues](https://github.com/alshadnjr/pii-shield/issues) and pull requests are welcome. Use **made-up data only** in code, tests, and screenshots, and keep the four checks above passing.

Found a security or privacy problem? Please [report it privately](https://github.com/alshadnjr/pii-shield/security/advisories/new), not in a public issue. [SECURITY.md](SECURITY.md) has the details.

## License

[MIT](LICENSE) © 2026 Alshadh
