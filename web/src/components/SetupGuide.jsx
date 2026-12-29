import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy } from '@phosphor-icons/react';

/** Types people most often want to keep readable. */
const COMMON_TYPES = ['PHONE', 'DATE_OF_BIRTH', 'IP_ADDRESS'];

const CLIENTS = [
  { value: 'node', label: 'JavaScript', hint: 'With the openai package' },
  { value: 'python', label: 'Python', hint: 'With the openai package' },
  { value: 'curl', label: 'Something else', hint: 'Anything that speaks the OpenAI API' },
];

const URL = 'http://127.0.0.1:3000/v1';

/** @type {Record<string, string>} */
const CLIENT_CODE = {
  node: `const client = new OpenAI({
  baseURL: '${URL}',
  apiKey: process.env.OPENAI_API_KEY,
});`,
  python: `client = OpenAI(
    base_url="${URL}",
    api_key=os.environ["OPENAI_API_KEY"],
)`,
  curl: `# Send requests to this address instead of api.openai.com
${URL}/chat/completions`,
};

const TITLES = [
  'What is your app written in?',
  'What should stay readable?',
  'Look for more names and addresses?',
  'Your setup',
];

/** @param {{ title: string, code: string }} props */
function Code({ title, code }) {
  const [copied, setCopied] = useState(false);
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // The browser blocked the clipboard; the text can still be selected
    }
  }
  return (
    <div>
      <div className="code-head">
        <span>{title}</span>
        <button type="button" className="btn btn-quiet" onClick={handleCopy}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="code-block" tabIndex={0}>
        {code}
      </pre>
    </div>
  );
}

/** One question per step. The answers become the settings file and the line of code to change. */
export function SetupGuide() {
  const [step, setStep] = useState(0);
  const [client, setClient] = useState('');
  const [readable, setReadable] = useState(/** @type {string[]} */ ([]));
  const [names, setNames] = useState('');
  /** @type {import('react').RefObject<HTMLHeadingElement | null>} */
  const titleRef = useRef(null);
  const moved = useRef(false);

  useEffect(() => {
    if (moved.current) titleRef.current?.focus();
  }, [step]);

  /** @param {number} next */
  function goTo(next) {
    moved.current = true;
    setStep(next);
  }

  const canContinue = step === 0 ? client !== '' : step === 2 ? names !== '' : true;
  const settings = [
    readable.length > 0 ? `DISABLED_TYPES=${readable.join(',')}` : '',
    names === 'on' ? 'NAME_MODEL=gemma4:e2b-it-q4_K_M' : '',
  ].filter(Boolean);

  return (
    <section className="setup" aria-labelledby="setup-title">
      <div
        className="setup-progress"
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={1}
        aria-valuemax={TITLES.length}
        aria-valuenow={step + 1}
      >
        <span style={{ transform: `scaleX(${(step + 1) / TITLES.length})` }} />
      </div>

      <div key={step} className="setup-step">
        <div>
          <h2 id="setup-title" ref={titleRef} tabIndex={-1} className="setup-title">
            {TITLES[step]}
          </h2>
          <p className="setup-hint">
            {
              [
                'Four short steps to use PII Shield with your own app.',
                'Everything is hidden unless you tick it here. You can skip this.',
                'Patterns find common names only. A free model in Ollama finds more, but it makes each request slower.',
                'You need Node.js 20.19 or newer. Your app keeps working as before.',
              ][step]
            }
          </p>
        </div>

        {step === 0 ? (
          <div className="choices" role="radiogroup" aria-labelledby="setup-title">
            {CLIENTS.map(({ value, label, hint }) => (
              <label key={value} className="choice">
                <input
                  type="radio"
                  name="client"
                  checked={client === value}
                  onChange={() => setClient(value)}
                />
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="choices" role="group" aria-labelledby="setup-title">
            {COMMON_TYPES.map((type) => (
              <label key={type} className="choice">
                <input
                  type="checkbox"
                  checked={readable.includes(type)}
                  onChange={(event) =>
                    setReadable(
                      event.target.checked
                        ? [...readable, type]
                        : readable.filter((other) => other !== type)
                    )
                  }
                />
                <strong>
                  {{ PHONE: 'Phone numbers', DATE_OF_BIRTH: 'Birth dates', IP_ADDRESS: 'IP addresses' }[type]}
                </strong>
              </label>
            ))}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="choices" role="radiogroup" aria-labelledby="setup-title">
            {[
              { value: 'off', label: 'Not now', hint: 'Fastest. Some names and all addresses stay readable.' },
              { value: 'on', label: 'Yes, with a local model', hint: 'Needs Ollama on this computer' },
            ].map(({ value, label, hint }) => (
              <label key={value} className="choice">
                <input
                  type="radio"
                  name="names"
                  checked={names === value}
                  onChange={() => setNames(value)}
                />
                <span>
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </div>
        ) : null}

        {step === 3 ? (
          <>
            <Code
              title="1. Install, in a terminal"
              code={[
                'git clone https://github.com/alshadnjr/pii-shield.git',
                'cd pii-shield',
                'npm install',
                ...(names === 'on' ? ['ollama pull gemma4:e2b-it-q4_K_M'] : []),
              ].join('\n')}
            />
            <Code
              title={settings.length > 0 ? '2. Save as .env, then run "npm start"' : '2. Start it'}
              code={settings.length > 0 ? settings.join('\n') : 'npm start'}
            />
            <Code title="3. Change the address in your app" code={CLIENT_CODE[client]} />
          </>
        ) : null}
      </div>

      <div className="setup-actions">
        {step > 0 ? (
          <button type="button" className="btn btn-quiet" onClick={() => goTo(step - 1)}>
            <ArrowLeft size={16} aria-hidden="true" />
            Back
          </button>
        ) : (
          <span />
        )}
        {step < TITLES.length - 1 ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canContinue}
            onClick={() => goTo(step + 1)}
          >
            Continue
          </button>
        ) : (
          <button type="button" className="btn" onClick={() => goTo(0)}>
            Start again
          </button>
        )}
      </div>
    </section>
  );
}
