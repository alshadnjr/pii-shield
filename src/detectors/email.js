const EMAIL_REGEX =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9_%+-])/g;

/**
 * Detects standard email addresses in plain text, including numeric local-parts.
 */
export function detectEmails(text) {
  if (typeof text !== 'string' || !text) return [];
  const matches = [];
  EMAIL_REGEX.lastIndex = 0;

  let m;
  while ((m = EMAIL_REGEX.exec(text)) !== null) {
    matches.push({
      type: 'EMAIL',
      value: m[0],
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return matches;
}
