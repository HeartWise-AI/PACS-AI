import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EchoModelResultMetadata,
  type EchoModelResultMetadataProps,
} from './EchoModelResultMetadata';
import { ECHO_ALIGN_MODEL_NAME, type EchoAlignResultPayload } from './echoAlignContract';
import type { EchoSrNotRead, EchoSrResultPayload } from './echoSrContract';
import type { EchoStructuredReport } from './echoReport/echoReport';
import { EchoStructuredReportView } from './echoReport/EchoStructuredReportView';
import { buildCurrentReport, isCurrentResult } from './echoReport/currentReport';
import {
  buildEarlierReport,
  hasReportContent,
  namesItsSources,
  storedSkipCode,
} from './echoReport/storedReport';

// Same structured report as PanEchoResult; the research-use banner stays at the very top.
export interface EchoAlignResultProps extends EchoModelResultMetadataProps {
  payload: EchoAlignResultPayload;
  measured?: EchoSrResultPayload | EchoSrNotRead | null;
  patientSex?: string | null;
}

function rawResult(payload: EchoAlignResultPayload): Record<string, unknown> {
  const raw = payload.raw ?? {
    diagnosis: payload.diagnosis,
    predictions: { allHeads: payload.heads },
  };
  const skipReason = payload.skipReason ? null : storedSkipCode(raw);
  return skipReason ? { ...raw, skipReason } : raw;
}

export function buildEchoAlignReport(
  payload: EchoAlignResultPayload,
  measured: EchoSrResultPayload | EchoSrNotRead | null = null,
  patientSex: string | null = null,
  modelVersion: string | null = null
): EchoStructuredReport {
  const raw = rawResult(payload);
  if (isCurrentResult(ECHO_ALIGN_MODEL_NAME, raw, modelVersion)) {
    return buildCurrentReport(ECHO_ALIGN_MODEL_NAME, payload.raw ?? raw, measured, patientSex);
  }
  return buildEarlierReport(ECHO_ALIGN_MODEL_NAME, raw, measured, patientSex);
}

export function EchoAlignResult({
  payload,
  modelName,
  modelVersion,
  status,
  measured = null,
  patientSex = null,
}: EchoAlignResultProps) {
  const { t } = useTranslation('StudyList');
  const report = useMemo(
    () => buildEchoAlignReport(payload, measured, patientSex, modelVersion),
    [payload, measured, patientSex, modelVersion]
  );
  const raw = payload.raw ?? {};
  // A study that was not run has no estimates to show, but may have a measured finding, or a stored
  // report that could not be built or read.
  const showsReport = isCurrentResult(ECHO_ALIGN_MODEL_NAME, raw, modelVersion)
    ? true
    : payload.skipReason && report.aiSkipped
      ? (report.conclusion.length > 0 && namesItsSources(raw)) ||
        !!report.notAssessed ||
        !!report.sexFinding ||
        !!report.unreadable
      : hasReportContent(report, raw);

  return (
    <section
      aria-labelledby="echoalign-result-title"
      data-testid="echoalign-result"
    >
      <EchoModelResultMetadata
        modelName={modelName}
        modelVersion={modelVersion}
        status={status}
      />

      <header className="mb-4">
        <h3
          id="echoalign-result-title"
          className="text-sm font-bold uppercase tracking-wide text-[#c5cbc5]"
        >
          {t('ProcessingEchoAlignReportTitle', {
            defaultValue: 'EchoAlign structured echo report',
          })}
        </h3>
        <p className="mt-2 text-sm text-[#c5cbc5]">
          {t('EchoReportDescription', {
            defaultValue:
              'By structure, in standard echo order: measured SR values first, then the AI estimates. The conclusion lists only positive findings.',
          })}
        </p>
      </header>

      {payload.skipReason && report.aiSkipped && (
        <p
          className="mb-5 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-[#c5cbc5]"
          role="status"
          data-testid="echoalign-skip-reason"
        >
          {payload.skipReason === 'TEE_NOT_SUPPORTED'
            ? t('EchoAlignSkipTee', {
                defaultValue: 'Not run: transesophageal echo (TEE) is not supported by EchoAlign.',
              })
            : payload.skipReason === 'STUDY_TOO_LARGE'
              ? t('EchoAlignSkipTooLarge', {
                  defaultValue:
                    'Not run: the study exceeds the size limits of this research model.',
                })
              : payload.skipReason === 'NO_VIDEO_CLIPS'
                ? t('EchoAlignSkipNoClips', {
                    defaultValue: 'Not run: no usable transthoracic echo clips in the study.',
                  })
                : t('EchoAlignSkipUnknown', {
                    defaultValue: 'Not run, for a reason that the viewer does not know.',
                  })}
        </p>
      )}

      {showsReport ? (
        <EchoStructuredReportView report={report} />
      ) : payload.skipReason ? null : (
        <p
          className="rounded-lg border border-white/10 bg-white/[0.03] px-4 py-4 text-sm text-[#c5cbc5]"
          role="status"
          data-testid="echoalign-partial-empty"
        >
          {t('ProcessingEchoNoPresentableFindings', {
            defaultValue: 'No presentable measurements or findings were returned.',
          })}
        </p>
      )}

      <p
        className="mt-5 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-xs leading-5 text-[#c5cbc5]"
        role="note"
        data-testid="echoalign-assistive-note"
      >
        {t('ProcessingEchoAlignAssistiveNote', {
          defaultValue:
            'AI-generated research estimates (EchoAlign, MBZUAI BioMedIA / iCardio.ai / DKFZ, arXiv:2611.27517). Not validated for clinical use; review the complete study.',
        })}
      </p>
    </section>
  );
}

export default EchoAlignResult;
