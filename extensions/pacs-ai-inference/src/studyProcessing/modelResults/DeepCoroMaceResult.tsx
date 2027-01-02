import React from 'react';
import { useTranslation } from 'react-i18next';
import { viewerLocale } from '@pacs-ai/extension-core/src/utils/viewerDate';
import type { DeepCoroMaceResultPayload } from './deepCoroMaceContract';
import {
  DEEP_CORO_MACE_GROUPS,
  DEEP_CORO_MACE_SUBSCORES,
  DEEP_CORO_MACE_VALIDATION,
  formatDeepCoroMaceRisk,
  formatDeepCoroMaceSubscore,
  type DeepCoroMaceRiskGroup,
} from './deepCoroMaceRisk';

export interface DeepCoroMaceResultProps {
  payload: DeepCoroMaceResultPayload;
}

// Every sentence is the one of the model's report.
const GROUP_TEXT: Record<
  DeepCoroMaceRiskGroup,
  { border: string; line: [string, string]; evidence: [string, string]; range: [string, string] }
> = {
  low: {
    border: 'border-l-[#27ae60]',
    line: [
      'ProcessingDeepCoroMaceLineLow',
      'Low risk: urgent revascularization, infarction or complete coronary occlusion within 1 year',
    ],
    evidence: [
      'ProcessingDeepCoroMaceEvidenceLow',
      'In validation, {{exams}} of {{total}} exams in this group had none of these events (NPV {{rate}}%)',
    ],
    range: ['ProcessingDeepCoroMaceRangeLow', 'low: below 0.22'],
  },
  intermediate: {
    border: 'border-l-[#e67e22]',
    line: [
      'ProcessingDeepCoroMaceLineIntermediate',
      'Intermediate risk: urgent revascularization, infarction or complete coronary occlusion within 1 year',
    ],
    evidence: [
      'ProcessingDeepCoroMaceEvidenceIntermediate',
      'In validation, {{exams}} of {{total}} exams in this group had one of these events ({{rate}}%)',
    ],
    range: ['ProcessingDeepCoroMaceRangeIntermediate', 'intermediate: 0.22 to below 0.52'],
  },
  high: {
    border: 'border-l-[#c0392b]',
    line: [
      'ProcessingDeepCoroMaceLineHigh',
      'High risk: urgent revascularization, infarction or complete coronary occlusion within 1 year',
    ],
    evidence: [
      'ProcessingDeepCoroMaceEvidenceHigh',
      'In validation, {{exams}} of {{total}} exams in this group had one of these events (PPV {{rate}}%)',
    ],
    range: ['ProcessingDeepCoroMaceRangeHigh', 'high: 0.52 or more'],
  },
};

const SUBSCORE_LABELS: Record<(typeof DEEP_CORO_MACE_SUBSCORES)[number]['key'], [string, string]> =
  {
    urgentRevascularization: [
      'ProcessingDeepCoroMaceEndpointUrgentRevascularization',
      'Urgent revascularization',
    ],
    nonFatalMyocardialInfarction: [
      'ProcessingDeepCoroMaceEndpointNonFatalMi',
      'Non-fatal myocardial infarction',
    ],
    completeCoronaryOcclusion: [
      'ProcessingDeepCoroMaceEndpointCompleteOcclusion',
      'Complete coronary occlusion',
    ],
    compositeMace: ['ProcessingDeepCoroMaceEndpointComposite', 'Composite MACE'],
  };

const COLUMNS: [string, string][] = [
  ['ProcessingDeepCoroMaceEndpoint', 'Outcome'],
  ['ProcessingDeepCoroMaceScore', 'Score'],
  ['ProcessingDeepCoroMaceAuroc', 'Validation AUROC'],
  ['ProcessingDeepCoroMaceEvents', 'Validation exams with the event'],
];

