/**
 * @typedef {import('./components/InspectionResults.jsx').PreviewResponseData} PreviewResponseData
 * @typedef {{ types: string[], disabledTypes: string[], findsNames: boolean }} Settings
 */

/** The public demo has no server: the same masking code runs inside the browser. */
export const IS_DEMO = import.meta.env.MODE === 'demo';

/** @returns {Promise<Settings>} */
export async function loadSettings() {
  if (IS_DEMO) {
    const { PII_TYPES } = await import('../../src/detectors/index.js');
    return { types: PII_TYPES, disabledTypes: [], findsNames: false };
  }
  const response = await fetch('/api/settings');
  if (!response.ok) throw new Error('Settings are not available.');
  return response.json();
}

/**
 * @param {string} prompt
 * @param {string[] | undefined} disabledTypes undefined means the server's own setting
 * @returns {Promise<PreviewResponseData>}
 */
export async function inspectPrompt(prompt, disabledTypes) {
  if (IS_DEMO) {
    const { buildPreview } = await import('../../src/preview.js');
    return buildPreview(prompt, {
      disabledTypes: /** @type {import('../../src/detectors/index.js').PiiType[]} */ (disabledTypes),
    });
  }

  let response;
  try {
    response = await fetch('/api/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, disabledTypes }),
    });
  } catch {
    throw new Error('Could not reach the local preview server on 127.0.0.1.');
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error(payload?.error?.message ?? 'Preview inspection failed.');
  }
  return payload;
}
