# Browser extension and Indian names: verification report

Date: 2026-12-30 (India time). Branch: `feat/browser-extension`, from `main` at `17dcc66`. Not merged, not released, not in the Chrome Web Store.
The report for 0.4.0 is in the git history of this file.

## What changed

**Indian person names** (`src/detectors/personName.js`, `nameLists.js`)
- Finds names after titles and labels (Mr, Mrs, Ms, Dr, Prof, Shri, Smt, Kumari, "patient", "name:", "son of", S/o, D/o, W/o, C/o), and common Indian given and family names from a small list. It needs no model and is on by default.
- Leaves city, state, medicine, month and company names alone.
- The optional local model works as before.
- Playground texts that said names stay visible were corrected. No style changed.

**Chrome extension** (`extension/`, Manifest V3)
- Hides values on chatgpt.com and gemini.google.com when you press Enter, click a button next to the text box, or paste. If a value cannot be replaced, nothing is sent.
- A card shows types and counts, with a "Show real values" switch. The popup has a pause for each site and the monthly counts.
- It bundles `src/detectors/` and the placeholder code of `src/mask.js`. To allow that, the numbering in `mask.js` became its own function; its behaviour is the same.
- Colours, fonts, buttons, tables, icons and logo come from `web/`.
- Permissions: `storage` and the two sites. Reasons are in `extension/README.md`.
- No runtime dependency was added.

## Live sites, 30 December 2026

Tried by hand on macOS 26.3 in Chrome for Testing 161 with a new, empty profile, signed out, with made-up names and phone numbers.

| Check | ChatGPT | Gemini |
| --- | --- | --- |
| Typed message, sent with Enter: name and phone become placeholders | Works | Works |
| Pasted message, sent with the send button | Works | Works |
| Card lists types and counts | Works | Works |
| "Show real values" restores the reply on screen | **Failed at first, works after a fix** | Works |
| The page's own text still has only placeholders | Works | Works |
| Recorded request that carried the message | Placeholders only | Placeholders only |

- **The fix:** when nobody is signed in, ChatGPT marks its replies in another way (`data-message-role`) and uses `/uc/` addresses. `extension/src/sites.js` now knows both, and a new browser test covers them.
- **Requests:** one run on each site recorded every request of the page while typing, with a 2.5 second pause, and after sending. No real value was found, also not in base64 text.
- **One open point:** in an earlier ChatGPT run, a security-token request matched the search for the name. Its text was not kept. It did not happen again in the two later runs. Four letters can match by chance in such a long token, but that is not proven, and the tokens may hold data in a form that this search cannot read.

## Checks

Run again on macOS with Node.js v26.3.0 after the fix. The demo video was recorded earlier on Linux.

| Check | Result |
| --- | --- |
| `npm run lint` | Pass |
| `npm run typecheck` | Pass (now covers `extension/` too) |
| `npm test` | Pass: 252 of 252 (166 before) |
| `npm run build` | Pass (now builds the extension too) |
| `npm run e2e` | Pass: 24 of 24 (15 before). The public demo test failed until `npm run build:demo` was run, which it needs, and then passed |
| Name cases | 40 texts with names, 36 without |
| Demo video | 42 seconds: `docs/demo/extension-demo.mp4`, recorded with `npm run demo:extension` |

- **Unpacked extension:** loaded into Chromium and tested against a local mock chat page that is served at the two real addresses. Nothing in these tests reaches the real sites.
- **Record holds no private data:** one unit test hands the record values and wrong fields, and one browser test reads all of `chrome.storage.local` after a message. When the filter was removed for a moment, the unit test failed, as it should.
- **Real values stay out of the page:** with real values shown, the test reads the page as the site's own scripts would and finds only placeholders.
- **Real editors, checked by hand, not in the repo:** typing, clicking and pasting worked with ProseMirror, Quill and a React text box.

**Three existing test lines changed**, all because names are now found: "18 of 18" switches became 19, 9 hidden values became 10, and 9 types became 10.

## Not verified

- **ChatGPT and Gemini while signed in.** Their pages can differ. The most likely part to fail is "Show real values", because it depends on how each site marks its replies (`extension/src/sites.js`).
- Long chats, a reload in the middle of a chat, and the pause switch on the live sites.
- Everyday Chrome (Chrome for Testing was used), Chrome on Windows, other browsers, and screen readers.
- Names in real clinic text. All cases are made up, so they do not give an accuracy rate.
- The local name model was not run in this round; its existing tests pass with a pretend model.

## Known limits

- In a window about 1,280 pixels wide, the card covers part of the sent message. Click its title to fold it.
- **Text can leave while you type.** If a site saves drafts or sends text before you press Send, the extension does not stop that. Pasted text is hidden at once.
- Files, images and voice are not checked.
- Uncommon names without a title or label are missed, and so are family names on their own ("call Sharma"), names in Indian scripts, and addresses.
- Some ordinary words can be hidden by mistake, for example "Pooja" as a festival. Names of public figures are hidden too.
- A full name and its first name alone get two different placeholders.
- After a reload, old replies keep their placeholders, because the list was only in memory.
- Counts are made when a value is hidden, even if the message is never sent.
- The older clinic video (`privacyshield-clinic-demo`) still shows the patient's name as visible. The code now hides it.
- This is not a legal certificate and has had no outside security review.
