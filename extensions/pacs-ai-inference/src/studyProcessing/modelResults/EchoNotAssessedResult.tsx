import React, { useMemo } from 'react';
import { EchoModelResultMetadata } from './EchoModelResultMetadata';
import type { EchoSrNotRead, EchoSrResultPayload } from './echoSrContract';
import { buildCurrentReport, buildUnknownVersionReport } from './echoReport/currentReport';
import { ECHO_REPORT_CONFIG, languageOf } from './echoReport/echoReport';
import { EchoStructuredReportView } from './echoReport/EchoStructuredReportView';
import type { Family } from './echoReport/readResult';
import { useTranslation } from 'react-i18next';

interface EchoNotAssessedResultProps {
  family: Family;
  modelName: string;
  modelVersion: string | null;
  status: 'completed';
  payload: unknown;
  reason: 'payload' | 'version' | 'renderer';
  measured: EchoSrResultPayload | EchoSrNotRead | null;
  patientSex: string | null;
}

/**
 * A PanEcho or EchoAlign result that the viewer has no template for, or cannot read. It never shows the stored result,
 * not even folded: that has the classes ("Normal") and the numbers of the model as if they were read. The measured
 * values of the study are shown.
 */
export function EchoNotAssessedResult({
  family,
  payload,
  reason,
  measured,
  patientSex,
  ...metadata
}: EchoNotAssessedResultProps) {
  const report = useMemo(() => {
    const isRecord = typeof payload === 'object' && payload !== null && !Array.isArray(payload);
    return reason === 'version'
      ? buildUnknownVersionReport(family, measured, patientSex)
      : buildCurrentReport(
          family,
          isRecord ? (payload as Record<string, unknown>) : {},
          measured,
          patientSex
        );
  }, [family, payload, reason, measured, patientSex]);
  return (
    <section data-testid="echo-not-assessed-result">
      <EchoModelResultMetadata {...metadata} />
      <EchoStructuredReportView report={report} />
    </section>
  );
}

/** In place of a template that failed: nothing here can fail again. */
export function EchoResultFailed({
  modelName,
  modelVersion,
}: Pick<EchoNotAssessedResultProps, 'modelName' | 'modelVersion'>) {
  const { i18n } = useTranslation('StudyList');
  return (
    <div
      className="rounded-lg border border-[#f8d84a]/40 bg-[#3b351d] px-4 py-4 text-sm text-[#fff0a6]"
      role="alert"
      data-testid="echo-result-failed"
    >
      <p className="font-bold">
        {modelName}
        {modelVersion ? ` · v${modelVersion}` : ''}
      </p>
      <p className="mt-2 leading-5">
        {ECHO_REPORT_CONFIG.strings.notAssessed[languageOf(i18n?.language)]}
      </p>
    </div>
  );
}
