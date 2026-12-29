import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '../../web/src/styles/tokens.css';
import '../../web/src/styles/app.css';
import './popup.css';
import { WarningCircle } from '@phosphor-icons/react';
import { Logo } from '../../web/src/components/Logo.jsx';
import { monthName } from '../../web/src/data/monthName.js';
import { typeLabel } from '../../web/src/data/typeLabels.js';
import { monthOf, readRecord } from './record.js';
import { SITES } from './sites.js';

export function Popup() {
  const [stored, setStored] = useState(/** @type {Record<string, any> | null} */ (null));
  const [month, setMonth] = useState(monthOf(new Date()));

  useEffect(() => {
    const load = () => chrome.storage.local.get(null).then(setStored);
    void load();
    chrome.storage.onChanged.addListener(load);
  }, []);

  if (!stored) return null;
  const paused = stored.paused ?? {};
  const record = readRecord(stored);
  const months = [...new Set([monthOf(new Date()), ...Object.keys(record)])].sort().reverse();
  const rows = Object.entries(record[month] ?? {}).sort((a, b) => b[1] - a[1]);

  return (
    <main className="popup">
      <div className="brand-group">
        <Logo />
        <h1 className="brand-title">PII Shield</h1>
      </div>

      <fieldset className="type-list">
        <legend className="composer-hint">Protect my messages on</legend>
        {Object.entries(SITES).map(([host, { name }]) => (
          <label key={host} className="type-option">
            <input
              type="checkbox"
              checked={paused[host] !== true}
              onChange={(event) => {
                const next = { ...paused, [host]: !event.target.checked };
                setStored({ ...stored, paused: next });
                void chrome.storage.local.set({ paused: next });
              }}
            />
            <span>{name}</span>
          </label>
        ))}
      </fieldset>

      <label className="composer-header">
        <span className="count-label">Hidden in (UTC)</span>
        <select className="btn" value={month} onChange={(event) => setMonth(event.target.value)}>
          {months.map((option) => (
            <option key={option} value={option}>
              {monthName(option)}
            </option>
          ))}
        </select>
      </label>
      {rows.length === 0 ? (
        <p className="composer-hint">Nothing was hidden in this month yet.</p>
      ) : (
        <table className="evidence-table">
          <thead>
            <tr>
              <th scope="col">Type</th>
              <th scope="col">Count</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([type, count]) => (
              <tr key={type}>
                <th scope="row">{typeLabel(type)}</th>
                <td>{count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="composer-hint">
        Records for your DPDP files. Counts and types only, never your text. It is not a legal certificate.
      </p>
      <p className="coverage-note">
        <WarningCircle size={18} aria-hidden="true" />
        <span>Some private data may be missed. Files, images and voice are not checked.</span>
      </p>
    </main>
  );
}

const root = /** @type {HTMLElement} */ (document.getElementById('root'));
root.dataset.theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
document.body.dataset.theme = root.dataset.theme;
createRoot(root).render(
  <StrictMode>
    <Popup />
  </StrictMode>
);
