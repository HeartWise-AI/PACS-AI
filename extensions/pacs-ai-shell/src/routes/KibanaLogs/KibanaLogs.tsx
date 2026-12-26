import React, { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DateRangePicker } from 'react-dates';
import { useNavigate } from 'react-router';
import moment from 'moment';
import { Button, Input } from '@pacs-ai/ui';
import TopNavigation from '../../components/TopNavigation';
import Table from '../../components/Table';
import { LogsType } from '@pacs-ai/extension-core/src/api/ecsDTO';
import ecsRepository from '@pacs-ai/extension-core/src/api/ecsRepository';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { AlertContext } from '../../alerts';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import {
  formatViewerDate,
  viewerDateInputFormat,
} from '@pacs-ai/extension-core/src/utils/viewerDate';

/** Keep raw event fields, including run origin, visible in the audit record. */
export function formatLogCell(value: unknown): React.ReactNode {
  if (value === null || value === undefined) return '—';
  if (React.isValidElement(value)) return value;
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '[Unserializable value]';
    }
  }
  return String(value);
}

const LOG_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
};
const PAGE_SIZE = 20;
const MEDLOG_PRIMARY = [
  'timestamp',
  'eventType',
  'model',
  'modelVersion',
  'trigger',
  'status',
  'runId',
];

