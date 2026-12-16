import { Fragment } from 'react';

const PLACEHOLDER_SEGMENT_REGEX = /(\[[A-Z0-9_]+_\d+\])/g;

/**
 * Renders masked output text while emphasizing placeholder tokens without HTML injection.
 * @param {{ text: string }} props
 */
export function MaskedText({ text }) {
  const parts = text.split(PLACEHOLDER_SEGMENT_REGEX);
  return (
    <p className="mono-block">
      {parts.map((part, index) => {
        if (/^\[[A-Z0-9_]+_\d+\]$/.test(part)) {
          return (
            <mark key={`${part}-${index}`} className="token-mark">
              {part}
            </mark>
          );
        }
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </p>
  );
}
