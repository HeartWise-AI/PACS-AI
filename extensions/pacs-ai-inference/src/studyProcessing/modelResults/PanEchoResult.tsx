import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EchoModelResultMetadata,
  type EchoModelResultMetadataProps,
} from './EchoModelResultMetadata';
import {
  PAN_ECHO_MODEL_ERROR,
  PAN_ECHO_MODEL_NAME,
  PAN_ECHO_NO_ESTIMATES,
  getPanEchoClipsUsed,
  getPanEchoNotRunCode,
  type PanEchoResultPayload,
} from './panEchoContract';
import type { EchoSrResultPayload } from './echoSrContract';
import {
  ECHO_REPORT_CONFIG,
  aiRows,
  asScreening,
  buildReport,
  languageOf,
  type EchoStructuredReport,
} from './echoReport/echoReport';
import { EchoStructuredReportView } from './echoReport/EchoStructuredReportView';
import { buildCurrentReport, isCurrentResult } from './echoReport/currentReport';
import {
  hasReportContent,
  reportSex,
  saysWhatWasAssessed,
  storedSkipCode,
  withEarlierRules,
  withStoredReport,
} from './echoReport/storedReport';

export interface PanEchoResultProps extends EchoModelResultMetadataProps {
  payload: PanEchoResultPayload;
  // The study's measured echo SR values (echo-sr-measurements), shown first in each section.
  measured?: EchoSrResultPayload | null;
  // DICOM PatientSex ('M' / 'F'), for sex-specific cut-offs; the sex the model stored when unknown.
  patientSex?: string | null;
}

// The reasons PanEcho gives that the shared thresholds file does not word.
const PAN_ECHO_REPORT_CONFIG = withEarlierRules({
  ...ECHO_REPORT_CONFIG,
  strings: {
    ...ECHO_REPORT_CONFIG.strings,
    skipReasons: {
      ...ECHO_REPORT_CONFIG.strings.skipReasons,
      NO_STANDARD_TTE_VIEWS: {
        en: 'no standard transthoracic view (A2C, A4C, A5C, PLAX, PSAX)',
        fr: 'aucune coupe transthoracique standard (A2C, A4C, A5C, PLAX, PSAX)',
      },
      [PAN_ECHO_MODEL_ERROR]: {
        en: 'the model reported an error',
        fr: 'le modèle a signalé une erreur',
      },
      [PAN_ECHO_NO_ESTIMATES]: {
        en: 'the model returned no estimate',
        fr: "le modèle n'a retourné aucune estimation",
      },
    },
  },
});

// Whether the report has a value of the model to show.
const hasEstimates = (raw: Record<string, unknown>) =>
  aiRows(PAN_ECHO_MODEL_NAME, raw).some(row => row.display !== '—') ||
  asScreening(PAN_ECHO_MODEL_NAME, raw) !== null;

// The stored result as returned; tests and older callers may pass only the parsed fields.
// The report reads the skip code at the top level, PanEcho puts it in its view selection.
// From 1.3.1 the result says itself when nothing was assessed.
function rawResult(payload: PanEchoResultPayload): Record<string, unknown> {
  const raw = payload.raw ?? { diagnosis: payload.diagnosis, predictions: payload.predictions };
  const skipReason =
    getPanEchoNotRunCode(payload) ??
    storedSkipCode(raw) ??
    (hasEstimates(raw) || saysWhatWasAssessed(raw) ? null : PAN_ECHO_NO_ESTIMATES);
  return skipReason ? { ...raw, skipReason } : raw;
}

export function buildPanEchoReport(
  payload: PanEchoResultPayload,
  measured: EchoSrResultPayload | null = null,
  patientSex: string | null = null,
  modelVersion: string | null = null
): EchoStructuredReport {
  if (isCurrentResult(PAN_ECHO_MODEL_NAME, payload.raw ?? {}, modelVersion)) {
    const skipReason = getPanEchoNotRunCode(payload);
    return buildCurrentReport(
      PAN_ECHO_MODEL_NAME,
      { ...payload.raw, ...(skipReason ? { skipReason } : {}) },
      measured,
      patientSex,
      PAN_ECHO_REPORT_CONFIG
    );
  }
  const raw = rawResult(payload);
  const cfg = PAN_ECHO_REPORT_CONFIG;
  const report = buildReport(PAN_ECHO_MODEL_NAME, raw, measured, reportSex(patientSex, raw), cfg);
  return withStoredReport(report, raw, measured, cfg);
}

export function PanEchoResult({
  payload,
  modelName,
  modelVersion,
  status,
  measured = null,
  patientSex = null,
}: PanEchoResultProps) {
  const { t, i18n } = useTranslation('StudyList');
  const report = useMemo(
    () => buildPanEchoReport(payload, measured, patientSex, modelVersion),
    [payload, measured, patientSex, modelVersion]
  );
  const notRun = report.aiSkipped?.reason[languageOf(i18n?.language)];
  const clips = notRun ? null : getPanEchoClipsUsed(payload);

  return (
    <section
      aria-labelledby="panecho-result-title"
      data-testid="panecho-result"
    >
      <EchoModelResultMetadata
        modelName={modelName}
        modelVersion={modelVersion}
        status={status}
      />

      <header className="mb-4">
        <h3
          id="panecho-result-title"
          className="text-sm font-bold uppercase tracking-wide text-[#c5cbc5]"
        >
          {t('ProcessingPanEchoReportTitle', { defaultValue: 'PanEcho structured echo report' })}
        </h3>
        <p className="mt-2 text-sm text-[#c5cbc5]">
          {t('EchoReportDescription', {
            defaultValue:
              'By structure, in standard echo order: measured SR values first, then the AI estimates. The conclusion lists only positive findings.',
          })}
        </p>
        {clips && (
          <p
            className="mt-1 text-xs text-[#c5cbc5]"
            data-testid="panecho-clips-used"
          >
            {t('PanEchoClipsUsed', {
              used: clips.used,
              total: clips.total,
              defaultValue: 'Clips used: {{used}} of {{total}}',
            })}
            {clips.views && ` (${clips.views})`}
          </p>
        )}
      </header>

      {notRun && (
        <p
          className="mb-5 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-[#c5cbc5]"
          role="status"
          data-testid="panecho-not-run"
        >
          {t('PanEchoNotRun', {
            reason: notRun,
            defaultValue: 'No PanEcho estimates: {{reason}}.',
          })}
        </p>
      )}

      {isCurrentResult(PAN_ECHO_MODEL_NAME, payload.raw ?? {}, modelVersion) ||
      hasReportContent(report, payload.raw ?? {}) ? (
        <EchoStructuredReportView report={report} />
      ) : notRun ? null : (
        <p
          className="rounded-lg border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-[#c5cbc5]"
          role="status"
          data-testid="panecho-partial-empty"
        >
          {t('ProcessingEchoNoPresentableFindings', {
            defaultValue: 'No presentable measurements or findings were returned.',
          })}
        </p>
      )}

      <p
        className="mt-5 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-xs leading-5 text-[#c5cbc5]"
        role="note"
        data-testid="panecho-assistive-note"
      >
        {t('ProcessingPanEchoAssistiveNote', {
          defaultValue:
            'AI-generated echocardiographic estimates. Review the complete study and clinical context before use.',
        })}
      </p>
    </section>
  );
}

export default PanEchoResult;
