import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@pacs-ai/ui';
import defaultRepository, {
  type IngestionSettingField,
  type IngestionSettings,
  type IngestionSettingsError,
  type IngestionSettingsRepository,
} from '@pacs-ai/extension-core/src/api/ingestionSettingsRepository';
import { AlertContext } from '../../../../alerts';

type FieldName = 'retrievalWorkers' | 'backgroundTransfers';

type IngestionPerformanceBlockProps = {
  /** The user holds processing.manage. Without it nothing is shown or asked. */
  canManage: boolean;
  /**
   * The block is on screen (its tab is the open one). Nothing is asked while
   * it is not, and the values are read again each time it comes back.
   */
  active?: boolean;
  repository?: IngestionSettingsRepository;
};

type Range = { min: number; max: number };

const numberInput =
  'h-9 w-full max-w-[220px] rounded border border-white border-opacity-20 bg-transparent px-2 text-sm text-white placeholder:text-white placeholder:text-opacity-40 focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50';

/**
 * The range of each field until the gateway names it. The transfers stop at
 * 3: the image server runs 4 and one is kept for the viewer.
 */
const FALLBACK_RANGE: Record<FieldName, Range> = {
  retrievalWorkers: { min: 1, max: 8 },
  backgroundTransfers: { min: 1, max: 3 },
};

const isFieldName = (value: unknown): value is FieldName =>
  value === 'retrievalWorkers' || value === 'backgroundTransfers';

/**
 * A range the gateway sent, or null when it is not two whole numbers in
 * order, from 1 up: nothing is retrieved zero or fewer at a time.
 */
function rangeFrom(min: unknown, max: unknown): Range | null {
  return typeof min === 'number' &&
    typeof max === 'number' &&
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    min >= 1 &&
    min <= max
    ? { min, max }
    : null;
}

const isField = (value: unknown): value is IngestionSettingField =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as IngestionSettingField).effective === 'number';

/** The answer holds both values: anything else is not the settings. */
const isSettings = (value: unknown): value is IngestionSettings =>
  typeof value === 'object' &&
  value !== null &&
  isField((value as IngestionSettings).retrievalWorkers) &&
  isField((value as IngestionSettings).backgroundTransfers);

/** "" is no setting (the server's value); anything else must be a whole number in range. */
export function parseSettingInput(
  text: string,
  range: Range
): { value: number | null; valid: boolean } {
  const trimmed = text.trim();
  if (trimmed === '') {
    return { value: null, valid: true };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { value: null, valid: false };
  }
  const value = Number(trimmed);
  return { value, valid: value >= range.min && value <= range.max };
}

const inputOf = (field?: IngestionSettingField) =>
  field?.setting === null || field?.setting === undefined ? '' : String(field.setting);

/** The date of the last save, in a locale Intl always accepts (i18n.language can be a tag it refuses). */
function formatSavedAt(value: string | undefined, language: string | undefined): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return '';
  }
  const locale = language?.toLowerCase().startsWith('fr') ? 'fr-CA' : 'en-CA';
  return date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

const NO_INPUTS: Record<FieldName, string> = { retrievalWorkers: '', backgroundTransfers: '' };

/**
 * How many exams the server retrieves at once and how many transfers it runs
 * at once. The values are for the whole server. Shown to users of the site's
 * workspace who hold processing.manage; the gateway refuses the others (403)
 * and the block then shows nothing. Nothing is drawn before the first answer,
 * so a user the gateway refuses never sees the block appear and go.
 */
