/**
 * @typedef {import('./mask.js').StreamRestorer} StreamRestorer
 */

const MAX_EVENT_LENGTH = 1024 * 1024;

/**
 * Reads the JSON objects of an OpenAI-style event stream until "[DONE]" or the end.
 * @param {AsyncIterable<Uint8Array>} body
 * @returns {AsyncGenerator<Record<string, any>>}
 */
export async function* readEventStream(body) {
  const decoder = new TextDecoder();
  let buffered = '';
  for await (const bytes of body) {
    buffered += decoder.decode(bytes, { stream: true });
    const lines = buffered.split(/\r?\n/);
    buffered = lines.pop() ?? '';
    if (buffered.length > MAX_EVENT_LENGTH) throw new Error('Event too long');
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      if (data) yield JSON.parse(data);
    }
  }
  throw new Error('Stream ended early');
}

/**
 * Turns each upstream chunk into a clean chunk with restored text.
 * Only known fields pass. Text that may be the start of a placeholder waits for the next chunk.
 * @param {() => StreamRestorer} createStreamRestorer
 * @param {(usage: unknown) => Record<string, any> | undefined} sanitizeUsage
 * @returns {{ restore: (chunk: Record<string, any>) => Record<string, any>, hasFinished: () => boolean }}
 */
export function createChunkRestorer(createStreamRestorer, sanitizeUsage) {
  /** @type {Map<string, StreamRestorer>} */
  const restorers = new Map();

  /**
   * @param {Record<string, any>} chunk
   * @returns {Record<string, any>}
   */
  function restore(chunk) {
    if (!chunk || !Array.isArray(chunk.choices)) throw new Error('Unexpected chunk');
    /** @type {Record<string, any>} */
    const out = { object: 'chat.completion.chunk' };
    if (typeof chunk.id === 'string') out.id = chunk.id;
    if (Number.isFinite(chunk.created)) out.created = chunk.created;
    if (typeof chunk.model === 'string') out.model = chunk.model;

    out.choices = chunk.choices.map((/** @type {any} */ choice, /** @type {number} */ position) => {
      const index = Number.isInteger(choice?.index) ? choice.index : position;
      const isLast = typeof choice?.finish_reason === 'string';
      /** @type {Record<string, string>} */
      const delta = {};
      if (typeof choice?.delta?.role === 'string') delta.role = choice.delta.role;

      for (const field of ['content', 'refusal']) {
        const text = choice?.delta?.[field];
        const key = `${index}:${field}`;
        let restorer = restorers.get(key);
        if (typeof text === 'string' && !restorer) {
          restorer = createStreamRestorer();
          restorers.set(key, restorer);
        }
        if (!restorer) continue;
        const ready =
          (typeof text === 'string' ? restorer.push(text) : '') + (isLast ? restorer.flush() : '');
        if (isLast) restorers.delete(key);
        if (ready || typeof text === 'string') delta[field] = ready;
      }
      return { index, delta, finish_reason: isLast ? choice.finish_reason : null };
    });

    const usage = sanitizeUsage(chunk.usage);
    if (usage) out.usage = usage;
    return out;
  }

  // Text may still wait in a restorer when the model never sent a finish reason
  return { restore, hasFinished: () => restorers.size === 0 };
}
