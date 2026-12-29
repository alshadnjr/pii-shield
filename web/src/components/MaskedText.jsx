import { Fragment } from 'react';

const PLACEHOLDER_SEGMENT_REGEX = /(\[[A-Z0-9_]+_\d+\])/g;

/**
 * Renders masked output text while emphasizing placeholder tokens without HTML injection.
 * Only placeholders made for this request are marked, not look-alikes typed by the user.
 * @param {{ text: string, placeholders: string[], onlyType?: string }} props onlyType dims every other type
 */
export function MaskedText({ text, placeholders, onlyType = '' }) {
  const parts = text.split(PLACEHOLDER_SEGMENT_REGEX);
  return (
    <p className="mono-block">
      {parts.map((part, index) =>
        placeholders.includes(part) ? (
          <mark key={`${part}-${index}`} className={`token-mark ${onlyType && part.slice(1).replace(/_\d+\]$/, '') !== onlyType ? 'token-dim' : ''}`}>
            {part}
          </mark>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        )
      )}
    </p>
  );
}
