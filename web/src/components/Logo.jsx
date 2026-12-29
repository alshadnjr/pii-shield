/** A shield shaped like a face, with a privacy bar over the eyes. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 64 64" width="36" height="36" aria-hidden="true">
      <g className="logo-face">
        <path className="logo-left" d="M32 4 10 11.5V30c0 14.500 9 24.500 22 30z" />
        <path className="logo-right" d="M32 4l22 7.500V30c0 14.500-9 24.500-22 30z" />
      </g>
      <rect className="logo-bar" x="3" y="21" width="58" height="14" rx="2" />
    </svg>
  );
}
