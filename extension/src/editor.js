/**
 * @typedef {HTMLTextAreaElement | HTMLElement} Editable
 * @typedef {{ node: Text, start: number }} Piece
 */

const EDITABLE = 'textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
const BLOCKS = new Set(['P', 'DIV', 'LI', 'BR', 'PRE', 'BLOCKQUOTE', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4']);

/** @param {EventTarget | null | undefined} target @returns {Editable | null} the outermost text box around the target */
export function editableOf(target) {
  let editable = target instanceof Element ? target.closest(EDITABLE) : null;
  for (let outer = editable; outer; outer = outer.parentElement?.closest(EDITABLE) ?? null) editable = outer;
  return /** @type {Editable | null} */ (editable);
}

/**
 * Finds the text boxes that a button belongs to: those in the nearest box around it that has any.
 * It does not depend on how a site names its send button.
 * @param {Element} button
 * @returns {Editable[]}
 */
export function editablesNear(button) {
  for (let box = button.parentElement; box && box !== document.body; box = box.parentElement) {
    const found = /** @type {Editable[]} */ ([...box.querySelectorAll(EDITABLE)]);
    if (found.length > 0) return found;
  }
  return [];
}

/** @param {Editable} editable @returns {{ text: string, pieces: Piece[] }} */
export function readEditable(editable) {
  if (editable instanceof HTMLTextAreaElement) return { text: editable.value, pieces: [] };
  /** @type {Piece[]} */
  const pieces = [];
  let text = '';
  const walker = document.createTreeWalker(editable, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) {
      pieces.push({ node, start: text.length });
      text += node.data;
    } else if (BLOCKS.has(node.nodeName) && text !== '' && !text.endsWith('\n')) {
      text += '\n';
    }
  }
  return { text, pieces };
}

/**
 * Types each placeholder over its value, as the user would, so the site's own editor and its undo
 * stay in step. The last value goes first, so the earlier positions stay right.
 * @param {Editable} editable
 * @param {Piece[]} pieces
 * @param {import('./session.js').Span[]} spans
 */
export function replaceSpans(editable, pieces, spans) {
  editable.focus();
  for (const { start, end, placeholder } of [...spans].reverse()) {
    if (editable instanceof HTMLTextAreaElement) {
      editable.setSelectionRange(start, end);
    } else {
      const first = pieces.findLast((piece) => piece.start <= start);
      const last = pieces.findLast((piece) => piece.start < end);
      if (!first || !last) continue;
      getSelection()?.setBaseAndExtent(
        first.node,
        Math.min(start - first.start, first.node.length),
        last.node,
        Math.min(end - last.start, last.node.length)
      );
    }
    insertText(placeholder);
  }
}

/**
 * The old command is still the only way to type into any editor and keep its undo history.
 * @param {string} text
 */
export const insertText = (text) => document.execCommand('insertText', false, text);
