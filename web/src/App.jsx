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
import { EvidencePanel } from './components/EvidencePanel.jsx';
import { InspectionResults } from './components/InspectionResults.jsx';
import { Logo } from './components/Logo.jsx';
import { PrivacyNoticeDialog } from './components/PrivacyNoticeDialog.jsx';
import { SetupGuide } from './components/SetupGuide.jsx';
import { Story } from './components/Story.jsx';
import { TypeSwitches } from './components/TypeSwitches.jsx';
import { CLINIC_LETTER, SAMPLE_FAKE_PROMPT } from './data/samplePrompts.js';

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
  const [tab, setTab] = useState(/** @type {'try' | 'evidence'} */ ('try'));
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [settings, setSettings] = useState(/** @type {import('./api.js').Settings | null} */ (null));
  const [disabledTypes, setDisabledTypes] = useState(/** @type {string[] | undefined} */ (undefined));
  // Counts edits and inspections, so a slow answer for older text is ignored
  const inspectionId = useRef(0);
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const resultsRef = useRef(null);
  /** @type {import('react').RefObject<HTMLTextAreaElement | null>} */
  const promptRef = useRef(null);

  useEffect(() => {
    loadSettings().then(
      (loaded) => {
        setSettings(loaded);
        setDisabledTypes(loaded.disabledTypes);
      },
      () => setErrorMessage('Could not load the settings. Is PII Shield running?')
    );
  }, []);

  // The answer can be below the first screen, so bring it into view
  useEffect(() => {
    const panel = resultsRef.current;
    if (status !== 'ready' || !panel) return;
    if (panel.getBoundingClientRect().top > window.innerHeight * 0.6) {
      const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      panel.scrollIntoView({ behavior: isCalm ? 'auto' : 'smooth', block: 'start' });
    }
  }, [status]);

  /**
   * @param {string} textToInspect
   */
  async function runInspection(textToInspect) {
    setTab('try');
    if (!textToInspect.trim()) {
      setErrorMessage('Write a message first, or choose Try an example.');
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

  /** Fills the box only, so the reader can see the letter before it is hidden. */
  function handleLoadClinicLetter() {
    handleEdit(CLINIC_LETTER);
    promptRef.current?.focus();
  }

  /** Arrow keys move between the two tabs. @param {import('react').KeyboardEvent} event */
  function handleTabKey(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = tab === 'try' ? 'evidence' : 'try';
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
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
      <div className="sunset" aria-hidden="true" />
      <div className="sunset sunset-end" aria-hidden="true" />
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <Logo />
            <span className="brand-title">PII Shield</span>
            <span className="brand-tag">{IS_DEMO ? 'Live Demo' : 'Local playground'}</span>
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
        <div className="hero">
          <div>
            <h1 className="hero-title">Share the prompt, not the private data.</h1>
            <p className="hero-copy">
              PII Shield runs on your computer. It hides emails, phone numbers, cards and IDs before
              your message reaches an AI, and puts them back in the answer.
            </p>
          </div>

          <form className="composer-card" onSubmit={handleSubmit} noValidate>
            <div className="composer-header">
              <label htmlFor="prompt-input" className="composer-label">
                Your message (use made-up data only)
              </label>
              <span className="composer-hint">Ctrl or Cmd + Enter</span>
            </div>

            <textarea
              id="prompt-input"
              ref={promptRef}
              className="prompt-input"
              value={prompt}
              onChange={(event) => handleEdit(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="For example: Call me on 98765 43210 or write to alice@example.com"
              rows={6}
            />

            <div className="composer-actions">
              <div className="button-row">
                <button type="submit" className="btn btn-primary" disabled={status === 'loading'}>
                  <ShieldCheck size={18} aria-hidden="true" />
                  <span>{status === 'loading' ? 'Hiding...' : 'Hide my private data'}</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={handleLoadSample}
                  disabled={status === 'loading'}
                >
                  <FileText size={18} aria-hidden="true" />
                  <span>Try an example</span>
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
        </div>

        <div ref={resultsRef} className="results-panel">
          <div className="counts-strip panel-tabs" role="tablist" aria-label="Playground">
            {/** @type {const} */ ([
              ['try', 'Try it'],
              ['evidence', 'Evidence'],
            ]).map(([name, label]) => (
              <button
                key={name}
                id={`tab-${name}`}
                type="button"
                role="tab"
                className="count-cell"
                aria-selected={tab === name}
                aria-controls="tab-panel"
                tabIndex={tab === name ? 0 : -1}
                onClick={() => setTab(name)}
                onKeyDown={handleTabKey}
              >
                <span className="count-label">{label}</span>
              </button>
            ))}
          </div>

          <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} aria-live="polite">
            {tab === 'evidence' ? (
              <EvidencePanel isOn={settings?.evidenceLog ?? false} />
            ) : (
              <>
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
                  onLoadClinicLetter={handleLoadClinicLetter}
                />
              </>
            )}
          </div>
        </div>

        <Story />
        <SetupGuide />
      </main>

      <footer className="site-footer">
        <span>PII Shield, open source under the MIT licence.</span>
        <a href="https://github.com/alshadnjr/pii-shield#readme" rel="noreferrer">
          Documentation and source on GitHub
        </a>
      </footer>

      <PrivacyNoticeDialog isOpen={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </div>
  );
}

export default App;