const KibanaLogsPage = () => {
  const { t } = useTranslation('Common');
  const navigate = useNavigate();
  const showAlert = useContext(AlertContext);
  const tenantId = localStorage.getItem('tenantId') || '';
  const [selectedIndexType, setSelectedIndexType] = useState<LogsType>(LogsType.LOGINS);
  const [searchQuery, setSearchQuery] = useState('');
  const [columnData, setColumnData] = useState<Record<string, unknown>[]>([]);
  const [focusedInput, setFocusedInput] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [startDate, setStartDate] = useState(() => moment().subtract(30, 'days'));
  const [endDate, setEndDate] = useState(() => moment());
  const requestVersion = useRef(0);
  const previousSearchQuery = useRef(searchQuery);
  const totalPages = Math.ceil(columnData.length / PAGE_SIZE);
  // The times are written at each render: they follow a change of language.
  const currentItems = columnData
    .slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
    .map(row =>
      typeof row?.timestamp === 'number'
        ? { ...row, timestamp: formatViewerDate(row.timestamp * 1000, LOG_TIME_FORMAT) }
        : row
    );
  const isMedLog = selectedIndexType === LogsType.MEDLOG_EVENTS;
  const hasDates = Boolean(startDate && endDate);
  const fields = new Set(columnData.flatMap(item => Object.keys(item)));
  // Keep run origin beside the model on narrower displays, without dropping any audit fields.
  const columns = isMedLog
    ? [
        ...MEDLOG_PRIMARY.filter(key => fields.has(key)),
        ...[...fields].filter(key => !MEDLOG_PRIMARY.includes(key)),
      ]
    : [...fields];
  const columnHeaders = columns.map(column => ({
    text: column
      .replace(/([A-Z])/g, ' $1')
      .replace(/_/g, ' ')
      .replace(/^./, str => str.toUpperCase()),
    value: column,
    align: 'left',
  }));
  const label = (key: string, defaultValue: string) => t(key, { defaultValue });

  useEffect(() => {
    document.title = 'Audit logs · PACS-AI';
    return () => {
      requestVersion.current += 1;
    };
  }, []);

  // Keep index/date filtering responsive and restore workspace results when a query is cleared.
  useEffect(() => {
    getECSLogs();
  }, [selectedIndexType, startDate, endDate]);

  useEffect(() => {
    const wasSearching = Boolean(previousSearchQuery.current);
    previousSearchQuery.current = searchQuery;
    if (!wasSearching || searchQuery) return;
    const timeout = setTimeout(() => getECSLogs(), 1000);
    return () => clearTimeout(timeout);
  }, [searchQuery, selectedIndexType, startDate, endDate]);

  // A changed filter does not leave results from a different index on screen.
  const clearResults = () => {
    requestVersion.current += 1;
    setColumnData([]);
    setCurrentPage(1);
    setLoadError(false);
    setIsLoading(false);
  };

  const reportError = error => {
    if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
      setTimeout(() => logoutUser(navigate, tenantId), 3000);
    }
    showAlert(error.message, 'error');
  };

  async function getECSLogs() {
    if (!hasDates) return;
    const version = ++requestVersion.current;
    setIsLoading(true);
    setLoadError(false);
    setColumnData([]);
    setCurrentPage(1);
    try {
      const response = await ecsRepository.GetECSLogs({
        index: selectedIndexType,
        query: searchQuery || tenantId,
        startDate: startDate.format('YYYY-MM-DD'),
        endDate: endDate.format('YYYY-MM-DD'),
      });
      if (version !== requestVersion.current) return;
      setColumnData(response.data as unknown as Record<string, unknown>[]);
    } catch (error) {
      if (version !== requestVersion.current) return;
      setLoadError(true);
      reportError(error);
    } finally {
      if (version === requestVersion.current) setIsLoading(false);
    }
  }

  async function downloadLogs() {
    if (!hasDates) return;
    setIsExporting(true);
    try {
      const csvData = await ecsRepository.GetECSLogs({
        index: selectedIndexType,
        query: searchQuery || tenantId,
        startDate: startDate.format('YYYY-MM-DD'),
        endDate: endDate.format('YYYY-MM-DD'),
        export: true,
      });
      // The export endpoint returns CSV rather than the repository's JSON response type.
      const url = window.URL.createObjectURL(
        new Blob([csvData as unknown as string], { type: 'text/csv' })
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `ecs-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => window.URL.revokeObjectURL(url), 100);
    } catch (error) {
      reportError(error);
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-x-hidden bg-[#151815] text-white">
      <TopNavigation title={label('AuditLogs', 'Audit logs')} />
      <main className="ohif-scrollbar mx-auto min-h-0 w-full max-w-[1900px] grow overflow-y-auto px-4 pb-8 pt-5 sm:px-5 lg:px-7">
        <div className="mb-5">
          <p className="text-primary mb-1 text-xs font-semibold uppercase tracking-[0.16em]">
            PACS-AI
          </p>
          <h1 className="text-2xl font-semibold">
            {isMedLog ? label('AIUsage', 'AI usage') : label('AuditLogs', 'Audit logs')}
          </h1>
          <p className="text-white/65 mt-2 max-w-3xl text-sm leading-relaxed">
            {isMedLog
              ? label(
                  'MedLogDescription',
                  'MedLog records model starts and results with pseudonymised identifiers. Each row is an event, not a unique study or model run.'
                )
              : label(
                  'AuditDescription',
                  'Review workspace activity or select AI Usage (MedLog) to inspect model events.'
                )}
          </p>
        </div>
        <form
          className="grid gap-4 rounded-xl border border-white/10 bg-white/[0.05] p-5 md:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_minmax(220px,1fr)_minmax(280px,1fr)_auto]"
          onSubmit={event => {
            event.preventDefault();
            getECSLogs();
          }}
        >
          <label className="min-w-0 text-sm text-white/80">
            <span className="mb-2 block">{label('LogType', 'Log type')}</span>
            <select
              id="SelectAuditType"
              value={selectedIndexType}
              className="h-[51px] w-full rounded-lg border border-white/10 bg-[#323631] px-3 text-sm text-white"
              onChange={event => {
                clearResults();
                setSelectedIndexType(event.target.value as LogsType);
              }}
            >
              {Object.values(LogsType).map(indexType => (
                <option
                  key={indexType}
                  value={indexType}
                >
                  {indexType === LogsType.MEDLOG_EVENTS
                    ? label('AIUsageMedLog', 'AI Usage (MedLog)')
                    : indexType.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0 text-sm text-white/80">
            <span className="mb-2 block">{label('SearchLogs', 'Search logs')}</span>
            <Input
              id="LogQuery"
              value={searchQuery}
              className="w-full !text-sm"
              placeholder={label('ExactSearchTerm', 'Exact search term')}
              onChange={event => {
                clearResults();
                setSearchQuery(event.target.value);
              }}
            />
          </label>
          <div className="min-w-0 text-sm text-white/80">
            <span className="mb-2 block">{label('DateRange', 'Date range')}</span>
            <div className="pacs-date-range">
              <DateRangePicker
                displayFormat={viewerDateInputFormat()}
                startDate={startDate}
                startDateId="FilterStartDate"
                startDatePlaceholderText={label('StartDatePlaceholder', 'Start Date')}
                startDateAriaLabel={label('StartDate', 'Start Date')}
                endDate={endDate}
                endDateId="FilterEndDate"
                endDatePlaceholderText={label('EndDatePlaceholder', 'End Date')}
                endDateAriaLabel={label('EndDate', 'End Date')}
                onDatesChange={({ startDate, endDate }) => {
                  clearResults();
                  setStartDate(startDate);
                  setEndDate(endDate);
                }}
                focusedInput={focusedInput}
                onFocusChange={setFocusedInput}
                showClearDates
                isOutsideRange={() => false}
              />
            </div>
          </div>
          <div className="flex items-end gap-2">
            <Button disabled={!hasDates || isLoading}>
              {isLoading ? label('SearchingLogs', 'Searching…') : label('Search', 'Search')}
            </Button>
            <Button
              disabled={!hasDates || isLoading || isExporting}
              onClick={event => {
                event.preventDefault();
                downloadLogs();
              }}
            >
              {isExporting
                ? label('ExportingLogs', 'Exporting…')
                : label('ExportCSV', 'Export CSV')}
            </Button>
          </div>
          {isMedLog && (
            <p className="text-white/55 text-xs leading-relaxed md:col-span-2 xl:col-span-4">
              {label(
                'MedLogSearchHint',
                'Search an exact model name, version, run ID, event, actor, status, modality, output reference or pseudonym. Leave blank for workspace events.'
              )}
            </p>
          )}
        </form>
        <section
          className="my-5 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]"
          aria-busy={isLoading}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-4">
            <h2 className="text-sm font-semibold">{label('Events', 'Events')}</h2>
            {columnData.length > 0 && (
              <span className="text-xs text-white/60">
                {t('EventRange', {
                  defaultValue: '{{start}}–{{end}} of {{count}} events',
                  start: (currentPage - 1) * PAGE_SIZE + 1,
                  end: Math.min(currentPage * PAGE_SIZE, columnData.length),
                  count: columnData.length,
                })}
              </span>
            )}
          </div>
          {isLoading ? (
            <p
              role="status"
              className="p-10 text-center text-sm text-white/70"
            >
              {label('SearchingLogs', 'Searching…')}
            </p>
          ) : loadError ? (
            <div
              role="alert"
              className="p-10 text-center"
            >
              <p className="mb-3 text-sm text-white/80">
                {label('LogsLoadFailed', 'Logs could not be loaded. Try the search again.')}
              </p>
              <Button onClick={getECSLogs}>{label('Retry', 'Retry')}</Button>
            </div>
          ) : columnData.length ? (
            <div className="p-4">
              <Table
                headers={columnHeaders}
                data={currentItems}
                className="min-w-[140px] max-w-[260px] !text-sm [overflow-wrap:anywhere]"
              >
                {cell => formatLogCell(cell)}
              </Table>
            </div>
          ) : (
            <div
              role="status"
              className="px-5 py-12 text-center"
            >
              <p className="text-base font-medium">
                {label('NoLogEvents', 'No events to display')}
              </p>
              <p className="text-white/55 mt-2 text-sm">
                {label(
                  'LogsEmptyHint',
                  'Select a log type and date range, then search. Try a wider date range or remove the search term.'
                )}
              </p>
            </div>
          )}
          {totalPages > 1 && (
            <nav
              aria-label={label('LogPagination', 'Log pagination')}
              className="flex items-center justify-end gap-4 border-t border-white/10 px-5 py-4 text-sm"
            >
              <button
                disabled={currentPage === 1}
                className="rounded px-2 py-1 disabled:opacity-40"
                onClick={() => setCurrentPage(page => page - 1)}
              >
                {label('Previous', 'Previous')}
              </button>
              <span>
                {currentPage} / {totalPages}
              </span>
              <button
                disabled={currentPage === totalPages}
                className="rounded px-2 py-1 disabled:opacity-40"
                onClick={() => setCurrentPage(page => page + 1)}
              >
                {label('Next', 'Next')}
              </button>
            </nav>
          )}
        </section>
      </main>
    </div>
  );
};

export default KibanaLogsPage;
