# PII Shield Playground Design Document

## 1. Purpose & Scope

Build a local-first web playground in `web/` for PII Shield so developers can paste sample or messy text, click **Try an example** (synthetic fake identifiers only), inspect what PII Shield masks via `POST /api/preview`, see what an upstream model would receive, and verify the restored reply offline with zero API keys and zero external network calls.

## 2. Reference Study (Hierarchy & Spacing)

Studied three developer tools strictly for layout hierarchy, information density, and spacing discipline (zero copied branding, assets, or layouts):

1. **Stripe Workbench / API Inspector:** Clear separation between raw input, inspected payload, and structured diagnostics using `1px` hairline borders and monochrome framing.
2. **Linear:** Off-white and charcoal surface steps, calm typography, `tabular-nums` alignment for counts, and distraction-free focus states.
3. **Raycast:** Keyboard-first submission (`Ctrl/Cmd + Enter`), grouped compact action bars, and predictable hit targets.

## 3. Visual Tokens

**Idea:** private data disappears into grain. The hero sits on a grainy sunset gradient; everything people read or work with sits on a calm, plain surface.

- **Palette, Vibrant Sunset:** plum `#4D3A4D` (main action, masking strip), orchid `#BE5CA9` and pink `#D59CC5` (gradient, dark theme action), blush `#EADADA` (background). All tokens are in `web/src/styles/tokens.css`.
- **Gradient:** only behind the hero and the footer, never behind small text without a contrast check on the real pixels. One small noise tile (`web/src/assets/grain.webp`) adds the grain.
- **Masking strip:** a masked value is a solid strip laid over the text. Nothing else looks like it.
- **Type:** IBM Plex Sans, with IBM Plex Mono for placeholders, counts, and code. Steps: 13, 14, 16, 20, 28, 44, and the hero title.
- **Corners:** 8px controls, 12px panes, 18px cards, round count chips.
- **Icons:** `@phosphor-icons/react`. Fonts, icons, and images are all served from this site.
- **Logo:** a shield shaped like a face with a privacy bar over the eyes. Files: `docs/logo-light.svg`, `docs/logo-dark.svg`, `web/public/favicon.svg`.

## 4. Layout & States

- **Hero:** one promise on the left, the real playground on the right. The text box is the main call to action.
- **Results:** a warning that data may be missed, count chips that filter the placeholders, then Your message, What the AI sees, and The answer. Labels use everyday words, never codes. The page scrolls to the results when they start below the first screen.
- **Story:** one sentence goes to the model and back. Then what is found, how, and what can be missed.
- **Setup guide:** one question per step, a progress bar, and one main button. The answers become the `.env` file and the code to change.
- **States:** empty, changed text, loading, ready, and error, announced with `aria-live="polite"`.
- **Privacy notice:** a dialog that keeps focus inside, closes on Escape, and gives focus back.

## 5. UX Laws Applied

- **Fitts & Touch Targets:** All interactive buttons, theme switch, and modal controls have `min-height: 44px` and `min-width: 44px`; primary action (`Inspect & Mask`) sits directly below the composer.
- **Hick's Law:** One core task per screen with progressive disclosure for Draft Terms & Privacy.
- **Miller's Law:** Information chunked into one composer, one 6-item count strip, and three inspection panes.
- **Doherty Threshold:** Local masking completes well under `400ms`; slow/throttled network triggers immediate skeleton state (`> 0ms` loading indicator).
- **Postel's Law:** Composer trims empty checks safely, accepts multi-line messy text, and returns structured JSON preview without crashing.
- **Jakob's Law:** Familiar top navigation bar, standard `<label>` bindings, `Ctrl/Cmd + Enter` submit, and `Esc` modal close.
- **Frequency of Use:** **Hide my private data** and **Try an example** sit immediately at hand; **Clear** and **Draft Terms & Privacy** sit quietly as secondary actions.

## 6. Motion Choices

- Only `transform` and `opacity` move. 150 to 260ms for actions, up to 500ms for the page opening and the logo.
- Masking strips close over private words when results arrive and as the story scrolls into view.
- Scroll motion uses CSS scroll timelines. Browsers without them show the final state.
- `prefers-reduced-motion: reduce` turns all motion off.
