# Changelog

## Unreleased

### Added

- A Chrome extension that hides private data before a message is sent on the ChatGPT and Gemini websites. Tested on the live sites with made-up data while signed out, not while signed in.
- Person names are found without a model: after a title or label ("Smt", "patient", "name:", "S/o"), and from a small list of common Indian names. This makes 19 types that work by default. `DISABLED_TYPES=PERSON_NAME` turns it off.

## 0.4.0 (2026-12-30)

### Added

- ABHA numbers and ABHA addresses (Indian health IDs) are hidden, which makes 18 data types.
- An optional evidence log (`EVIDENCE_LOG=on`): counts and types only, never a message or a value. Records for your DPDP files, not a legal certificate.
- An Evidence tab in the playground, a CSV file, and a printable report for each month.
- An optional `X-PII-Shield-Desk` header that tells desks apart in the evidence log.
- A made-up clinic letter in the playground, `npm run demo:clinic`, and a demo video in `docs/demo/`.

### Changed

- The playground uses everyday words, such as "Your message" and "What the AI sees".

## 0.3.0 (2026-12-29)

### Added

- A logo, and a new playground design: Vibrant Sunset colours on a grainy gradient.
- Count chips that pick out one type of placeholder.
- A four-step setup guide that writes the settings for your own app.

### Changed

- The README is shorter. The API reference, security model, and comparison moved to `docs/`.

## 0.2.0 (2026-12-28)

### Added

- Streaming replies (`stream: true`) and the model list (`GET /v1/models`), so more chat apps can connect.
- Optional masking of person names and addresses with a model on your own computer (`NAME_MODEL`).
- An on/off setting for each data type (`DISABLED_TYPES`), with switches in the playground.
- New data types: UPI, GSTIN, IFSC, bank account, passport, voter ID, driving licence, birth date, SSN, IP address, and secrets.
- A demo build that masks text fully inside the browser.
- `ALLOWED_HOSTS` and `EXPLAIN_PLACEHOLDERS` settings.

### Fixed

- Cards next to an expiry date or CVV, lowercase PAN, and many phone and email forms were not masked.
- Text copied from PDF, Word, or web pages could hide private data from the detectors.
- Placeholders that the model changed a little were not restored.
- A model that stopped half way through a reply could block a request forever.

### Changed

- Requests with a foreign `Host` or `Origin` header get `403`.
- One value written in two ways gets one placeholder.

## 0.1.0

- First version: local proxy, five detectors, and the playground.
