import { useState } from 'react';
import { FirstAidKit, WarningCircle } from '@phosphor-icons/react';
import { typeLabel } from '../data/typeLabels.js';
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
 * @param {{ status: 'empty' | 'stale' | 'loading' | 'ready' | 'error', data: PreviewResponseData | null, findsNames: boolean, onLoadClinicLetter: () => void }} props
 */
export function InspectionResults({ status, data, findsNames, onLoadClinicLetter }) {
  const [chosenType, setChosenType] = useState('');

  if (status === 'loading') {
    return (
      <section className="results-region" aria-busy="true" aria-label="Masking in progress">
        <div className="counts-strip">
          {['All', ...TYPE_ORDER].map((label) => (
            <div key={label} className="count-cell">
              <span className="count-label">{typeLabel(label)}</span>
              <span className="skeleton-line skeleton-count" />
            </div>
          ))}
        </div>
        <div className="diff-grid">
          <div className="inspector-pane">
            <div className="pane-header">
              <span className="pane-title">Your message</span>
            </div>
            <div className="pane-body">
              <div className="skeleton-line skeleton-medium" />
              <div className="skeleton-line skeleton-short" />
            </div>
          </div>
          <div className="inspector-pane">
            <div className="pane-header">
              <span className="pane-title">What the AI sees</span>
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
          {status === 'stale' ? 'Your message changed' : 'Your result appears here'}
        </h2>
        <p className="empty-copy">
          {status === 'stale'
            ? 'Choose Hide my private data to check again.'
            : 'Write a message, or choose Try an example. You will see your message and what an AI would see, side by side. Nothing is sent to an AI here.'}
        </p>
        <div className="button-row">
          <button type="button" className="btn btn-quiet" onClick={onLoadClinicLetter}>
            <FirstAidKit size={18} aria-hidden="true" />
            <span>Use the clinic letter</span>
          </button>
        </div>
      </section>
    );
  }

  const types = [
    ...TYPE_ORDER,
    ...Object.keys(data.countsByType).filter((type) => !TYPE_ORDER.includes(type)),
  ];

  // A type chosen for an earlier text may not be in this one
  const onlyType = data.countsByType[chosenType] ? chosenType : '';

  return (
    <section className="results-region results-ready" aria-label="Inspection output">
      <p className="coverage-note">
        <WarningCircle size={18} aria-hidden="true" />
        <span>
          {data.totalMasked === 0 ? <strong>Nothing was hidden. </strong> : null}
          Some private data may be missed. {' '}
          {findsNames
            ? 'The local model can overlook names and addresses.'
            : 'Uncommon names can be overlooked, and addresses stay visible.'}{' '}
          Read &quot;What the AI sees&quot; before you trust it.
        </span>
      </p>

      <div className="counts-strip" role="region" aria-label="Masked counts by type">
        <button
          type="button"
          className="count-cell"
          aria-pressed={onlyType === ''}
          onClick={() => setChosenType('')}
        >
          <span className="count-label">All</span>
          <span className="count-value">{data.totalMasked}</span>
        </button>
        {types.map((type) => (
          <button
            key={type}
            type="button"
            className="count-cell"
            aria-pressed={onlyType === type}
            disabled={!data.countsByType[type]}
            onClick={() => setChosenType(type)}
          >
            <span className="count-label">{typeLabel(type)}</span>
            <span className="count-value">{data.countsByType[type] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="diff-grid">
        <article className="inspector-pane">
          <header className="pane-header">
            <h2 className="pane-title">Your message</h2>
            <span className="pane-meta">stays on your computer</span>
          </header>
          <div className="pane-body">
            <p className="mono-block">{data.original}</p>
          </div>
        </article>

        <article className="inspector-pane inspector-pane-model">
          <header className="pane-header">
            <h2 className="pane-title">What the AI sees</h2>
            <span className="pane-meta">would leave your computer</span>
          </header>
          <div className="pane-body">
            <MaskedText text={data.maskedPrompt} placeholders={data.placeholders} onlyType={onlyType} />
            <details className="payload-details">
              <summary className="payload-summary">Show the technical details</summary>
              <pre className="payload-json">{JSON.stringify(data.upstreamPayload, null, 2)}</pre>
            </details>
          </div>
        </article>
      </div>

      <article className="inspector-pane">
        <header className="pane-header">
          <h2 className="pane-title">The answer</h2>
          <span className="pane-meta">an example, no AI was asked</span>
        </header>
        <div className="pane-body">
          <div className="reply-split">
            <div className="reply-subpanel">
              <h3 className="reply-subtitle">What the AI answers</h3>
              <p className="reply-caption">It only knows the placeholders</p>
              <MaskedText text={data.simulatedReply.masked} placeholders={data.placeholders} onlyType={onlyType} />
            </div>
            <div className="reply-subpanel reply-subpanel-restored">
              <h3 className="reply-subtitle">What you get back</h3>
              <p className="reply-caption">Your real details are put back</p>
              <p className="mono-block">{data.simulatedReply.restored}</p>
            </div>
          </div>
        </div>
      </article>
    </section>
  );
}
