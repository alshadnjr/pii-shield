import { applySpans, createSession } from './session.js';
import { editableOf, editablesNear, insertText, readEditable, replaceSpans } from './editor.js';
import { createNotice } from './notice.js';
import { addToRecord } from './record.js';
import { createReveal } from './reveal.js';
import { SITES, chatIdOf } from './sites.js';

/**
 * @typedef {import('./editor.js').Editable} Editable
 * @typedef {import('./session.js').Session} Session
 */

const site = location.hostname;
const MAX_ROUNDS = 5;
// A new chat gets its address shortly after the first message
const NEW_CHAT_MS = 15_000;

// Protected until the setting is read, so a fast first message is not missed
let isPaused = false;
let isBusy = false;
/** True while an event that was already checked is sent to the page again. */
let isReplaying = false;
let showsRealValues = false;

/** @type {Map<string, Session>} the placeholders of each chat, in the memory of this tab only */
const sessions = new Map();
let chatId = chatIdOf(location.pathname);
let lastSent = 0;

const reveal = createReveal(SITES[site]?.replies ?? 'main');
const notice = createNotice({
  onToggle(isOn) {
    showsRealValues = isOn;
    renderReplies();
  },
});

/** Each chat has its own placeholders, so [PHONE_1] of one chat never shows the number of another. */
function currentSession() {
  const id = chatIdOf(location.pathname);
  if (id !== chatId) {
    const isNewChat = chatId === '' || chatId.startsWith('WEB:');
    const previous = sessions.get(chatId);
    if (isNewChat) sessions.delete(chatId);
    if (isNewChat && previous && !sessions.has(id) && Date.now() - lastSent < NEW_CHAT_MS) {
      sessions.set(id, previous);
    }
    chatId = id;
  }
  let session = sessions.get(id);
  if (!session) {
    session = createSession();
    sessions.set(id, session);
  }
  return session;
}

function renderReplies() {
  reveal.render(showsRealValues && !isPaused ? currentSession().restore : null);
}

/** @param {string} text */
const findSpans = (text) => currentSession().hide(text, () => document.body.textContent ?? '');

/** @param {Editable} editable */
const hasPrivateData = (editable) => findSpans(readEditable(editable).text).length > 0;

/** @param {Editable[]} editables */
function noteSending(editables) {
  const session = currentSession();
  const hasPlaceholder = (/** @type {Editable} */ editable) =>
    Object.keys(session.count(readEditable(editable).text)).length > 0;
  if (editables.some(hasPlaceholder)) lastSent = Date.now();
}

/** @param {import('./session.js').Counts} counts */
function report(counts) {
  notice.showHidden(counts);
  // One lock for all tabs of the site, so no count is lost. A full disk must not stop the message.
  navigator.locks
    .request('pii-shield-record', () => addToRecord(chrome.storage.local, site, counts))
    .catch(() => console.warn('PII Shield could not save its counts.'));
}

/**
 * Replaces every value in a text box, and checks again after the site's editor has settled.
 * @param {Editable} editable
 * @returns {Promise<boolean>} false when something private is still there
 */
async function hideIn(editable) {
  const session = currentSession();
  const before = session.count(readEditable(editable).text);
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const { text, pieces } = readEditable(editable);
    const spans = findSpans(text);
    if (spans.length === 0) {
      const counts = session.count(text);
      for (const [type, count] of Object.entries(before)) {
        const key = /** @type {keyof typeof counts} */ (type);
        counts[key] = (counts[key] ?? 0) - count;
        if (counts[key] <= 0) delete counts[key];
      }
      if (Object.keys(counts).length > 0) report(counts);
      return true;
    }
    replaceSpans(editable, pieces, spans);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return false;
}

/** @param {Event} event */
function stop(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * Holds an event that may send a message, hides the private data, and then lets the event happen.
 * If the data cannot be hidden, nothing is sent.
 * @param {Event} event
 * @param {Editable[]} editables
 * @param {() => void} replay
 */
async function guard(event, editables, replay) {
  if (isBusy) {
    stop(event);
    return;
  }
  const unsafe = editables.filter(hasPrivateData);
  if (unsafe.length === 0) {
    noteSending(editables);
    return;
  }
  stop(event);
  isBusy = true;
  try {
    for (const editable of unsafe) await hideIn(editable);
    if (editables.some(hasPrivateData)) {
      notice.showBlocked();
      return;
    }
    noteSending(editables);
    isReplaying = true;
    replay();
  } finally {
    isReplaying = false;
    isBusy = false;
  }
}

/**
 * @template {Event} T
 * @param {string} type
 * @param {(event: T) => void} listener
 */
function listen(type, listener) {
  // On the window and before the page's own scripts, so nothing on the page hears the event first
  window.addEventListener(
    type,
    (event) => {
      if (!isPaused && !isReplaying) listener(/** @type {T} */ (event));
    },
    { capture: true }
  );
}

listen('keydown', (/** @type {KeyboardEvent} */ event) => {
  // While a word is being composed (Hindi, Tamil, ...), Enter only picks the word
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  const target = event.composedPath()[0];
  const editable = editableOf(target);
  if (!editable) return;
  const { key, code, keyCode, ctrlKey, metaKey, altKey } = event;
  void guard(event, [editable], () => {
    const again = { key, code, keyCode, which: keyCode, ctrlKey, metaKey, altKey, bubbles: true, cancelable: true, composed: true };
    (target instanceof Element && target.isConnected ? target : editable).dispatchEvent(new KeyboardEvent('keydown', again));
  });
});

listen('click', (/** @type {MouseEvent} */ event) => {
  const target = event.composedPath()[0];
  const button = target instanceof Element ? target.closest('button, [role="button"], [type="submit"]') : null;
  if (!(button instanceof HTMLElement)) return;
  void guard(event, editablesNear(button), () => button.click());
});

listen('submit', (/** @type {SubmitEvent} */ event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const editables = [...form.elements, ...form.querySelectorAll('[contenteditable]')].flatMap((item) => editableOf(item) ?? []);
  void guard(event, [...new Set(editables)], () => form.requestSubmit());
});

// Sites may turn a long pasted text into a file, or save a draft, before anything is sent
listen('paste', (/** @type {ClipboardEvent} */ event) => {
  const target = event.composedPath()[0];
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (!editableOf(target) || !(target instanceof Element)) return;
  const session = currentSession();
  const spans = findSpans(text);
  if (spans.length === 0) return;
  stop(event);
  const hidden = applySpans(text, spans);
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', hidden);
  const again = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true, composed: true });
  isReplaying = true;
  // The site's editor takes the event and cancels it; a plain text box does not
  if (target.dispatchEvent(again)) insertText(hidden);
  isReplaying = false;
  report(session.count(hidden));
});

async function readPause() {
  const stored = await chrome.storage.local.get('paused');
  isPaused = stored.paused?.[site] === true;
  renderReplies();
}
chrome.storage.onChanged.addListener(readPause);
void readPause();

// New reply text arrives piece by piece
let isWaiting = false;
new MutationObserver(() => {
  if (isWaiting) return;
  isWaiting = true;
  setTimeout(() => {
    isWaiting = false;
    currentSession();
    if (showsRealValues) renderReplies();
  }, 100);
}).observe(document, { childList: true, characterData: true, subtree: true });
