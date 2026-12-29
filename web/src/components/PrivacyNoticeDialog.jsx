import { useEffect, useRef } from 'react';
import { X } from '@phosphor-icons/react';
import { IS_DEMO } from '../api.js';

/**
 * Accessible dialog summarizing draft privacy and usage terms for the localhost playground.
 * @param {{ isOpen: boolean, onClose: () => void }} props
 */
export function PrivacyNoticeDialog({ isOpen, onClose }) {
  /** @type {import('react').RefObject<HTMLButtonElement | null>} */
  const closeButtonRef = useRef(null);
  /** @type {import('react').RefObject<HTMLElement | null>} */
  const previousFocusRef = useRef(null);
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const panelRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();

    /** @param {KeyboardEvent} event */
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      // Keep keyboard focus inside the dialog while it is open
      const controls = [...panelRef.current.querySelectorAll('button, a[href]')];
      const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
      const target = event.shiftKey ? controls[controls.length - 1] : controls[0];
      const isOutside = !panelRef.current.contains(document.activeElement);
      if (isOutside || document.activeElement === edge) {
        event.preventDefault();
        if (target instanceof HTMLElement) target.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-dialog-title"
      >
        <div className="modal-header">
          <h2 id="privacy-dialog-title" className="modal-title">
            Terms &amp; Privacy Notice (Draft)
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            className="btn"
            aria-label="Close privacy notice"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
        <div className="modal-body">
          <p className="modal-note">
            Draft notice for this open-source learning prototype. Use fake or synthetic text only.
          </p>
          {IS_DEMO ? (
            <p>
              This public demo runs only inside your browser. The text you type is never sent
              anywhere. GitHub hosts the page and can see normal visit data, such as your IP address.
            </p>
          ) : (
          <p>
            When you click Hide my private data, this page sends a same-origin request to{' '}
            <code>POST /api/preview</code> on localhost (<code>127.0.0.1</code>). The server
            reuses the masking engine in memory for that single request, never forwards prompts to
            any upstream AI provider, and discards the mapping immediately after returning JSON. If you set <code>NAME_MODEL</code>, a model on this computer also reads the text to find names and addresses.
          </p>
          )}
          <p>
            No request bodies or masked values are written to disk or databases. If you set{' '}
            <code>EVIDENCE_LOG=on</code>, the server keeps counts of what it hid, never the values. This
            playground sets no cookies, calls no other site, and does not use{' '}
            <code>localStorage</code> or analytics.
          </p>
          <p>
            Regex and checksum detectors can miss names, free-text addresses, obfuscated text, or
            mistyped numbers failing checksum validation. Do not enter sensitive personal data.
          </p>
        </div>
      </div>
    </div>
  );
}