/** The risk group of the combined score, what happened to the validation exams of that group, then the subscores. */
export function DeepCoroMaceResult({ payload }: DeepCoroMaceResultProps) {
  const { t, i18n } = useTranslation('StudyList');
  const locale = viewerLocale(i18n?.language);
  const { risk } = payload;
  const text = GROUP_TEXT[risk.group];
  const say = ([key, defaultValue]: [string, string], values: Record<string, unknown> = {}) =>
    t(key, { defaultValue, ...values });
  const auroc = new Intl.NumberFormat(locale, { minimumFractionDigits: 2 });
  const subscoresTitle = say(['ProcessingDeepCoroMaceSubscores', 'Experimental subscores']);

  return (
    <section
      aria-labelledby="deepcoro-mace-title"
      data-testid="deepcoro-mace-result"
    >
      <div
        className={`rounded-lg border border-l-4 border-white/10 bg-white/[0.03] px-4 py-3 ${text.border}`}
        data-testid="deepcoro-mace-risk"
      >
        <h3
          id="deepcoro-mace-title"
          className="text-base font-bold text-white"
        >
          {say(text.line)}
        </h3>
        <p className="mt-2 text-sm text-white">
          {say(text.evidence, { ...DEEP_CORO_MACE_GROUPS[risk.group] })}
        </p>
        <p className="mt-1 text-xs text-[#c5cbc5]">
          {say(
            [
              'ProcessingDeepCoroMaceOverallRate',
              'Overall rate: {{rate}}% ({{events}} of {{total}})',
            ],
            {
              ...DEEP_CORO_MACE_VALIDATION,
            }
          )}
        </p>
        <p className="mt-1 text-xs text-[#c5cbc5]">
          {say(
            ['ProcessingDeepCoroMaceCombinedScore', 'Combined risk score {{score}} ({{range}})'],
            {
              score: formatDeepCoroMaceRisk(risk.value, locale),
              range: say(text.range),
            }
          )}
        </p>
      </div>

      <h4
        id="deepcoro-mace-subscores-title"
        className="mb-2 mt-5 text-sm font-bold text-[#78b7f5]"
      >
        {subscoresTitle}
      </h4>
      <div className="overflow-x-auto rounded-lg border border-white/10 bg-white/[0.03]">
        <table
          className="w-full border-collapse text-left text-xs"
          aria-labelledby="deepcoro-mace-subscores-title"
        >
          <thead>
            <tr className="text-[#c5cbc5]">
              {COLUMNS.map(column => (
                <th
                  key={column[0]}
                  scope="col"
                  className="px-3 py-3 font-semibold"
                >
                  {say(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DEEP_CORO_MACE_SUBSCORES.map(subscore => (
              <tr
                key={subscore.key}
                data-testid={`deepcoro-mace-endpoint-${subscore.key}`}
              >
                <th
                  scope="row"
                  className="border-t border-white/10 px-3 py-3 font-semibold text-white"
                >
                  {say(SUBSCORE_LABELS[subscore.key])}
                </th>
                <td className="border-t border-white/10 px-3 py-3 tabular-nums text-white">
                  {formatDeepCoroMaceSubscore(
                    payload.predictions.primary[subscore.key].probability,
                    locale
                  )}
                </td>
                <td className="border-t border-white/10 px-3 py-3 tabular-nums text-[#c5cbc5]">
                  {auroc.format(subscore.auroc)}
                </td>
                <td className="border-t border-white/10 px-3 py-3 tabular-nums text-[#c5cbc5]">
                  {subscore.events} / {DEEP_CORO_MACE_VALIDATION.total}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p
        className="mt-5 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-xs leading-5 text-[#c5cbc5]"
        role="note"
        data-testid="deepcoro-mace-research-note"
      >
        {say([
          'ProcessingDeepCoroMaceResearchNote',
          'Research use only. The cut-offs were chosen and measured on the same 262 validation exams, with no independent test. The cohort left out patients without a readmission date, so these rates are probably higher than in everyday patients.',
        ])}
      </p>
    </section>
  );
}

export default DeepCoroMaceResult;
