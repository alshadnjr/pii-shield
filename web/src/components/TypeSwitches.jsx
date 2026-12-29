import { IS_DEMO } from '../api.js';
import { typeLabel } from '../data/typeLabels.js';

const NAME_TYPES = ['PERSON_NAME', 'ADDRESS'];

/**
 * Lets the user try the preview with some data types switched off.
 * @param {{ settings: import('../api.js').Settings, disabledTypes: string[], onChange: (disabledTypes: string[]) => void }} props
 */
export function TypeSwitches({ settings, disabledTypes, onChange }) {
  const types = settings.types.filter((type) => settings.findsNames || !NAME_TYPES.includes(type));

  return (
    <details className="type-switches">
      <summary className="payload-summary">
        What to hide ({types.filter((type) => !disabledTypes.includes(type)).length} of{' '}
        {types.length} on)
      </summary>
      <fieldset className="type-list">
        <legend className="composer-hint">
          These switches change this page only.
          {IS_DEMO ? null : (
            <>
              {' '}
              For the proxy, set <code>DISABLED_TYPES={disabledTypes.join(',')}</code> in{' '}
              <code>.env</code> and restart.
            </>
          )}
        </legend>
        {types.map((type) => (
          <label key={type} className="type-option">
            <input
              type="checkbox"
              checked={!disabledTypes.includes(type)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? disabledTypes.filter((other) => other !== type)
                    : [...disabledTypes, type]
                )
              }
            />
            <span>{typeLabel(type)}</span>
          </label>
        ))}
      </fieldset>
    </details>
  );
}
