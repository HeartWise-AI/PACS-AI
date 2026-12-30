import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  StudyProcessingStatus,
  StudyProcessingUpdated,
} from '@pacs-ai/extension-inference/src/studyProcessing';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import type { HeadlineText, StudyHeadline } from '@pacs-ai/extension-core/src/studyList/headlines';
import {
  isProvisional,
  PROVISIONAL_NAMESPACE,
  provisionalWord,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import {
  formatViewerDICOMDate,
  formatViewerDICOMDateTime,
} from '@pacs-ai/extension-core/src/utils/viewerDate';
import type { WorklistSort, WorklistSortKey } from '../sortStudies';
import type { WorklistColumnKey } from '../worklistViewPreferences';
import type { StudyHeadlinesView } from './useStudyHeadlines';

export interface StudyRow {
  studyInstanceUID: string;
  patientName?: string | null;
  patientId?: string | null;
  studyDate?: string | null;
  studyTime?: string | null;
  studyDescription?: string | null;
  modalitiesInStudy?: string | null;
  accessionNumber?: string | null;
  numberOfStudyRelatedSeries?: string | number | null;
}

const EXAM_COLUMNS: readonly WorklistColumnKey[] = [
  'studyDescription',
  'modalitiesInStudy',
  'numberOfStudyRelatedSeries',
  'accessionNumber',
];

/** The text of the viewer's language, French or English. */
export const headlineIn = (text: HeadlineText, language: string | undefined) =>
  language?.startsWith('fr') ? text.fr : text.en;

/** White for what the server calls abnormal, and quiet for all else. */
export const levelClassName = (level: StudyHeadline['level']) =>
  level === 'abnormal' ? 'text-white' : 'text-white/60';

const twoLines: React.CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  overflow: 'hidden',
};

function Header({
  columns,
  label,
  sort,
  onSort,
  labels,
  className = '',
}: {
  /** The first one is sorted by the header; the others, shown under it, by the columns menu. */
  columns: readonly WorklistSortKey[];
  label: string;
  sort: WorklistSort;
  onSort: (column: WorklistSortKey) => void;
  labels: Record<WorklistColumnKey, string>;
  className?: string;
}) {
  const active = columns.includes(sort.key);
  // "Patient, MRN": sorted by what is on the second line.
  const text = active && sort.key !== columns[0] ? `${label}, ${labels[sort.key]}` : label;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`px-3 text-left text-[13px] font-normal ${active ? 'text-white' : 'text-white/60'} ${className}`}
    >
      <button
        type="button"
        className="focus-visible:ring-primary inline-flex max-w-full items-center gap-1.5 rounded text-left hover:text-white focus:outline-none focus-visible:ring-2"
        onClick={() => onSort(columns[0])}
        title={text}
      >
        <span className="truncate">{text}</span>
        <span aria-hidden="true">{active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}</span>
      </button>
    </th>
  );
}

export interface StudyTableProps {
  rows: StudyRow[];
  emptyText: string;
  isColumnVisible: (column: WorklistColumnKey) => boolean;
  labels: Record<WorklistColumnKey, string>;
  sort: WorklistSort;
  onSort: (column: WorklistSortKey) => void;
  /** Null when studies cannot be selected. */
  selectAll: React.ReactNode | null;
  renderSelect: (row: StudyRow) => React.ReactNode;
  isSelected: (row: StudyRow) => boolean;
  isOpen: (row: StudyRow) => boolean;
  onToggle: (row: StudyRow) => void;
  renderDetails: (row: StudyRow) => React.ReactNode;
  /** Under the patient: the chip of an uploaded study. */
  renderChip: (row: StudyRow) => React.ReactNode;
  tourIdOf: (row: StudyRow) => string | undefined;
  getStudySummary: (studyInstanceUID: string) => StudyProcessingSummary | null | undefined;
  onRetryStatus: () => void;
  headlines: StudyHeadlinesView;
  showMainResult: boolean;
}

