import { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Info,
  Moon,
  ShieldCheck,
  Sun,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { IS_DEMO, inspectPrompt, loadSettings } from './api.js';
import { InspectionResults } from './components/InspectionResults.jsx';
import { PrivacyNoticeDialog } from './components/PrivacyNoticeDialog.jsx';
import { TypeSwitches } from './components/TypeSwitches.jsx';
import { SAMPLE_FAKE_PROMPT } from './data/samplePrompts.js';

/**
 * @typedef {import('./components/InspectionResults.jsx').PreviewResponseData} PreviewResponseData
 */

/**
 * @typedef {'light' | 'dark'} ThemeMode
 * @typedef {'empty' | 'stale' | 'loading' | 'ready' | 'error'} PreviewStatus
 */

/** @returns {ThemeMode} */
function getInitialTheme() {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function App() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState(/** @type {PreviewResponseData | null} */ (null));
  const [status, setStatus] = useState(/** @type {PreviewStatus} */ ('empty'));
  const [errorMessage, setErrorMessage] = useState('');
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [settings, setSettings] = useState(/** @type {import('./api.js').Settings | null} */ (null));
  const [disabledTypes, setDisabledTypes] = useState(/** @type {string[] | undefined} */ (undefined));
  // Counts edits and inspections, so a slow answer for older text is ignored
  const inspectionId = useRef(0);

  useEffect(() => {
    loadSettings().then(
      (loaded) => {
        setSettings(loaded);
        setDisabledTypes(loaded.disabledTypes);
      },
      () => setErrorMessage('Could not load the settings of the local server.')
    );
  }, []);

  /**
   * @param {string} textToInspect
   */
  async function runInspection(textToInspect) {
    if (!textToInspect.trim()) {
      setErrorMessage('Enter sample text or click Load sample data before inspecting.');
      setStatus('error');
      return;
    }

    inspectionId.current += 1;
    const id = inspectionId.current;
    setErrorMessage('');
    setStatus('loading');

    try {
      const payload = await inspectPrompt(textToInspect, disabledTypes);
      if (id !== inspectionId.current) return;
      setResult(payload);
      setStatus('ready');
    } catch (error) {
      if (id !== inspectionId.current) return;
      setErrorMessage(error instanceof Error ? error.message : 'Preview inspection failed.');
      setStatus(result ? 'ready' : 'error');
    }
  }

  /** @param {import('react').FormEvent<HTMLFormElement>} event */
  function handleSubmit(event) {
    event.preventDefault();
    void runInspection(prompt);
  }

  /** Hides the old result, because it does not describe the new text or settings. */
  function clearOldResult() {
    if (status === 'empty' || status === 'stale') return;
    inspectionId.current += 1;
    setResult(null);
    setErrorMessage('');
    setStatus(result || status === 'loading' ? 'stale' : 'empty');
  }

  /** @param {string} text */
  function handleEdit(text) {
    setPrompt(text);
    clearOldResult();
  }

  /** @param {string[]} types */
  function handleTypesChange(types) {
    setDisabledTypes(types);
    clearOldResult();
  }

  function handleLoadSample() {
    setPrompt(SAMPLE_FAKE_PROMPT);
    setErrorMessage('');
    void runInspection(SAMPLE_FAKE_PROMPT);
  }

  function handleClear() {
    setPrompt('');
    setResult(null);
    setErrorMessage('');
    setStatus('empty');
  }

  /** @param {import('react').KeyboardEvent<HTMLTextAreaElement>} event */
  function handleKeyDown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void runInspection(prompt);
    }
  }

  return (
    <div className="app-shell" data-theme={theme}>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <span className="brand-icon" aria-hidden="true">
              <ShieldCheck size={20} weight="bold" />
            </span>
            <h1 className="brand-title">PII Shield</h1>
            <span className="brand-tag">{IS_DEMO ? 'Live Demo' : 'Local Playground'}</span>
          </div>

          <div className="topbar-actions">
            <button type="button" className="btn btn-quiet" onClick={() => setPrivacyOpen(true)}>
              <Info size={18} aria-hidden="true" />
              <span>Privacy notice</span>
            </button>
            <button
              type="button"
              className="btn"
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            >
              {theme === 'light' ? (
                <Moon size={18} aria-hidden="true" />
              ) : (
                <Sun size={18} aria-hidden="true" />
              )}
              <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        <form className="composer-card" onSubmit={handleSubmit} noValidate>
          <div className="composer-header">
            <label htmlFor="prompt-input" className="composer-label">
              Prompt text (use fake data only)
            </label>
            <span className="composer-hint">Ctrl+Enter or Cmd+Enter to inspect</span>
          </div>

          <textarea
            id="prompt-input"
            className="prompt-input"
            value={prompt}
            onChange={(event) => handleEdit(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Paste fake contact or billing text to see what leaves your machine..."
            rows={4}
          />

          <div className="composer-actions">
            <div className="button-row">
              <button type="submit" className="btn btn-primary" disabled={status === 'loading'}>
                <ShieldCheck size={18} aria-hidden="true" />
                <span>{status === 'loading' ? 'Inspecting...' : 'Inspect & Mask'}</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleLoadSample}
                disabled={status === 'loading'}
              >
                <FileText size={18} aria-hidden="true" />
                <span>Load sample data</span>
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={handleClear}
                disabled={status === 'loading' || (!prompt && !result && !errorMessage)}
              >
                <Trash size={18} aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>
            <span className="char-counter">{prompt.length} chars</span>
          </div>

          {settings ? (
            <TypeSwitches
              settings={settings}
              disabledTypes={disabledTypes ?? []}
              onChange={handleTypesChange}
            />
          ) : null}
        </form>

        <div aria-live="polite" className="results-region">
          {errorMessage ? (
            <div className="error-banner" role="alert">
              <WarningCircle size={18} className="error-banner-icon" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          <InspectionResults
            status={status}
            data={result}
            findsNames={settings?.findsNames ?? false}
          />
        </div>
      </main>

      <footer className="site-footer">
        <a href="https://github.com/alshadnjr/pii-shield#readme" rel="noreferrer">
          Documentation and source on GitHub
        </a>
      </footer>

      <PrivacyNoticeDialog isOpen={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </div>
  );
}

export default App;
