/// <reference types="vite/client" />

/** The part of the Chrome API that this extension uses. */
declare const chrome: {
  storage: {
    local: import('./record.js').Storage;
    onChanged: { addListener(listener: () => void): void };
  };
};
