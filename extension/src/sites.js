/**
 * The two sites. ChatGPT marks its replies in another way when nobody is signed in. Only the reply selectors depend on the site's own page code; hiding does not.
 * @type {Record<string, { name: string, replies: string }>}
 */
export const SITES = {
  'chatgpt.com': { name: 'ChatGPT', replies: '[data-message-author-role="assistant"], [data-message-role="assistant"]' },
  'gemini.google.com': { name: 'Gemini', replies: 'message-content, .model-response-text' },
};

/**
 * @param {string} pathname
 * @returns {string} the chat's id, or empty for a new chat that has none yet
 */
export const chatIdOf = (pathname) => /\/(?:c|uc|app|gem\/[^/]+)\/([\w:-]+)/.exec(pathname)?.[1] ?? '';
