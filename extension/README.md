# PII Shield browser extension

Hides the private data it finds in your message before ChatGPT or Gemini gets it. For Chrome 120 or newer (Manifest V3).

> [!WARNING]
> It worked on the live ChatGPT and Gemini sites on 30 December 2026 with made-up data, while signed out. It has not been tested while signed in, where the pages can differ. It can miss private data. Try it with made-up data first, and look at your sent message: it must show placeholders.

## Install

```bash
npm install
npm run build:extension
```

Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and pick the `extension/dist` folder. Then reload any open ChatGPT or Gemini tab.

## What it does

- **Hides before sending.** When you press Enter, click a button next to the text box, or paste, each value it finds becomes a placeholder such as `[AADHAAR_1]`. If a value cannot be replaced, nothing is sent.
- **Tells you what it hid.** A small card lists types and counts, never the values.
- **Shows real values on screen only.** The switch on the card restores the AI's reply for your eyes. The page itself keeps the placeholders, so the site's own scripts cannot read the real values there.
- **Can be paused** for each site in the popup.
- **Keeps a monthly record.** Records for your DPDP files: counts and types only. Months older than a year are deleted.

The detection code is the same as in the proxy (`src/detectors/`). It is bundled, not copied.

## Permissions

| Permission | Reason |
| --- | --- |
| `storage` | Keeps the monthly counts and your pause setting on this computer (`chrome.storage.local`) |
| Runs on `https://chatgpt.com/*` | To hide data in your message and restore the reply on ChatGPT |
| Runs on `https://gemini.google.com/*` | The same on Gemini |

It asks for nothing else: no tabs, no history, no other site. It makes no network calls.

## What is stored, and what is not

- **Stored:** one entry per month and site, such as `"record:2026-12:chatgpt.com": {"PHONE": 3, "AADHAAR": 1}`, and which sites are paused.
- **Never stored:** a message, a reply, a value, a part or a hash of a value, or the list that links placeholders to values. That list lives in the tab's memory and is gone when you reload or close the tab. Old replies then keep their placeholders.

A value is counted when it is hidden, also if you delete the message afterwards.

## Limits

- **Text you type can leave before you press Send.** If a site saves drafts or sends text while you type, the extension does not stop that. Pasted text is hidden at once.
- Files, images and voice are not checked. Neither are single-line fields, such as the name of a chat.
- It covers the ChatGPT and Gemini websites in Chrome, not their phone or desktop apps.
- It finds what [the detectors find](../README.md#what-it-finds). Uncommon names without a cue and street addresses stay visible.
- A site can change its page at any time and break the extension. "Show real values" depends most on the page (`src/sites.js`).
