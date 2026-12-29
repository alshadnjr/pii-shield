import { useEffect, useState } from 'react';
import { ArrowClockwise, DownloadSimple, FileText, WarningCircle } from '@phosphor-icons/react';
import { IS_DEMO, loadEvidence } from '../api.js';
import { typeLabel } from '../data/typeLabels.js';

const MAX_ROWS = 7;
const COUNT_LABELS = ['Requests protected', 'Values hidden', 'Refused', 'Log failures'];

/** @param {string} month YYYY-MM */
const monthName = (month) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** @param {{ title: string, head: string[], rows: Array<Array<string | number>> }} props */
function CountTable({ title, head, rows }) {
  const [showAll, setShowAll] = useState(false);
  return (
    <article className="inspector-pane">
      <header className="pane-header">
        <h3 className="pane-title">{title}</h3>
      </header>
      <table className="evidence-table">
        <thead>
          <tr>
            {head.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(showAll ? rows : rows.slice(0, MAX_ROWS)).map(([name, ...counts]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {counts.map((count, index) => (
                <td key={head[index + 1]}>{count}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > MAX_ROWS && !showAll ? (
        <button type="button" className="btn btn-quiet" onClick={() => setShowAll(true)}>
          Show all
        </button>
      ) : null}
    </article>
  );
}

/**
 * Shows what the evidence log holds for one month: counts, never a value.
 * @param {{ isOn: boolean }} props
 */
export function EvidencePanel({ isOn }) {
  const [month, setMonth] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState(/** @type {import('../api.js').Evidence | null} */ (null));
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (!isOn) return undefined;
    // A slow answer for an earlier month is ignored
    let isCurrent = true;
    loadEvidence(month).then(
      (loaded) => isCurrent && setData(loaded),
      (error) => isCurrent && setErrorMessage(error.message)
    );
    return () => {
      isCurrent = false;
    };
  }, [isOn, month, attempt]);

  if (!isOn) {
    return (
      <p className="empty-copy">
        {IS_DEMO ? 'The evidence log needs PII Shield on your own computer. ' : 'The evidence log is off. '}
        To turn it on, set <code>EVIDENCE_LOG=on</code> in <code>.env</code> and restart.
      </p>
    );
  }

  if (errorMessage) {
    return (
      <div className="results-region">
        <div className="error-banner" role="alert">
          <WarningCircle size={18} className="error-banner-icon" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setErrorMessage('');
              setData(null);
              setAttempt(attempt + 1);
            }}
          >
            <ArrowClockwise size={18} aria-hidden="true" />
            <span>Try again</span>
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <section className="results-region" aria-busy="true" aria-label="Loading the evidence log">
        <div className="counts-strip evidence-counts">
          {COUNT_LABELS.map((label) => (
            <div key={label} className="count-cell">
              <span className="count-label">{label}</span>
              <span className="skeleton-line skeleton-count" />
            </div>
          ))}
        </div>
        <div className="inspector-pane">
          <div className="skeleton-line skeleton-medium" />
          <div className="skeleton-line skeleton-short" />
        </div>
      </section>
    );
  }

  const counts = [data.outcomes.sent, data.valuesHidden, data.outcomes.refused, data.failures];
  const months = [...new Set([data.month, ...data.months])].sort().reverse();

  return (
    <section className="results-region" aria-label="Evidence log">
      <div className="composer-header">
        <h2 className="empty-title">Evidence for {monthName(data.month)}</h2>
        <label className="button-row">
          <span className="count-label">Month (UTC)</span>
          <select
            className="btn"
            value={data.month}
            onChange={(event) => {
              setData(null);
              setMonth(event.target.value);
            }}
          >
            {months.map((option) => (
              <option key={option} value={option}>
                {monthName(option)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="counts-strip evidence-counts" role="group" aria-label="Totals">
        {COUNT_LABELS.map((label, index) => (
          <div key={label} className="count-cell">
            <span className="count-label">{label}</span>
            <span className="count-value">{counts[index]}</span>
          </div>
        ))}
      </div>
      <p className="coverage-note">
        Records for your DPDP files. This shows what PII Shield hid. It is not a legal certificate.
      </p>

      {data.requests === 0 ? (
        <p className="empty-copy">No requests in this month yet</p>
      ) : (
        <>
          <div className="diff-grid">
            <CountTable
              title="What was hidden"
              head={['Type', 'Count', 'Share']}
              rows={data.byType.map(({ type, count }) => [
                typeLabel(type),
                count,
                `${Math.round((count / data.valuesHidden) * 100)}%`,
              ])}
            />
            <CountTable
              title="Which desk sent it"
              head={['Desk', 'Requests', 'Hidden']}
              rows={data.byDesk.map(({ desk, requests, hidden }) => [
                desk || 'No desk label',
                requests,
                hidden,
              ])}
            />
          </div>
          <div className="button-row">
            <a className="btn btn-primary" href={`/api/evidence/report.csv?month=${data.month}`} download>
              <DownloadSimple size={18} aria-hidden="true" />
              <span>Download CSV</span>
            </a>
            <a
              className="btn btn-quiet"
              href={`/evidence/report?month=${data.month}`}
              target="_blank"
              rel="noreferrer"
            >
              <FileText size={18} aria-hidden="true" />
              <span>Open printable report</span>
            </a>
          </div>
        </>
      )}
    </section>
  );
}
