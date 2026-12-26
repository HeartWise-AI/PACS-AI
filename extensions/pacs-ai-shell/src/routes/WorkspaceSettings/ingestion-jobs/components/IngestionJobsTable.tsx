import React from 'react';
import { useTranslation } from 'react-i18next';
import Table from '../../../../components/Table';
import playIcon from '../../../../assets/pacs/icons/play.png';
import refreshIcon from '../../../../assets/pacs/icons/refresh.png';
import stopIcon from '../../../../assets/pacs/icons/stop.png';
import {
  GetInferenceAvailableModelsResponse,
  GetInferenceIngestionJobsResponse,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { getIngestionJobHeaders, InferenceContainerStatus } from '../../constants';
import { getContainerStatusColor } from '../../utils';
import IngestionJobActionButton from './IngestionJobActionButton';
import ModalityBadges from './ModalityBadges';
import { getIngestionJobTimingMinutes } from '../../ingestionJobTiming';
import {
  formatIngestionJobCreator,
  isIngestionJobNotificationsEnabled,
} from '../../ingestionJobNotifications';
import OnboardingToggle from '../../onboarding/components/OnboardingToggle';
import type { UserResponse } from '@pacs-ai/extension-core/src/api/userDTO';
import { formatViewerDate } from '@pacs-ai/extension-core/src/utils/viewerDate';

const scheduleDate = (seconds: number | null | undefined) =>
  seconds ? formatViewerDate(seconds * 1000) : '—';

type IngestionJobsTableProps = {
  jobs: GetInferenceIngestionJobsResponse[];
  loading: boolean;
  starting: boolean;
  stopping: boolean;
  selectedJobToStartStop: string;
  onStartStop: (jobId: string, running: boolean) => void;
  onEdit: (row: GetInferenceIngestionJobsResponse) => void;
  onDelete: (jobId: string) => void;
  usersById?: ReadonlyMap<string, Pick<UserResponse, 'name' | 'email'>>;
  togglingNotificationsJobId?: string;
  onToggleNotifications?: (row: GetInferenceIngestionJobsResponse, enabled: boolean) => void;
  upgradeTargets?: ReadonlyMap<string, GetInferenceAvailableModelsResponse>;
  upgradingJobId?: string;
  onUpgrade?: (row: GetInferenceIngestionJobsResponse) => void;
};

const NO_USERS: ReadonlyMap<string, Pick<UserResponse, 'name' | 'email'>> = new Map();

const IngestionJobsTable = ({
  jobs,
  loading,
  starting,
  stopping,
  selectedJobToStartStop,
  onStartStop,
  onEdit,
  onDelete,
  usersById = NO_USERS,
  togglingNotificationsJobId = '',
  onToggleNotifications,
  upgradeTargets = new Map(),
  upgradingJobId = '',
  onUpgrade,
}: IngestionJobsTableProps) => {
  const { t } = useTranslation('Common');
  const headers = getIngestionJobHeaders(t);

  if (loading) {
    return (
      <div
        role="status"
        className={`grid max-w-full animate-pulse grid-cols-5 gap-4`}
      >
        {Array.from({ length: 5 }, (_, c) => (
          <div key={c}>
            {Array.from({ length: 3 }, (_, r) => (
              <div key={r}>
                <div className='className="mb-2 mb-2 h-2 max-w-full rounded-full bg-gray-200 bg-opacity-30'></div>
                <div className='className="mb-2 mb-2 h-1 max-w-[70%] rounded-full bg-gray-200 bg-opacity-30'></div>
                <div className='className="mb-2 mb-2 h-2 max-w-full rounded-full bg-gray-200 bg-opacity-30'></div>
                <div className='className="mb-2 mb-2 h-1 max-w-[70%] rounded-full bg-gray-200 bg-opacity-30'></div>
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  if (jobs.length === 0) {
    return <p className="text-center text-white opacity-60">{t('No Data Found')}</p>;
  }

  return (
    <Table
      headers={headers}
      data={jobs}
      className={'max-w-[170px]'}
    >
      {(cell, header, row) => {
        if (header.value === 'jobId') {
          return <div className="w-[120px] font-mono text-sm text-white">{row.id}</div>;
        }
        if (header.value === 'model') {
          const upgrade = upgradeTargets.get(row.id);
          return (
            <div className="w-[260px] text-white">
              <div className="space-x-1">
                <span>{row.modelName}</span>
                <span>-</span>
                <span>{row.modelVersion}</span>
              </div>
              {upgrade && (
                <div className="text-primary mt-1 text-xs">
                  {t('Upgrade available')}: {upgrade.version}
                </div>
              )}
            </div>
          );
        }
        if (header.value === 'dicomModality') {
          return <div className="w-[140px] text-white">{row.dicomModality || '-'}</div>;
        }
        if (header.value === 'modalities') {
          return (
            <div className="w-[200px]">
              <ModalityBadges modalities={row.modalities} />
            </div>
          );
        }
        if (header.value === 'interval') {
          const minutes = getIngestionJobTimingMinutes(row);
          return (
            <div className="w-[100px] text-white">
              {minutes === undefined ? '—' : `${minutes} ${t('minutes')}`}
            </div>
          );
        }
        if (header.value === 'schedule') {
          const hasRange = row.scheduleStartTimestamp || row.scheduleEndTimestamp;
          return (
            <div className="w-[160px] text-sm text-white">
              {hasRange ? (
                <div>
                  <div>
                    {scheduleDate(row.scheduleStartTimestamp)} -{' '}
                    {scheduleDate(row.scheduleEndTimestamp)}
                  </div>
                </div>
              ) : (
                'Always'
              )}
            </div>
          );
        }
        if (header.value === 'status') {
          const statusColor = getContainerStatusColor(row.status || '');
          return (
            <div className="flex min-w-[100px] items-center gap-2">
              <div
                className={`inline-flex h-[27px] items-center justify-center gap-1 rounded-full px-2 ${statusColor.bg} ${statusColor.bgOpacity} ${statusColor.text}`}
              >
                <span className="capitalize">{row.status?.toLowerCase() || '-'}</span>
                <div className={`h-1 w-1 rounded-full ${statusColor.dot}`}></div>
              </div>
            </div>
          );
        }
        if (header.value === 'createdBy') {
          return (
            <div
              className="w-[160px] truncate text-sm text-white"
              data-testid={`ingestion-job-creator-${row.id}`}
            >
              {formatIngestionJobCreator(row, usersById)}
            </div>
          );
        }
        if (header.value === 'notifications') {
          const enabled = isIngestionJobNotificationsEnabled(row);
          return (
            <div
              className="flex min-w-[90px] items-center justify-center"
              onClick={e => e.stopPropagation()}
            >
              <OnboardingToggle
                id={`ingestion-job-notifications-${row.id}`}
                testId={`ingestion-job-notifications-${row.id}`}
                ariaLabel={t('Notifications')}
                checked={enabled}
                disabled={!onToggleNotifications || togglingNotificationsJobId === row.id}
                onToggle={next => onToggleNotifications?.(row, next)}
              />
            </div>
          );
        }
        if (header.value === 'action') {
          const running = row.status?.toLowerCase() === InferenceContainerStatus.RUNNING;
          return (
            <div
              className="flex items-center justify-center gap-2"
              onClick={e => e.stopPropagation()}
            >
              <button onClick={() => onStartStop(row.id, running)}>
                {(running ? stopping : starting) && selectedJobToStartStop === row.id ? (
                  <img
                    src={refreshIcon}
                    alt="Refresh icon"
                    className="h-4 w-4 animate-spin"
                  />
                ) : (
                  <img
                    src={running ? stopIcon : playIcon}
                    alt={running ? 'Stop icon' : 'Play icon'}
                  />
                )}
              </button>
              <IngestionJobActionButton
                row={row}
                onEdit={onEdit}
                onDelete={onDelete}
                upgradeVersion={upgradeTargets.get(row.id)?.version}
                upgradeDisabled={running || upgradingJobId === row.id}
                onUpgrade={onUpgrade}
              />
            </div>
          );
        }
        return cell;
      }}
    </Table>
  );
};

export default IngestionJobsTable;
