import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CONCLUSION_NOTICES,
  ECHO_REPORT_CONFIG,
  NOT_LISTED,
  MODEL_ECHOALIGN,
  formatNumber,
  incompleteLine,
  formatPercent,
  languageOf,
  sexNeededText,
  type AiRow,
  type AsScreening,
  type EchoStructuredReport,
  type Lang,
  type NotAssessed,
  type ReportSection,
} from './echoReport';
import {
  aiRowText,
  asGradeText,
  findingText,
  measuredRowLabel,
  measuredRowText,
} from './echoReportFr';

// Structured echo report: sections in echo order (measured SR values first, then AI estimates),
// the aortic valve as one subsection, and the conclusion of positive findings at the end.
export interface EchoStructuredReportViewProps {
  report: EchoStructuredReport;
}

function useLang(): Lang {
  const translation = useTranslation('StudyList') as { i18n?: { language?: string } };
  return languageOf(translation.i18n?.language);
}

function gradeTone(grade: string | null): string {
  switch (grade) {
    case 'severe':
      return 'border-red-400/60 bg-red-500/15 text-red-200';
    case 'moderate':
      return 'border-orange-400/60 bg-orange-500/15 text-orange-100';
    case 'mild':
      return 'border-yellow-300/50 bg-yellow-400/10 text-yellow-100';
    default:
      return 'border-green-400/50 bg-green-500/10 text-green-100';
  }
}

