import { MaskError, maskRequestPayload } from './mask.js';

const PREVIEW_MODEL = 'gpt-4o-mini';

/**
 * Masks one prompt and simulates a reply, without any network call. Runs in Node and in browsers.
 * @param {string} prompt
 * @param {import('./mask.js').MaskOptions} [options]
 */
export function buildPreview(prompt, options = {}) {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new MaskError('Invalid "prompt" field; expected non-empty string.', 400);
  }
  const { maskedBody, restoreText, countsByType, totalMasked, placeholders } = maskRequestPayload(
    { model: PREVIEW_MODEL, messages: [{ role: 'user', content: prompt }] },
    { explainPlaceholders: true, ...options }
  );
  const masked =
    placeholders.length > 0
      ? `Processed request locally with placeholders: ${placeholders.join(', ')}.`
      : 'Nothing was masked. PII Shield can miss private data, so check the text yourself.';

  return {
    original: prompt,
    // The user turn is last: a system note about placeholders may stand before it
    maskedPrompt: maskedBody.messages.at(-1).content,
    upstreamPayload: maskedBody,
    simulatedReply: { masked, restored: restoreText(masked) },
    countsByType,
    totalMasked,
    placeholders,
  };
}
