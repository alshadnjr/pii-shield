# PII Shield 0.4.0: verification report

Date: 2026-12-30 (India time). Branch: `feat/dpdp-evidence`. Checked commit: `3c905e4`; only this file changed after it.

## What was built

ABHA number and address detection, an optional evidence log (counts and types only) with a CSV file and a printable report, an Evidence tab in the playground, a made-up clinic letter, `npm run demo:clinic`, and a demo video. The per-desk label (`X-PII-Shield-Desk`) is included.

## Checks

Run on Linux with Node.js v22.24.0 and Chromium.

| Check | Result |
| --- | --- |
| `npm run lint` | Pass |
| `npm run typecheck` | Pass |
| `npm test` | Pass: 166 of 166 tests in 8 files (126 before this work) |
| `npm run build`, `npm run build:demo` | Pass |
| `npm run e2e` | Pass: 15 of 15 (9 before this work) |
| `npm run demo`, `npm run demo:clinic` | Both print the full round trip |
| `playwright.demo.config.js` | Pass: a 77 second video and 7 stills in `docs/demo/` |

- **No values in the log:** `test/evidence.test.js` sends a letter with 19 made-up values in five ways (answered, streamed, refused, and private data in the model name twice), with a phone number as the desk label. It then searches the file for every word and every run of 4 digits. To prove that the test can fail, the desk filter was removed for a moment: the test failed, and it passed again once the filter was back.
- **Evidence tab:** checked at 1440x900 and 390x844, light and dark, for text contrast of at least 4.5:1, controls of at least 44x44 px, keyboard use, sideways overflow, console errors, and requests to other sites.
- **One existing test line changed:** the playground test expected "16 of 16" data type switches. There are 18 now.

## Design

No existing style, colour, font, or hero element changed, and `DESIGN.md` is untouched. `app.css` gained 47 lines for the tabs, the table and the month picker, and lost none. The tabs sit in the results panel, so the keyboard order at the top of the page is the same. One sentence each in the privacy notice and in "What it finds" was updated, because the old text was no longer complete.

## Assumptions

- **ABHA grouping:** 2-4-4-4 (`91-1234-5678-9012`) is an assumption. The [ABDM integration notes](https://kiranma72.github.io/abdm-docs/2-milestone1/abha-number/default-abha-address/index.html) give 14 digits, but no grouping and no check digit. So no checksum is applied, and a 14-digit number without a label or this grouping is not found.
- **ABHA address endings:** `@abdm` and `@sbx` are on the same page. The older `@ndhm` comes from the build specification and was not confirmed.
- **Two digits before an Aadhaar number:** `34 2345 6789 0124` looks like an ABHA number. It is still hidden, but it is counted as an ABHA number.

## Not tested

- A real AI provider. Every reply came from a pretend model.
- Names with a real local model in this round. `NAME_MODEL` was off, so **the patient's name stays visible to the AI in the demo video**.
- Windows, macOS, Firefox, and Safari. File permissions (`0700`, `0600`) do not work the same way on Windows.
- A real clinic workflow, and months with very many requests: a month is read into memory as a whole.

## Known limits

- The evidence log is not a legal certificate, has had no outside review, and does not make a business compliant with any law.
- It counts what was found and cannot show what was missed. Anyone with access to the computer can edit the files.
- A person's name typed as a desk label or model name cannot be recognised and would be stored.
- If the log stops working during a streamed reply, the failure is counted, but the reply's header can no longer say so.
- PII Shield protects apps that call an API. It does not protect text typed into the ChatGPT website.
- For the video, the evidence rows came from eight made-up requests sent through the proxy just before the recording. Checks in the playground are never logged.
- The two playground screenshots in the README are from 0.3.0 and do not show the new tabs.
- Playwright 1.66 needs its own video tool to record. Here the system's ffmpeg was used instead, and the video was compressed again from 10.9 MB to 2.8 MB.
