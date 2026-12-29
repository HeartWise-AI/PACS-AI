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
  repository?: IngestionSettingsRepository;
};

const numberInput =
  'h-9 w-full max-w-[220px] rounded border border-white border-opacity-20 bg-transparent px-2 text-sm text-white placeholder:text-white placeholder:text-opacity-40 focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50';

/** Until the gateway names the range of a field. */
const FALLBACK_RANGE = { min: 1, max: 8 };

/** "" is no setting (the server's value); anything else must be a whole number in range. */
export function parseSettingInput(
  text: string,
  range: { min: number; max: number }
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

/**
 * How many exams the server retrieves at once and how many transfers it runs
 * at once. The values are for the whole server. Shown to users of the site's
 * workspace who hold processing.manage; the gateway refuses the others (403)
 * and the block then shows nothing.
 */
const IngestionPerformanceBlock = ({
  canManage,
  repository = defaultRepository,
}: IngestionPerformanceBlockProps) => {
  const { t, i18n } = useTranslation('IngestionSettings');
  const showAlert = useContext(AlertContext);
  const [settings, setSettings] = useState<IngestionSettings | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'hidden' | 'error'>('loading');
  const [inputs, setInputs] = useState<Record<FieldName, string>>({
    retrievalWorkers: '',
    backgroundTransfers: '',
  });
  const [refused, setRefused] = useState<FieldName | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(true);

  const show = useCallback((next: IngestionSettings) => {
    setSettings(next);
    setInputs({
      retrievalWorkers: inputOf(next.retrievalWorkers),
      backgroundTransfers: inputOf(next.backgroundTransfers),
    });
    setRefused(null);
    setState('ready');
  }, []);

  const load = useCallback(async () => {
    setState('loading');
    try {
      const next = await repository.Get();
      if (!mounted.current) {
        return;
      }
      if (!next?.retrievalWorkers || !next?.backgroundTransfers) {
        // An older gateway, or an answer that is not the settings.
        setState('hidden');
        return;
      }
      show(next);
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      const status = (error as IngestionSettingsError | null)?.status;
      // 403: not allowed for this user. 404: a gateway without the settings.
      setState(status === 403 || status === 404 ? 'hidden' : 'error');
    }
  }, [repository, show]);

  useEffect(() => {
    mounted.current = true;
    if (canManage) {
      void load();
    }
    return () => {
      mounted.current = false;
    };
  }, [canManage, load]);

  if (!canManage || state === 'hidden') {
    return null;
  }

  const rangeOf = (name: FieldName) => {
    const field = settings?.[name];
    return field && field.min <= field.max ? { min: field.min, max: field.max } : FALLBACK_RANGE;
  };
  const parsed = {
    retrievalWorkers: parseSettingInput(inputs.retrievalWorkers, rangeOf('retrievalWorkers')),
    backgroundTransfers: parseSettingInput(
      inputs.backgroundTransfers,
      rangeOf('backgroundTransfers')
    ),
  };
  const invalid = (name: FieldName) => !parsed[name].valid || refused === name;
  const changed =
    settings !== null &&
    (inputs.retrievalWorkers.trim() !== inputOf(settings.retrievalWorkers) ||
      inputs.backgroundTransfers.trim() !== inputOf(settings.backgroundTransfers));
  const canSave =
    settings !== null &&
    settings.storageReady &&
    !saving &&
    changed &&
    parsed.retrievalWorkers.valid &&
    parsed.backgroundTransfers.valid;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) {
      return;
    }
    setSaving(true);
    setRefused(null);
    try {
      const next = await repository.Save({
        retrievalWorkers: parsed.retrievalWorkers.value,
        backgroundTransfers: parsed.backgroundTransfers.value,
      });
      if (!mounted.current) {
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
      if (!mounted.current) {
        return;
      }
      const apiError = (error ?? {}) as IngestionSettingsError;
      switch (apiError.errorCode) {
        case 'INGESTION_SETTINGS_INVALID': {
          const field = apiError.data?.field;
          if (field === 'retrievalWorkers' || field === 'backgroundTransfers') {
            setRefused(field);
          }
          showAlert(
            t('Enter a whole number from {{min}} to {{max}}, or leave the field empty.', {
              min: apiError.data?.min ?? FALLBACK_RANGE.min,
              max: apiError.data?.max ?? FALLBACK_RANGE.max,
            }),
            'error'
          );
          break;
        }
        case 'INGESTION_SETTINGS_UNAVAILABLE':
          showAlert(
            t('The ingestion settings could not be saved. Try again in a moment.'),
            'error'
          );
          break;
        case 'FORBIDDEN_ACCESS':
        case 'SITE_SETTINGS_TENANT_ONLY':
          showAlert(t('Your role does not allow changing these settings.'), 'error');
          break;
        default:
          showAlert(t('The ingestion settings could not be saved.'), 'error');
      }
    } finally {
      if (mounted.current) {
        setSaving(false);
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
          aria-describedby={`${id}-in-use`}
          onChange={event => {
            setInputs(current => ({ ...current, [name]: event.target.value }));
            setRefused(current => (current === name ? null : current));
          }}
        />
        {invalid(name) && (
          <p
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
        {hint && <p className="mt-1 text-xs text-white text-opacity-60">{hint}</p>}
      </div>
    );
  };

  const lastChange = settings?.lastChange;
  const changedAt = formatSavedAt(lastChange?.changedAt, i18n?.language);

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
        <p className="mt-2 text-sm text-white text-opacity-60">{t('Loading…')}</p>
      )}
      {state === 'error' && !settings && (
        <div className="mt-2 flex items-center gap-3 text-sm text-red-400">
          {t('The ingestion settings could not be loaded.')}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => void load()}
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
            <Button
              type="submit"
              className="h-[35px] rounded-lg px-6"
              disabled={!canSave}
              data-testid="ingestion-performance-save"
            >
              {saving ? t('Saving…') : t('Save')}
            </Button>
          </div>
          {changedAt && (
            <p
              className="mt-3 text-xs text-white text-opacity-50"
              data-testid="ingestion-performance-last-change"
            >
              {lastChange?.changedBy
                ? t('Last changed {{date}} by {{user}}', {
                    date: changedAt,
                    user: lastChange.changedBy,
                  })
                : t('Last changed {{date}}', { date: changedAt })}
            </p>
          )}
        </form>
      )}
    </section>
  );
};

export default IngestionPerformanceBlock;