function SourceTag({ source }: { source: 'measured' | 'ai' }) {
  const lang = useLang();
  const strings = ECHO_REPORT_CONFIG.strings;
  const text = source === 'measured' ? strings.measured[lang] : strings.aiEstimate[lang];
  return (
    <span
      className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
        source === 'measured' ? 'bg-[#78b7f5]/20 text-[#9fd0ff]' : 'bg-white/10 text-[#c5cbc5]'
      }`}
      data-testid={`echo-report-tag-${source}`}
    >
      {text}
    </span>
  );
}

// 0.40 -> "0.4", 23.10 -> "23.1", 10.00 -> "10".
function trimmed(value: number, lang: Lang): string {
  return formatNumber(value, 2, lang)
    .replace(/([.,]\d*[1-9])0+$/, '$1')
    .replace(/[.,]0+$/, '');
}

// A yes/no output: EchoAlign says called or not, PanEcho gives its class names 1.0 and 0.0
// (elevated LVOT and RA pressure). An output flagged by a cut-off below the one of its class
// name (bicuspid valve) is called too, whatever the name. Null for any other output.
function calledOf(row: AiRow): boolean | null {
  if (row.value !== undefined && row.value !== null) {
    return null;
  }
  if (
    row.display === 'called' ||
    row.display === '1.0' ||
    (row.flagged && !row.detail && row.display === 'Normal')
  ) {
    return true;
  }
  return row.display === 'not called' || row.display === '0.0' ? false : null;
}

function aiRowDetail(row: AiRow, lang: Lang): string | null {
  const parts: string[] = [];
  if (row.band !== null && row.band !== undefined) {
    parts.push(`± ${trimmed(row.band, lang)}${row.unit ? ` ${row.unit}` : ''}`);
  }
  if (row.probability !== null && row.probability !== undefined) {
    let text = formatPercent(row.probability) as string;
    if (row.threshold !== null && row.threshold !== undefined) {
      text += ` (${ECHO_REPORT_CONFIG.strings.threshold[lang]} ${formatPercent(row.threshold)})`;
    }
    parts.push(text);
  }
  if (row.detail) {
    parts.push(row.detail[lang]);
  }
  return parts.length ? parts.join(' · ') : null;
}

// A label is never narrower than its longest word (no "min-w-0"), so a long value has to wrap.
const ROW_VALUE_CLASS = 'max-w-[60%] min-w-0 break-words text-right tabular-nums';

function MeasuredGrade({ grade }: { grade: NonNullable<ReportSection['measuredGrade']> }) {
  const { t } = useTranslation('StudyList');
  const lang = useLang();
  const basis = Array.isArray(grade.basis) ? (grade.basis as string[]) : [];
  return (
    <div
      className={`mb-2 rounded-lg border px-3 py-2 ${gradeTone(grade.grade)}`}
      data-testid="echo-report-as-grade"
      data-grade={grade.grade ?? ''}
    >
      <p className="text-sm font-bold">
        {(lang === 'fr' ? grade.fr : grade.en) ?? grade.en}
        <SourceTag source="measured" />
      </p>
      <p className="mt-1 text-xs opacity-90">
        {t('EchoSrGradingDerived', {
          defaultValue:
            'Derived from the measured Doppler values (guideline thresholds), not a physician read.',
        })}
        {basis.length ? ` ${basis.map(item => asGradeText(item, lang)).join(' · ')}` : ''}
      </p>
      {typeof grade.avaNote === 'string' && grade.avaNote && (
        <p className="mt-1 text-xs font-semibold">{asGradeText(grade.avaNote, lang)}</p>
      )}
    </div>
  );
}

function AsScreeningBlock({ screening, model }: { screening: AsScreening; model: string | null }) {
  const { t } = useTranslation('StudyList');
  const lang = useLang();
  const pct = (value: number | null | undefined) => formatPercent(value) ?? '—';
  // The rows, their order and their words are those of _as_block in html_parser.py of the models.
  const vmax =
    screening.vmax === null
      ? '—'
      : `${formatNumber(screening.vmax, 1, lang)} m/s${
          typeof screening.vmaxBand === 'number' ? ` ± ${trimmed(screening.vmaxBand, lang)}` : ''
        }`;
  const isEchoAlign = model === MODEL_ECHOALIGN;
  const calibrated = screening.calibratedLabel;
  // What is said of the released classifier: its call (not in every earlier result) and its threshold.
  const classifier = [
    screening.moderateOrSevereCalled === undefined
      ? null
      : screening.moderateOrSevereCalled
        ? t('EchoReportCalled', { defaultValue: 'Flagged' })
        : t('EchoReportNotCalled', { defaultValue: 'Not flagged' }),
    typeof screening.threshold === 'number'
      ? `${ECHO_REPORT_CONFIG.strings.threshold[lang]} ${formatPercent(screening.threshold)}`
      : null,
  ].filter(Boolean);
  return (
    <div
      className="my-2 rounded-lg border border-orange-400/40 bg-orange-500/[0.06] px-3 py-2"
      data-testid="echo-report-as-screening"
    >
      <p className="mb-1 text-xs font-bold uppercase tracking-wide text-orange-200">
        {t('EchoReportAsScreeningTitle', { defaultValue: 'Aortic stenosis screening' })}
        <SourceTag source="ai" />
      </p>
      {calibrated && (
        <p
          className="mb-1"
          data-testid="echo-report-as-calibrated"
        >
          <span className="text-xs font-semibold text-[#c5cbc5]">
            {t('PanEchoAsCalibratedLabel', { defaultValue: 'MHI-calibrated screening label' })}
            {': '}
          </span>
          <span className="text-sm font-bold text-white">
            {calibrated === 'Significant AS likely, severe possible'
              ? t('PanEchoAsCalibratedSevere', {
                  defaultValue: 'Significant AS likely, severe possible',
                })
              : calibrated === 'Significant AS likely'
                ? t('PanEchoAsCalibratedSignificant', { defaultValue: 'Significant AS likely' })
                : t('PanEchoAsCalibratedNone', { defaultValue: 'No significant AS suspected' })}
          </span>
        </p>
      )}
      <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-3">
        {isEchoAlign && screening.grade && (
          <div
            className={screening.flagged ? 'bg-orange-500/15 rounded px-1' : ''}
            data-testid="echo-report-as-ai-grade"
            data-flagged={screening.flagged ? 'true' : 'false'}
          >
            <dt className="text-xs text-[#c5cbc5]">
              {t('EchoReportAsGrade', { defaultValue: 'AS grade (released grade cuts)' })}
            </dt>
            <dd className={`font-bold ${screening.flagged ? 'text-orange-200' : 'text-white'}`}>
              {aiRowText({ key: 'aortic_stenosis_grade', display: screening.grade }, lang)}
            </dd>
          </div>
        )}
        <div data-testid="echo-report-as-severe">
          <dt className="text-xs text-[#c5cbc5]">
            {t('PanEchoAsSevere', { defaultValue: 'P(severe AS)' })}
          </dt>
          <dd className="font-bold tabular-nums text-white">{pct(screening.pSevere)}</dd>
        </div>
        <div
          className={screening.flagged && !screening.grade ? 'bg-orange-500/15 rounded px-1' : ''}
          data-testid="echo-report-as-any"
        >
          <dt className="text-xs text-[#c5cbc5]">
            {t('PanEchoAsAny', { defaultValue: 'P(any AS)' })}
          </dt>
          <dd className="font-bold tabular-nums text-white">{pct(screening.pAny)}</dd>
        </div>
        {isEchoAlign && typeof screening.pModerateOrSevere === 'number' && (
          <div data-testid="echo-report-as-moderate-or-severe">
            <dt className="text-xs text-[#c5cbc5]">
              {t('EchoReportAsModerateOrSevere', {
                defaultValue: 'P(moderate or severe AS), released classifier',
              })}
            </dt>
            <dd className="font-bold tabular-nums text-white">
              {pct(screening.pModerateOrSevere)}
              {classifier.length ? ` (${classifier.join(', ')})` : ''}
            </dd>
          </div>
        )}
        {(screening.vmax !== null || screening.vmaxUncorrected !== null) && (
          <div data-testid="echo-report-as-vmax">
            <dt className="text-xs text-[#c5cbc5]">
              {screening.vmaxUncorrected === null
                ? t('PanEchoAvVmaxEstimate', { defaultValue: 'AV peak velocity (AI estimate)' })
                : t('PanEchoAvVmaxCalibrated', {
                    defaultValue: 'AV peak velocity (AI estimate, MHI-calibrated)',
                  })}
            </dt>
            <dd className="font-bold tabular-nums text-white">{vmax}</dd>
            {screening.vmaxDetail && (
              <dd
                className="text-xs text-[#c5cbc5]"
                data-testid="echo-report-as-vmax-detail"
              >
                {screening.vmaxDetail[lang]}
              </dd>
            )}
            {screening.vmaxUncorrected !== null && (
              <dd
                className="text-xs text-[#c5cbc5]"
                data-testid="echo-report-as-vmax-uncorrected"
              >
                {t('PanEchoAvVmaxUncorrected', {
                  defaultValue: 'uncorrected model output {{value}} m/s',
                  value: formatNumber(screening.vmaxUncorrected, 1, lang),
                })}
              </dd>
            )}
          </div>
        )}
      </dl>
      <p
        className="mt-1 text-xs leading-5 text-orange-100"
        data-testid="echo-report-as-note"
      >
        {isEchoAlign
          ? t('EchoAlignAsScreeningNote', {
              defaultValue:
                'Screening scores, not a diagnosis. EchoAlign reads the 2D and colour clips, without the Doppler spectra: the AV peak velocity and gradients are AI estimates compressed towards the middle of the range, and on MHI the severe grade was never called. Use the measured Doppler values (Vmax, mean gradient, valve area).',
            })
          : calibrated
            ? t('PanEchoAsCalibratedNote', {
                defaultValue:
                  "Screening label, not a diagnosis. 'Significant AS likely' means moderate or severe aortic stenosis is likely; the threshold and the AV peak velocity correction were fitted on MHI echos only (MHI locked test: sensitivity 0.81, specificity 0.91 against echos without AS). PanEcho reads the 2D clips only, without the Doppler spectra, and a negative label does not rule out aortic stenosis. Use the measured Doppler values (Vmax, mean gradient, valve area).",
              })
            : t('PanEchoAsScreeningNote', {
                defaultValue:
                  'Screening scores, not a diagnosis. PanEcho reads the 2D clips only, without the Doppler spectra: the AV peak velocity is an AI estimate that under-estimates severe AS, and a low score does not rule out aortic stenosis. Use the measured Doppler values (Vmax, mean gradient, valve area).',
              })}
      </p>
    </div>
  );
}

function SectionView({ section, model }: { section: ReportSection; model: string | null }) {
  const { t } = useTranslation('StudyList');
  const lang = useLang();
  const isValve = section.group === 'valves';
  return (
    <section
      aria-labelledby={`echo-report-section-${section.id}-title`}
      data-testid={`echo-report-section-${section.id}`}
      className={isValve ? 'ml-3 border-l border-white/10 pl-3' : ''}
    >
      <h4
        id={`echo-report-section-${section.id}-title`}
        className="mb-2 text-xs font-bold uppercase tracking-wide text-[#78b7f5]"
      >
        {section.title[lang]}
      </h4>
      {section.measuredGrade && <MeasuredGrade grade={section.measuredGrade} />}
      {section.measured.length > 0 && (
        <dl
          className="mb-2 grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg border border-[#78b7f5]/30 bg-[#78b7f5]/[0.05] px-3 py-2 text-sm sm:grid-cols-2"
          data-testid={`echo-report-measured-${section.id}`}
        >
          {section.measured.map((row, index) => (
            <div
              key={`${row.label}-${index}`}
              className="flex min-w-0 justify-between gap-2"
              data-testid="echo-report-measured-row"
            >
              <dt className="text-xs text-[#c5cbc5]">{measuredRowLabel(row, lang)}</dt>
              <dd className={`${ROW_VALUE_CLASS} font-bold text-white`}>
                {measuredRowText(row, lang)}
              </dd>
            </div>
          ))}
          <div className="sm:col-span-2">
            <SourceTag source="measured" />
          </div>
        </dl>
      )}
      {section.asScreening && (
        <AsScreeningBlock
          screening={section.asScreening}
          model={model}
        />
      )}
      {section.ai.length > 0 && (
        <dl
          className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-sm sm:grid-cols-2"
          data-testid={`echo-report-ai-${section.id}`}
        >
          {section.ai.map(row => {
            const detail = aiRowDetail(row, lang);
            const called = calledOf(row);
            return (
              <div
                key={row.key}
                className={`flex min-w-0 justify-between gap-2 ${row.flagged ? 'bg-orange-500/15 rounded px-1' : ''}`}
                data-testid="echo-report-ai-row"
                data-flagged={row.flagged ? 'true' : 'false'}
              >
                <dt className="text-xs text-[#c5cbc5]">{row.label[lang]}</dt>
                <dd
                  className={`${ROW_VALUE_CLASS} ${row.flagged ? 'font-bold text-orange-200' : 'font-semibold text-white'}`}
                >
                  {called === true
                    ? t('EchoReportCalled', { defaultValue: 'Flagged' })
                    : called === false
                      ? t('EchoReportNotCalled', { defaultValue: 'Not flagged' })
                      : aiRowText(row, lang)}
                  {detail && (
                    <span className="block text-[10px] font-normal text-[#c5cbc5]">{detail}</span>
                  )}
                </dd>
              </div>
            );
          })}
          <div className="sm:col-span-2">
            <SourceTag source="ai" />
          </div>
        </dl>
      )}
      {section.notes.map((note, index) => (
        <p
          key={index}
          className="mt-2 rounded border border-orange-400/30 bg-orange-500/[0.06] px-3 py-2 text-xs text-orange-100"
          data-testid="echo-report-discordance"
        >
          {findingText(note, lang)}
        </p>
      ))}
    </section>
  );
}

/** What the model flagged in a result whose report it could not build. */
function AiFlagged({ notAssessed }: { notAssessed: NotAssessed }) {
  const { t } = useTranslation('StudyList');
  const lang = useLang();
  return (
    <>
      {notAssessed.aiFlagged.length > 0 && (
        <>
          <p className="mt-2 text-xs font-bold text-[#c5cbc5]">
            {t('EchoReportAiFlagged', {
              defaultValue: 'Flagged by the AI, not interpreted by this report',
            })}
          </p>
          <ul className="space-y-1 text-sm text-white">
            {notAssessed.aiFlagged.map((line, index) => (
              <li
                key={index}
                data-testid="echo-report-ai-flagged-item"
              >
                {findingText(line, lang)}
              </li>
            ))}
          </ul>
        </>
      )}
      {!notAssessed.complete && (
        <p
          className="mt-2 text-xs text-[#c5cbc5]"
          data-testid="echo-report-ai-flagged-incomplete"
        >
          {t('EchoReportAiFlaggedIncomplete', {
            defaultValue:
              'Some AI results could not be read: what the AI flagged may be incomplete here.',
          })}
        </p>
      )}
    </>
  );
}

/** Why the conclusion may lack a finding, or does not say that there is none. */
function ConclusionNotices({ report }: EchoStructuredReportViewProps) {
  const { t } = useTranslation('StudyList');
  const lang = useLang();
  const { unreadable, sexNeeded, notAssessed } = report;
  const className = 'mt-2 text-sm font-semibold text-orange-100';
  return (
    <>
      {unreadable?.ai && notAssessed?.complete !== false && (
        <p
          className={className}
          data-testid="echo-report-ai-unreadable"
        >
          {t('EchoReportAiUnreadable', { defaultValue: CONCLUSION_NOTICES.aiUnreadable.en })}
        </p>
      )}
      {unreadable?.stored && (
        <p
          className={className}
          data-testid="echo-report-stored-unreadable"
        >
          {t('EchoReportStoredUnreadable', {
            defaultValue: CONCLUSION_NOTICES.storedUnreadable.en,
          })}
        </p>
      )}
      {!!sexNeeded?.length && (
        <p
          className={className}
          data-testid="echo-report-sex-needed"
        >
          {t('EchoReportSexNeeded', {
            values: findingText(
              { en: sexNeededText(sexNeeded, 'en'), fr: sexNeededText(sexNeeded, 'fr') },
              lang
            ),
            defaultValue: CONCLUSION_NOTICES.sexNeeded.en,
          })}
        </p>
      )}
      {report.sexCutOffs && (
        <p
          className={className}
          data-testid="echo-report-sex-cut-offs"
        >
          {findingText(report.sexCutOffs, lang)}
        </p>
      )}
    </>
  );
}

export function EchoStructuredReportView({ report }: EchoStructuredReportViewProps) {
  const incomplete = incompleteLine(report);
  const lang = useLang();
  const strings = ECHO_REPORT_CONFIG.strings;
  const groups = ECHO_REPORT_CONFIG.groups as Record<string, { en: string; fr: string }>;
  // Not a finding: it says that a highlighted row has no line.
  const pointer = report.conclusion.find(item => item.concept === NOT_LISTED);
  const findings = report.conclusion.filter(item => item !== pointer);
  let valvesShown = false;
  return (
    <div
      className="space-y-4"
      data-testid="echo-structured-report"
      data-thresholds-version={report.thresholdsVersion}
    >
      {report.sections.map(section => {
        const header =
          section.group === 'valves' && !valvesShown ? (
            <h4
              key="valves-header"
              className="text-xs font-bold uppercase tracking-wide text-[#78b7f5]"
              data-testid="echo-report-group-valves"
            >
              {groups.valves[lang]}
            </h4>
          ) : null;
        if (section.group === 'valves') {
          valvesShown = true;
        }
        return (
          <React.Fragment key={section.id}>
            {header}
            <SectionView
              section={section}
              model={report.model}
            />
          </React.Fragment>
        );
      })}

      <section
        aria-labelledby="echo-report-conclusion-title"
        className="rounded-lg border border-[#3ef1d1]/40 bg-[#3ef1d1]/[0.05] px-4 py-3"
        data-testid="echo-report-conclusion"
      >
        <h4
          id="echo-report-conclusion-title"
          className="mb-2 text-xs font-bold uppercase tracking-wide text-[#3ef1d1]"
        >
          {strings.conclusionTitle[lang]}
        </h4>
        {report.notAssessed && (
          <p
            className="mb-1 text-sm font-semibold text-white"
            data-testid="echo-report-not-assessed"
          >
            {report.notAssessed.text[lang]}
          </p>
        )}
        {report.noAbnormalityText && (
          <p
            className="text-sm font-semibold text-white"
            data-testid="echo-report-no-abnormality"
          >
            {report.noAbnormalityText[lang]}
          </p>
        )}
        {(findings.length > 0 || report.sexFinding) && (
          <ul className="space-y-1 text-sm text-white">
            {report.sexFinding && (
              <li
                className="font-semibold text-orange-100"
                data-testid="echo-report-sex-finding"
              >
                {findingText(report.sexFinding, lang)}
              </li>
            )}
            {findings.map((item, index) => (
              <li
                key={`${item.concept}-${index}`}
                data-testid="echo-report-conclusion-item"
                data-source={item.source}
                data-structure={item.structure}
              >
                <span className="font-bold">{item.structureLabel[lang]}</span>
                {' — '}
                {findingText(item.text, lang)}
              </li>
            ))}
          </ul>
        )}
        {pointer && (
          <p
            className="mt-2 text-sm italic text-[#c5cbc5]"
            data-testid="echo-report-conclusion-note"
          >
            {pointer.text[lang]}
          </p>
        )}
        {incomplete && (
          <p
            className="mt-2 text-sm font-semibold text-orange-100"
            data-testid="echo-report-incomplete"
          >
            {incomplete[lang]}
          </p>
        )}
        {report.notAssessed && <AiFlagged notAssessed={report.notAssessed} />}
        <ConclusionNotices report={report} />
        <p className="mt-2 text-[11px] text-[#c5cbc5]">
          {report.hasMeasured ? `${strings.measuredSource[lang]} ` : ''}
          {report.hasMeasured && report.sexUnknown && !report.sexNeeded
            ? strings.sexUnknown[lang]
            : ''}
        </p>
      </section>
    </div>
  );
}

export default EchoStructuredReportView;