/** The studies of the page: one row each, two lines in the first columns, no space between. */
export function StudyTable({
  rows,
  emptyText,
  isColumnVisible,
  labels,
  sort,
  onSort,
  selectAll,
  renderSelect,
  isSelected,
  isOpen,
  onToggle,
  renderDetails,
  renderChip,
  tourIdOf,
  getStudySummary,
  onRetryStatus,
  headlines,
  showMainResult,
}: StudyTableProps) {
  const { t, i18n } = useTranslation('StudyList');
  const { t: tProvisional } = useTranslation(PROVISIONAL_NAMESPACE);
  const examColumns = EXAM_COLUMNS.filter(isColumnVisible);
  const headerProps = { sort, onSort, labels };
  const columnCount =
    1 +
    [
      selectAll !== null,
      examColumns.length > 0,
      isColumnVisible('studyDate'),
      showMainResult,
      isColumnVisible('processingStatus'),
      isColumnVisible('processingUpdated'),
    ].filter(Boolean).length;

  const examParts = (row: StudyRow) => {
    const series = String(row.numberOfStudyRelatedSeries ?? '').trim();
    return [
      isColumnVisible('modalitiesInStudy') && row.modalitiesInStudy?.replace(/\\/g, '/'),
      isColumnVisible('numberOfStudyRelatedSeries') &&
        /^\d+$/.test(series) &&
        t('StudyListSeries', { count: Number(series), defaultValue: '{{count}} series' }),
      isColumnVisible('accessionNumber') && row.accessionNumber,
    ].filter(Boolean) as string[];
  };

  const mainResult = (row: StudyRow) => {
    const study = headlines.studies[row.studyInstanceUID];
    const isProvisionalByStatus = isProvisional(getStudySummary(row.studyInstanceUID));
    const provisionalMark = !(isProvisionalByStatus && isColumnVisible('processingStatus')) && (
      <span className="block text-[12px] text-[#facc15]">{provisionalWord(tProvisional)}</span>
    );
    if (isProvisionalByStatus) {
      // Whatever was read: it is of before, or of a part of the exam.
      return (
        <>
          <span className="text-white/60">—</span>
          {provisionalMark}
        </>
      );
    }
    if (study === undefined) {
      // Not known: not the same as no result.
      return headlines.notLoaded.includes(row.studyInstanceUID) ? (
        <span className="text-[13px] text-white/60">
          {t('StudyResultsNotLoaded', { defaultValue: 'Not loaded' })}
        </span>
      ) : (
        <span className="text-white/40">
          <span aria-hidden="true">…</span>
          <span className="sr-only">
            {t('StudyResultsLoading', { defaultValue: 'Loading results…' })}
          </span>
        </span>
      );
    }
    const text = study?.headline ? headlineIn(study.headline, i18n.language) : null;
    // Results without a main one: said without a word on what they are.
    const count = study?.lines.length ?? 0;
    const others = count
      ? t('StudyResultsSeeDetails', { count, defaultValue: '{{count}} results, see details' })
      : study && !study.provisional
        ? t('StudyResultsAvailable', { defaultValue: 'Results available' })
        : '—';
    return (
      <>
        {study && text ? (
          <span
            className={`text-[14px] font-medium ${levelClassName(study.level)}`}
            style={twoLines}
            title={text}
          >
            {text}
          </span>
        ) : (
          <span className={`text-white/60 ${study ? 'text-[14px]' : ''}`}>{others}</span>
        )}
        {study?.provisional && provisionalMark}
      </>
    );
  };

  return (
    <table className="study-list-v2-table w-full min-w-[920px] table-fixed border-none bg-transparent">
      <thead className="sticky top-[var(--worklist-header-top)] z-20 bg-[#151815]">
        <tr className="h-11 bg-[#151815] shadow-[inset_0_-1px_0_rgba(255,255,255,0.14)]">
          {selectAll !== null && <th className="w-[44px] px-3 text-left">{selectAll}</th>}
          <Header
            {...headerProps}
            columns={['patientName', 'patientId']}
            label={t('StudyListPatient', { defaultValue: 'Patient' })}
            className={`!pl-9 ${showMainResult || examColumns.length > 0 ? 'w-[16%]' : ''}`}
          />
          {examColumns.length > 0 && (
            <Header
              {...headerProps}
              columns={examColumns}
              label={t('StudyListExam', { defaultValue: 'Exam' })}
              className={showMainResult ? 'w-[18%]' : ''}
            />
          )}
          {isColumnVisible('studyDate') && (
            <Header
              {...headerProps}
              columns={['studyDate']}
              label={t('StudyListDate', { defaultValue: 'Date' })}
              className="w-[124px]"
            />
          )}
          {showMainResult && (
            <th
              scope="col"
              className="px-3 text-left text-[13px] font-normal text-white/60"
            >
              {t('StudyListMainResult', { defaultValue: 'Main result' })}
            </th>
          )}
          {isColumnVisible('processingStatus') && (
            <Header
              {...headerProps}
              columns={['processingStatus']}
              label={labels.processingStatus}
              className="w-[17%]"
            />
          )}
          {isColumnVisible('processingUpdated') && (
            <Header
              {...headerProps}
              columns={['processingUpdated']}
              label={labels.processingUpdated}
              className="w-[112px] !text-right"
            />
          )}
        </tr>
      </thead>
      <tbody className="bg-transparent">
        {rows.length === 0 && (
          <tr>
            <td
              colSpan={columnCount}
              className="px-3 py-10 text-center text-base text-white/70"
            >
              {emptyText}
            </td>
          </tr>
        )}
        {rows.map(row => {
          const uid = row.studyInstanceUID;
          const open = isOpen(row);
          const parts = examParts(row);
          const exam = parts.join(', ');
          const patientId = String(row.patientId ?? '');
          const description = isColumnVisible('studyDescription') ? row.studyDescription : '';
          const shade = open || isSelected(row) ? 'bg-white/[0.06]' : 'bg-transparent';
          return (
            <React.Fragment key={uid}>
              <tr
                className={`expandable-row h-14 text-white ${shade} ${open ? '' : 'border-b border-white/10'}`}
                data-tour-id={tourIdOf(row)}
              >
                {selectAll !== null && <td className="px-3 py-1.5">{renderSelect(row)}</td>}
                <td className="min-w-0 py-1.5 pr-3">
                  <div className="relative pl-9">
                    <button
                      type="button"
                      className="hover:text-primary focus-visible:ring-primary block max-w-full rounded text-left text-[15px] font-medium focus:outline-none focus-visible:ring-2"
                      aria-expanded={open}
                      aria-controls={open ? `study-details-${uid}` : undefined}
                      title={row.patientName || undefined}
                      onClick={() => onToggle(row)}
                    >
                      {/* Left of both lines, and part of the button. */}
                      <span className="absolute inset-y-0 left-0 flex w-9 items-center justify-center text-white/70">
                        <svg
                          viewBox="0 0 16 16"
                          className={`h-4 w-4 ${open ? 'rotate-90' : ''}`}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          aria-hidden="true"
                        >
                          <path d="M6 3.5 10.5 8 6 12.5" />
                        </svg>
                      </span>
                      <span
                        className="break-words"
                        style={twoLines}
                      >
                        {row.patientName || '—'}
                      </span>
                      <span className="sr-only">
                        {' '}
                        {open
                          ? t('CollapseStudyDetails', { defaultValue: 'Collapse study details' })
                          : t('ExpandStudyDetails', { defaultValue: 'Expand study details' })}
                      </span>
                    </button>
                    {isColumnVisible('patientId') && (
                      <span
                        className="block truncate text-[13px] text-white/60"
                        title={patientId || undefined}
                      >
                        {patientId}
                      </span>
                    )}
                    {renderChip(row)}
                  </div>
                </td>
                {examColumns.length > 0 && (
                  <td className="min-w-0 px-3 py-1.5">
                    {description && (
                      <span
                        className="block truncate text-[15px]"
                        title={description}
                      >
                        {description}
                      </span>
                    )}
                    {exam && (
                      <span
                        className="break-words text-[13px] text-white/60"
                        style={twoLines}
                        title={exam}
                      >
                        {/* A line break between the parts, never inside a number. */}
                        {parts.map((part, index) => (
                          <React.Fragment key={index}>
                            {index > 0 && ' '}
                            <span className="inline-block max-w-full truncate align-bottom">
                              {part}
                              {index < parts.length - 1 && ','}
                            </span>
                          </React.Fragment>
                        ))}
                      </span>
                    )}
                  </td>
                )}
                {isColumnVisible('studyDate') && (
                  <td
                    className="px-3 py-1.5 text-[14px]"
                    title={formatViewerDICOMDate(row.studyDate) || undefined}
                  >
                    {formatViewerDICOMDateTime(row.studyDate, row.studyTime)}
                  </td>
                )}
                {showMainResult && (
                  <td
                    className="min-w-0 px-3 py-1.5"
                    data-testid="study-main-result"
                  >
                    {mainResult(row)}
                  </td>
                )}
                {isColumnVisible('processingStatus') && (
                  <td className="min-w-0 px-3 py-1.5">
                    <StudyProcessingStatus
                      studyInstanceUID={uid}
                      onRetry={onRetryStatus}
                      asLabel
                    />
                  </td>
                )}
                {isColumnVisible('processingUpdated') && (
                  <td className="px-3 py-1.5 text-right">
                    <StudyProcessingUpdated
                      studyInstanceUID={uid}
                      timeOnly
                    />
                  </td>
                )}
              </tr>
              {open && (
                <tr
                  id={`study-details-${uid}`}
                  className={`expandable-content border-b border-white/10 ${shade}`}
                >
                  <td
                    colSpan={columnCount}
                    className="min-w-0 overflow-clip p-0"
                  >
                    {renderDetails(row)}
                  </td>
                </tr>
              )}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

export default StudyTable;
