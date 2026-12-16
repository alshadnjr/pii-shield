# PII Shield Engineering & Verification Report

Date: 2026-12-16
Branch: `feat/playground`

## 1. UX Laws Applied (`DESIGN.md`)

- **Fitts's Law & Touch Targets:** All interactive controls (`Inspect & Mask`, `Load sample data`, `Clear`, `Privacy notice`, Light/Dark toggle, `<summary>`, and modal `Close`) maintain `min-height >= 44px` and `min-width >= 44px`. Verified via Playwright bounding-box checks (`smallTargets: []`) at both `1440x900` and `390x844`.
- **Hick's Law:** Single-screen workbench focused on one primary task (`Inspect & Mask`), using progressive disclosure for raw JSON payload details (`<details>`) and Draft Terms & Privacy (`PrivacyNoticeDialog`).
- **Miller's Law:** Information chunked cleanly into one composer block, one 6-cell counts bar (`TOTAL`, `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, `CREDIT_CARD`), one 2-column diff pair (`Original` and `What the model receives`), and one full-width `Simulated reply` (`Masked upstream reply` and `Restored reply to caller`).
- **Doherty Threshold:** `/api/preview` runs in memory on localhost in `< 150ms` end-to-end (`124ms` observed in Playwright); explicit skeleton states render immediately under `aria-busy="true"` for slower responses.
- **Postel's Law:** Accepts multi-line messy text and leading/trailing spaces cleanly; fails closed with actionable inline error alerts without wiping caller drafts.
- **Jakob's Law:** Familiar top-bar structure (`brand left`, `utilities right`), explicit `<label htmlFor>`, `Ctrl+Enter` / `Cmd+Enter` submit, and `Escape` modal dismissal returning focus to the trigger control.
- **Frequency of Use:** `Inspect & Mask` and `Load sample data` sit directly beneath the textarea, while secondary controls (`Clear`, `Privacy notice`, theme switch) stay quiet.

## 2. Motion & Surface Choices

- **Functional motion only:** Subtle `150ms cubic-bezier(0.4, 0, 0.2, 1)` transitions limited to input focus borders and result pane opacity. Theme swaps apply tokens instantaneously to prevent mismatched mid-transition button/header colors.
- **Pose-to-pose states:** Explicit empty, loading skeleton, populated, and error states designed and tested.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` collapses transitions and animations to `0.01ms` (verified in Playwright with `reducedMotion: 'reduce'`).
- **Compliance with `NEVER USE`:** Audited all CSS/JSX: zero gradients, zero `box-shadow`, zero pure white `#FFFFFF` (canvas is `#F6F6F3` / `#131413`), zero Lucide icons (`@phosphor-icons/react` only), zero emojis, zero em dashes, zero rainbow chips, corners strictly `2px`/`4px`.

## 3. Measured Contrast Ratios (Playwright Computed Check)

Every element passed WCAG 2.1 AA (`>= 4.5:1`) in both Light and Dark modes across `1440x900` and `390x844`:

| Element | Light Mode (`#F6F6F3`) | Dark Mode (`#131413`) |
| --- | --- | --- |
| Body text (`.mono-block`) | `16.96:1` | `13.21:1` |
| Muted text (`.composer-hint`) | `7.43:1` | `6.55:1` |
| Accent button (`.btn-primary`) | `5.93:1` | `5.40:1` |
| Regular button (`.btn`) | `15.47:1` | `14.46:1` |
| Quiet button (`.btn-quiet`) | `16.49:1` | `15.74:1` |

## 4. Verification Results

- **Lint (`npm run lint`):** Pass (0 errors, 0 warnings across `src/`, `scripts/`, `test/`, `e2e/`, `web/src/`).
- **Typecheck (`npm run typecheck`):** Pass (`tsc -p tsconfig.json && tsc -p web/tsconfig.json`, strict JS/JSDoc checking with zero TS rewrite).
- **Unit & Integration Tests (`npm test`):** Pass (`3` test files, `29` tests across detectors, masking/isolation, `/v1/chat/completions`, `/api/preview`, streaming byte-limit abort, hardcoded `127.0.0.1`, static path traversal rejection, and non-API fallback).
- **Build (`npm run build`):** Pass (`node --check` + `vite build`: `web/dist/index.html` `0.40 kB`, CSS `21.90 kB`, JS `250.42 kB` / `76.71 kB` gzipped).
- **Playwright E2E (`npm run e2e` with local cached Chromium):** Pass (`5/5` specs covering `1440x900` + `390x844` Light/Dark, keyboard navigation, `Escape` focus return, `prefers-reduced-motion`, skeleton/populated/error states, zero external requests, zero `localStorage`/`sessionStorage`, zero horizontal overflow, `>= 44x44px` hit areas, and contrast ratios).
- **Static Audits:**
  - `grep` across `web/src/` found zero `box-shadow`, `gradient`, `#fff`/`#ffffff`, color `white`, or `http(s)://` URLs.
  - `grep` across `web/dist/` found only bundled React SVG/MathML/XML namespace string literals and React error doc strings; zero remote assets or font links.

## 5. Installed Skills

All 8 skills are installed locally under `.agents/skills/` (gitignored) at exact inspected commit SHAs, documented in [`docs/SKILLS.md`](docs/SKILLS.md). Zero skill install hooks or scripts were executed.

## 6. Unverified / Known Gaps

- **GitHub Actions CI & Playwright E2E:** `.github/workflows/ci.yml` had not run on GitHub prior to opening Draft PR `#1` on `feat/playground`. The first real GitHub Actions CI run completed cleanly after opening PR `#1` (run [`49845052112`](https://github.com/alshadnjr/pii-shield/actions/runs/49845052112), `pull_request`, `conclusion: success`, Node `22.24.0`, running `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`), and subsequent pushes re-trigger CI on `feat/playground`. `npm run e2e` remains excluded from GitHub Actions to avoid unpinned Chromium downloads and must be run locally after `npx playwright install chromium`.
- **Live upstream LLM calls untested:** `POST /v1/chat/completions` was tested only against an ephemeral local mock HTTP server (`127.0.0.1`), not against live `api.openai.com` with a real API key.
- **Comparison table cells marked `unverified`:**
  - **Microsoft Presidio:** Default built-in street-address coverage across locales was not checked directly in source files (`unverified`).
  - **Protect AI LLM Guard:** Built-in street-address detection coverage and whether current releases provide an OpenAI `/v1/chat/completions` wrapper route outside `llm_guard_api` `/analyze/*` & `/scan/*` were not confirmed from source (`unverified`).
  - **Google Cloud Sensitive Data Protection:** Managed inspect/transform billing was confirmed at [official pricing](https://cloud.google.com/sensitive-data-protection/pricing), while full current free-tier and volume pricing-tier schedules were not verified line-by-line (`unverified`).
- **Functional & audit gaps:** PII Shield detects 5 regex/checksum entity types only (names and street addresses pass through unmasked), rejects `stream: true` and `tools`, misses numbers failing Verhoeff/Luhn checksums or obfuscated formatting, and has not undergone a third-party security audit.
