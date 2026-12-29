// The elements that can hold a shadow root
const HOSTS = 'article, aside, blockquote, div, footer, h1, h2, h3, h4, h5, h6, header, p, section, span';
const LOADS_FILES = 'img, picture, video, audio, iframe, object, embed, script, link, style, svg image';
const COPIED_STYLES = [
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'text-align', 'text-decoration-line', 'vertical-align', 'white-space', 'display', 'list-style-type',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'border-collapse', 'border-spacing',
];

/**
 * Shows real values in the AI's reply without putting them into the page. Each paragraph gets a
 * closed shadow root with a restored copy. The page's own text keeps the placeholders, so the
 * site's scripts cannot read a real value there and have nothing to send.
 * @param {string} replySelector
 */
export function createReveal(replySelector) {
  /** @type {Map<Element, ShadowRoot>} */
  const shadows = new Map();

  /** @param {ShadowRoot} shadow shows the page's own content again */
  const showOriginal = (shadow) => shadow.replaceChildren(document.createElement('slot'));

  /**
   * @param {Node} node
   * @param {(text: string) => string} restore
   * @returns {Node | null}
   */
  function copyRestored(node, restore) {
    if (node instanceof Text) return document.createTextNode(restore(node.data));
    if (!(node instanceof HTMLElement) || node.matches(LOADS_FILES)) return null;
    const copy = /** @type {HTMLElement} */ (node.cloneNode(false));
    copy.removeAttribute('id');
    copy.removeAttribute('style');
    const style = getComputedStyle(node);
    for (const name of COPIED_STYLES) copy.style.setProperty(name, style.getPropertyValue(name));
    copy.append(...copyChildren(node, restore));
    return copy;
  }

  /** @param {Element} element @param {(text: string) => string} restore */
  const copyChildren = (element, restore) =>
    [...element.childNodes].flatMap((child) => copyRestored(child, restore) ?? []);

  return {
    /** @param {((text: string) => string) | null} restore null shows the placeholders again */
    render(restore) {
      for (const [host, shadow] of shadows) {
        // A copied style can only be read while the page's own content is shown
        if (host.isConnected) showOriginal(shadow);
        else shadows.delete(host);
      }
      if (!restore) return;

      /** @type {Set<Element>} */
      const hosts = new Set();
      for (const reply of document.querySelectorAll(replySelector)) {
        const walker = document.createTreeWalker(reply, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const { data } = /** @type {Text} */ (node);
          const host = restore(data) === data ? null : node.parentElement?.closest(HOSTS);
          if (host) hosts.add(host);
        }
      }
      for (const host of hosts) {
        // The copy of an outer element already holds the inner one
        if ([...hosts].some((other) => other !== host && other.contains(host))) continue;
        let shadow = shadows.get(host);
        if (!shadow) {
          if (host.shadowRoot) continue;
          shadow = host.attachShadow({ mode: 'closed' });
          shadows.set(host, shadow);
          showOriginal(shadow);
        }
        const copies = copyChildren(host, restore);
        shadow.replaceChildren(...copies);
      }
    },
  };
}