const IngestionPerformanceBlock = ({
  canManage,
  active = true,
  repository = defaultRepository,
}: IngestionPerformanceBlockProps) => {
  const { t, i18n } = useTranslation('IngestionSettings');
  const showAlert = useContext(AlertContext);
  const [settings, setSettings] = useState<IngestionSettings | null>(null);
  // pending: nothing answered yet, nothing drawn. loading: asked again after
  // an error the user saw.
  const [state, setState] = useState<'pending' | 'loading' | 'ready' | 'hidden' | 'error'>(
    'pending'
  );
  const [inputs, setInputs] = useState<Record<FieldName, string>>(NO_INPUTS);
  // The field the gateway refused, until it is edited.
  const [refused, setRefused] = useState<FieldName | null>(null);
  // A range the gateway named when it refused a value: it replaces the one
  // read earlier, so the label, the check and the messages say the same.
  const [ranges, setRanges] = useState<Partial<Record<FieldName, Range>>>({});
  const [saving, setSaving] = useState(false);

  const mounted = useRef(false);
  // Every request takes the next number; an answer is used only while its
  // number is still the latest. A newer request, a save, the loss of the
  // permission and the unmount all move it on.
  const latestRequest = useRef(0);
  // Set before React draws "saving": two submits in one tick send one request.
  const savingNow = useRef(false);
  // Values typed and not saved: a reload must not replace them.
  const editing = useRef(false);
  // The gateway answered that the settings are not for this user (403) or
  // that it has none (404, or an answer that is not the settings). It is not
  // asked again, and nothing is drawn, until the permission changes or the
  // page is opened again: coming back to the tab must not show a block that
  // appears and goes.
  const unavailable = useRef(false);

  const show = useCallback((next: IngestionSettings) => {
    setSettings(next);
    setInputs({
      retrievalWorkers: inputOf(next.retrievalWorkers),
      backgroundTransfers: inputOf(next.backgroundTransfers),
    });
    setRefused(null);
    setRanges({});
    setState('ready');
  }, []);

  /**
   * keep: values are on screen; a failed or unusable answer leaves them, and
   * so does an answer that comes while the user types, unless overEdits.
   */
  const load = useCallback(
    async (keep: boolean, overEdits = false) => {
      const request = ++latestRequest.current;
      const current = () => mounted.current && request === latestRequest.current;
      if (!keep) {
        // "Loading" only where the user saw the block fail and asked again.
        setState(previous => (previous === 'error' ? 'loading' : previous));
      }
      try {
        const next = await repository.Get();
        if (!current()) {
          return;
        }
        if (!isSettings(next)) {
          // An older gateway, or an answer that is not the settings.
          if (!keep) {
            unavailable.current = true;
            setState('hidden');
          }
          return;
        }
        if (keep && editing.current && !overEdits) {
          // Typed while the values were read again: what is typed stays.
          return;
        }
        show(next);
      } catch (error) {
        if (!current()) {
          return;
        }
        const status = (error as IngestionSettingsError | null)?.status;
        // 403: not allowed for this user. 404: a gateway without the settings.
        if (status === 403 || status === 404) {
          unavailable.current = true;
          setSettings(null);
          setState('hidden');
        } else if (!keep) {
          setState('error');
        }
      }
    },
    [repository, show]
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latestRequest.current += 1;
    };
  }, []);

  const loaded = settings !== null;
  const loadedNow = useRef(loaded);
  loadedNow.current = loaded;

  useEffect(() => {
    if (!canManage) {
      // The permission is gone: answers under way are dropped, and nothing
      // read with it stays for the day it comes back.
      latestRequest.current += 1;
      unavailable.current = false;
      savingNow.current = false;
      setSaving(false);
      setSettings(null);
      setInputs(NO_INPUTS);
      setRefused(null);
      setRanges({});
      setState('pending');
      return;
    }
    if (!active || unavailable.current || savingNow.current || editing.current) {
      return;
    }
    void load(loadedNow.current);
  }, [canManage, active, load]);

  const rangeOf = (name: FieldName): Range => {
    const field = settings?.[name];
    return ranges[name] ?? rangeFrom(field?.min, field?.max) ?? FALLBACK_RANGE[name];
  };
  const parsed = {
    retrievalWorkers: parseSettingInput(inputs.retrievalWorkers, rangeOf('retrievalWorkers')),
    backgroundTransfers: parseSettingInput(
      inputs.backgroundTransfers,
      rangeOf('backgroundTransfers')
    ),
  };
  const invalid = (name: FieldName) => !parsed[name].valid || refused === name;
  const anyInvalid = invalid('retrievalWorkers') || invalid('backgroundTransfers');
  // By value, not by text: "02" is the saved 2 and saves nothing.
  const differs = (name: FieldName) =>
    !parsed[name].valid || parsed[name].value !== (settings?.[name]?.setting ?? null);
  const changed =
    settings !== null && (differs('retrievalWorkers') || differs('backgroundTransfers'));
  editing.current = changed;
  const canSave =
    settings !== null && Boolean(settings.storageReady) && !saving && changed && !anyInvalid;

  if (!canManage || state === 'hidden' || state === 'pending') {
    return null;
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave || savingNow.current) {
      return;
    }
    savingNow.current = true;
    const request = ++latestRequest.current;
    const current = () => mounted.current && request === latestRequest.current;
    setSaving(true);
    setRefused(null);
    let readAgain = false;
    try {
      const next = await repository.Save({
        retrievalWorkers: parsed.retrievalWorkers.value,
        backgroundTransfers: parsed.backgroundTransfers.value,
      });
      if (!current()) {
        return;
      }
      if (!isSettings(next)) {
        // Accepted, but the answer is not the settings: what is on screen
        // stays, nothing is called saved, and the values are read again.
        showAlert(
          t("The server's answer could not be read. Check the values shown before saving again."),
          'error'
        );
        readAgain = true;
        return;
      }
      show(next);
      const lowered = next.clamped?.retrievalWorkers;
      showAlert(
        lowered
          ? `${t('Ingestion settings saved.')} ${t(
              'Exams retrieved at once was lowered from {{requested}} to {{saved}}, the number of transfers at once.',
              lowered
            )}`
          : t('Ingestion settings saved.'),
        'success'
      );
    } catch (error) {
      if (!current()) {
        return;
      }
      const apiError = (error ?? {}) as IngestionSettingsError;
      const field = apiError.data?.field;
      if (apiError.errorCode === 'INGESTION_SETTINGS_INVALID' && isFieldName(field)) {
        // One range for the label, the message under the field and the alert:
        // the one the gateway names, else the one already shown.
        const range = rangeFrom(apiError.data?.min, apiError.data?.max) ?? rangeOf(field);
        setRanges(known => ({ ...known, [field]: range }));
        setRefused(field);
        showAlert(
          t('Enter a whole number from {{min}} to {{max}}, or leave the field empty.', range),
          'error'
        );
      } else if (apiError.errorCode === 'INGESTION_SETTINGS_UNAVAILABLE') {
        showAlert(t('The ingestion settings could not be saved. Try again in a moment.'), 'error');
      } else if (
        apiError.status === 403 ||
        apiError.errorCode === 'FORBIDDEN_ACCESS' ||
        apiError.errorCode === 'SITE_SETTINGS_TENANT_ONLY'
      ) {
        showAlert(t('Your role does not allow changing these settings.'), 'error');
      } else {
        showAlert(t('The ingestion settings could not be saved.'), 'error');
      }
    } finally {
      if (current()) {
        savingNow.current = false;
        setSaving(false);
        if (readAgain) {
          void load(true, true);
        }
      }
    }
  };

  const field = (name: FieldName, label: string, hint?: string) => {
    const value = settings?.[name];
    if (!value) {
      return null;
    }
    const range = rangeOf(name);
    const id = `ingestion-performance-${name}`;
    const described = [invalid(name) ? `${id}-error` : '', `${id}-in-use`, hint ? `${id}-hint` : '']
      .filter(Boolean)
      .join(' ');
    return (
      <div>
        <label
          htmlFor={id}
          className="block text-sm text-white"
        >
          {label}{' '}
          <span className="text-white text-opacity-50">({t('{{min}} to {{max}}', range)})</span>
        </label>
        <input
          id={id}
          data-testid={id}
          // Text, not number: a number field reports "" for "1e" or "2,5", which
          // would be read as "no setting".
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          className={`${numberInput} mt-1 ${invalid(name) ? 'border-red-400 border-opacity-100' : ''}`}
          placeholder={t('Server default ({{value}})', { value: value.serverDefault })}
          value={inputs[name]}
          disabled={saving || !settings?.storageReady}
          aria-invalid={invalid(name)}
          aria-describedby={described}
          onChange={event => {
            setInputs(current => ({ ...current, [name]: event.target.value }));
            setRefused(current => (current === name ? null : current));
          }}
        />
        {invalid(name) && (
          <p
            id={`${id}-error`}
            role="alert"
            className="mt-1 text-xs text-red-400"
            data-testid={`${id}-error`}
          >
            {t('Enter a whole number from {{min}} to {{max}}, or leave the field empty.', range)}
          </p>
        )}
        <p
          id={`${id}-in-use`}
          data-testid={`${id}-in-use`}
          className="mt-1 text-xs text-white text-opacity-60"
        >
          {value.source === 'setting'
            ? t('In use {{value}} (saved setting)', { value: value.effective })
            : t('In use {{value}} (server default)', { value: value.effective })}
          {value.limitedBy === 'backgroundTransfers' &&
            ` ${t('Limited to the transfers at once.')}`}
          {value.limitedBy === 'examCompleteGateOff' &&
            ` ${t('The exam completeness check is off, so exams are retrieved one at a time.')}`}
        </p>
        {hint && (
          <p
            id={`${id}-hint`}
            className="mt-1 text-xs text-white text-opacity-60"
          >
            {hint}
          </p>
        )}
      </div>
    );
  };

  const lastChange = settings?.lastChange;
  const changedAt = formatSavedAt(lastChange?.changedAt, i18n?.language);
  const changedBy = typeof lastChange?.changedBy === 'string' ? lastChange.changedBy.trim() : '';

  return (
    <section
      className="mt-2 rounded-lg border border-white border-opacity-10 p-4"
      data-testid="ingestion-performance"
      aria-labelledby="ingestion-performance-title"
    >
      <h2
        id="ingestion-performance-title"
        className="text-base text-white"
      >
        {t('Ingestion performance')}
      </h2>
      {state === 'loading' && !settings && (
        <p
          role="status"
          className="mt-2 text-sm text-white text-opacity-60"
        >
          {t('Loading…')}
        </p>
      )}
      {state === 'error' && !settings && (
        <div
          role="alert"
          className="mt-2 flex items-center gap-3 text-sm text-red-400"
        >
          {t('The ingestion settings could not be loaded.')}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => void load(false)}
          >
            {t('Try again')}
          </button>
        </div>
      )}
      {settings && (
        <form
          onSubmit={event => void save(event)}
          noValidate
        >
          <p className="mt-1 max-w-[760px] text-sm text-white text-opacity-60">
            {t(
              'For the whole server, all workspaces together. A change applies within {{seconds}} seconds, without a restart. A lower value does not interrupt a transfer that is running.',
              { seconds: settings.appliesWithinSeconds || 30 }
            )}
          </p>
          {!settings.storageReady && (
            <p
              role="status"
              className="mt-2 text-sm text-yellow-300"
              data-testid="ingestion-performance-not-ready"
            >
              {t("The server's database must be updated before these settings can be saved.")}
            </p>
          )}
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {field('retrievalWorkers', t('Exams retrieved at once'))}
            {field(
              'backgroundTransfers',
              t('Transfers from the PACS at once'),
              t("One of the image server's transfers is kept for an exam opened in the viewer.")
            )}
          </div>
          <div className="mt-4 flex items-center gap-3">
            {/* Button's "type" is its look. Without one, a button in a form
                submits it; dataCY is the attribute Button puts on the element. */}
            <Button
              className="h-[35px] rounded-lg px-6"
              disabled={!canSave}
              dataCY="ingestion-performance-save"
            >
              {saving ? t('Saving…') : t('Save')}
            </Button>
          </div>
          {changedAt && (
            <p
              className="mt-3 text-xs text-white text-opacity-50"
              data-testid="ingestion-performance-last-change"
            >
              {changedBy
                ? t('Last changed {{date}} by {{user}}', { date: changedAt, user: changedBy })
                : t('Last changed {{date}}', { date: changedAt })}
            </p>
          )}
        </form>
      )}
    </section>
  );
};

export default IngestionPerformanceBlock;
