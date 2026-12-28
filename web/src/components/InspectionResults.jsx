import { WarningCircle } from '@phosphor-icons/react';
import { MaskedText } from './MaskedText.jsx';

/**
 * @typedef {object} PreviewResponseData
 * @property {string} original
 * @property {string} maskedPrompt
 * @property {Record<string, unknown>} upstreamPayload
 * @property {{ masked: string, restored: string }} simulatedReply
 * @property {Record<string, number>} countsByType
 * @property {number} totalMasked
 * @property {string[]} placeholders
 */

/** Always shown; other types appear when they are found. */
const TYPE_ORDER = ['EMAIL', 'PHONE', 'AADHAAR', 'PAN', 'CREDIT_CARD'];

/**
 * Renders the counts summary, original vs upstream diff panes, and simulated reply panel.
 * @param {{ status: 'empty' | 'stale' | 'loading' | 'ready' | 'error', data: PreviewResponseData | null, findsNames: boolean }} props
 */
export function InspectionResults({ status, data, findsNames }) {
  if (status === 'loading') {
    return (
      <section className="results-region" aria-busy="true" aria-label="Masking in progress">
        <div className="counts-strip">
          {['Total', ...TYPE_ORDER].map((label) => (
            <div key={label} className="count-cell">
              <span className="count-label">{label}</span>
              <span className="skeleton-line skeleton-count" />
            </div>
          ))}
        </div>
        <div className="diff-grid">
          <div className="inspector-pane">
            <div className="pane-header">
              <span className="pane-title">Original</span>
            </div>
            <div className="pane-body">
              <div className="skeleton-line skeleton-medium" />
              <div className="skeleton-line skeleton-short" />
            </div>
          </div>
          <div className="inspector-pane">
            <div className="pane-header">
              <span className="pane-title">What the model receives</span>
            </div>
            <div className="pane-body">
              <div className="skeleton-line skeleton-medium" />
              <div className="skeleton-line skeleton-short" />
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="empty-state" aria-label="Inspection preview placeholder">
        <h2 className="empty-title">
          {status === 'stale' ? 'Text or settings changed' : 'No prompt inspected yet'}
        </h2>
        <p className="empty-copy">
          {status === 'stale'
            ? 'Select Inspect & Mask to check again.'
            : 'Enter sample text above or select Load sample data to preview detected tokens, the sanitized payload, and local round-trip restoration without calling any external model.'}
        </p>
      </section>
    );
  }

  const types = [
    ...TYPE_ORDER,
    ...Object.keys(data.countsByType).filter((type) => !TYPE_ORDER.includes(type)),
  ];

  return (
    <section className="results-region" aria-label="Inspection output">
      <p className="coverage-note">
        <WarningCircle size={18} aria-hidden="true" />
        <span>
          {data.totalMasked === 0 ? <strong>Nothing was masked. </strong> : null}
          Some private data may be missed. {' '}
          {findsNames
            ? 'The local model can overlook names and addresses.'
            : 'Names and addresses are not masked.'}{' '}
          Read the text under &quot;What the model receives&quot; before you trust it.
        </span>
      </p>

      <div className="counts-strip" role="region" aria-label="Masked counts by type">
        <div className="count-cell count-cell-total">
          <span className="count-label">TOTAL</span>
          <span className="count-value">{data.totalMasked}</span>
        </div>
        {types.map((type) => (
          <div key={type} className="count-cell">
            <span className="count-label">{type}</span>
            <span className="count-value">{data.countsByType[type] ?? 0}</span>
          </div>
        ))}
      </div>

      <div className="diff-grid">
        <article className="inspector-pane">
          <header className="pane-header">
            <h2 className="pane-title">Original</h2>
            <span className="pane-meta">caller input</span>
          </header>
          <div className="pane-body">
            <p className="mono-block">{data.original}</p>
          </div>
        </article>

        <article className="inspector-pane">
          <header className="pane-header">
            <h2 className="pane-title">What the model receives</h2>
            <span className="pane-meta">POST /v1/chat/completions</span>
          </header>
          <div className="pane-body">
            <MaskedText text={data.maskedPrompt} placeholders={data.placeholders} />
            <details className="payload-details">
              <summary className="payload-summary">View allowlisted JSON body</summary>
              <pre className="payload-json">{JSON.stringify(data.upstreamPayload, null, 2)}</pre>
            </details>
          </div>
        </article>
      </div>

      <article className="inspector-pane">
        <header className="pane-header">
          <h2 className="pane-title">Simulated reply</h2>
          <span className="pane-meta">offline round-trip</span>
        </header>
        <div className="pane-body">
          <div className="reply-split">
            <div className="reply-subpanel">
              <h3 className="reply-subtitle">Masked upstream reply</h3>
              <p className="reply-caption">Placeholders emitted before local restoration</p>
              <MaskedText text={data.simulatedReply.masked} placeholders={data.placeholders} />
            </div>
            <div className="reply-subpanel reply-subpanel-restored">
              <h3 className="reply-subtitle">Restored reply to caller</h3>
              <p className="reply-caption">Swapped back using this request&apos;s in-memory map</p>
              <p className="mono-block">{data.simulatedReply.restored}</p>
            </div>
          </div>
        </div>
      </article>
    </section>
  );
}
