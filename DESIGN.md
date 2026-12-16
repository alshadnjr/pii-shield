# PII Shield Playground Design Document

## 1. Purpose & Scope

Build a local-first web playground in `web/` for PII Shield so developers can paste sample or messy text, click **Load sample data** (synthetic fake identifiers only), inspect what PII Shield masks via `POST /api/preview`, see what an upstream model would receive, and verify the restored reply offline with zero API keys and zero external network calls.

## 2. Reference Study (Hierarchy & Spacing)

Studied three developer tools strictly for layout hierarchy, information density, and spacing discipline (zero copied branding, assets, or layouts):

1. **Stripe Workbench / API Inspector:** Clear separation between raw input, inspected payload, and structured diagnostics using `1px` hairline borders and monochrome framing.
2. **Linear:** Off-white and charcoal surface steps, calm typography, `tabular-nums` alignment for counts, and distraction-free focus states.
3. **Raycast:** Keyboard-first submission (`Ctrl/Cmd + Enter`), grouped compact action bars, and predictable hit targets.

## 3. Visual Tokens & Constraints

- **Fonts (100% self-hosted via npm `@fontsource` packages):**
  - Sans: `'IBM Plex Sans', sans-serif` (`@fontsource/ibm-plex-sans`)
  - Mono: `'IBM Plex Mono', monospace` (`@fontsource/ibm-plex-mono`)
- **Icons (100% self-hosted SVG components):**
  - `@phosphor-icons/react` (no Lucide icons, no emojis, no remote icon fonts).
- **Light Theme (Warm Off-White):**
  - `--bg-canvas`: `#F6F6F3` (never `#FFFFFF`)
  - `--bg-surface`: `#EFEFEA`
  - `--bg-elevated`: `#FAF9F6`
  - `--border-hairline`: `#D4D5CD`
  - `--text-primary`: `#161816`
  - `--text-secondary`: `#50534C`
  - `--accent`: `#1A6B52` (`--accent-hover`: `#145541`, `--accent-ink`: `#F6F6F3`)
  - `--danger`: `#9E2A2B`, `--danger-bg`: `#F7ECEC`
- **Dark Theme (Charcoal):**
  - `--bg-canvas`: `#131413`
  - `--bg-surface`: `#1B1D1B`
  - `--bg-elevated`: `#222522`
  - `--border-hairline`: `#2E322E`
  - `--text-primary`: `#EDEDEA`
  - `--text-secondary`: `#A6AAA0`
  - `--accent`: `#3E9B7D` (`--accent-hover`: `#4FB291`, `--accent-ink`: `#101613`)
  - `--danger`: `#E06C6D`, `--danger-bg`: `#2A1A1A`
- **Geometry & Surfaces:**
  - Corner radius strictly `2px` (`--radius-sm`) and `4px` (`--radius-md`).
  - Borders strictly `1px solid var(--border-hairline)`.
  - Zero drop shadows, zero gradients, zero glassmorphism, zero colored left stripes, zero rainbow category badges (all placeholder highlights and type counters share one restrained neutral/accent chip token with tabular numerals).

## 4. Layout & States

- **Header (`56px` min height):**
  - Left: `PII Shield` title and subtle `Playground` label.
  - Right: Draft `Terms & Privacy` modal trigger (`>= 44x44px`) and `Light` / `Dark` theme toggle (`>= 44x44px`, defaults to `light` or OS preference in memory only, zero `localStorage`).
- **Composer Section:**
  - Labelled prompt `<textarea>` with placeholder instructions and character count.
  - Inline control bar: **Inspect & Mask** primary action (`>= 44px`), **Load sample data** secondary action (`>= 44px`), and **Clear** action (`>= 44px`).
- **Masked Counts Bar (`Miller's Law` grouping):**
  - Single compact strip showing `Total Masked`, `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, and `CREDIT_CARD` counts in `IBM Plex Mono` (`tabular-nums`).
- **Three Inspection Panes (1 column on 390px mobile, balanced multi-column on desktop 1440px):**
  1. **Original:** Raw input string as submitted.
  2. **What the model receives:** Exact masked JSON payload that would reach `UPSTREAM_URL` (placeholders only).
  3. **Simulated reply:** Deterministic local template echoed with placeholders and restored via `restoreText` on the server, showing how original identifiers reappear for the caller without touching any upstream model.
- **Pose-to-Pose Key States (`aria-live="polite"`):**
  - **Empty:** Clear instructions prompting the user to type text or click **Load sample data**.
  - **Loading:** Skeleton blocks matching the counts bar and three panes while awaiting `/api/preview`.
  - **Populated:** Counts bar + three inspection panes rendered with crisp contrast (`>= 4.5:1`).
  - **Error:** Inline accessible error banner (preserving user draft) for empty input, oversized payload (`413`), or server unavailable.
- **Draft Terms & Privacy Dialog:**
  - Accessible modal (`role="dialog"`, `aria-modal="true"`, focus-managed, closes on `Escape` or Close button `>= 44x44px`), marked explicitly as **Draft**, stating that `/api/preview` masks inputs in localhost memory only, makes zero upstream calls, logs/stores nothing, and the playground uses zero `localStorage`, zero cookies, and zero external requests.

## 5. UX Laws Applied

- **Fitts & Touch Targets:** All interactive buttons, theme switch, and modal controls have `min-height: 44px` and `min-width: 44px`; primary action (`Inspect & Mask`) sits directly below the composer.
- **Hick's Law:** One core task per screen with progressive disclosure for Draft Terms & Privacy.
- **Miller's Law:** Information chunked into one composer, one 6-item count strip, and three inspection panes.
- **Doherty Threshold:** Local masking completes well under `400ms`; slow/throttled network triggers immediate skeleton state (`> 0ms` loading indicator).
- **Postel's Law:** Composer trims empty checks safely, accepts multi-line messy text, and returns structured JSON preview without crashing.
- **Jakob's Law:** Familiar top navigation bar, standard `<label>` bindings, `Ctrl/Cmd + Enter` submit, and `Esc` modal close.
- **Frequency of Use:** **Inspect & Mask** and **Load sample data** sit immediately at hand; **Clear** and **Draft Terms & Privacy** sit quietly as secondary actions.

## 6. Motion Choices

- Functional motion only (`150ms cubic-bezier(0.4, 0, 0.2, 1)`, never linear, never `> 300ms`).
- Subtle opacity reveal (`staging the focus`) when preview output refreshes or the dialog opens; zero scale, bounce, hover transform animations, or infinite pulsing.
- Full `@media (prefers-reduced-motion: reduce)` override collapsing transitions/animations to `0.01ms`.
