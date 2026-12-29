import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@pacs-ai/ui';
import refreshIcon from '../../../assets/pacs/icons/refresh.png';
import { GetInferenceAvailableModelsResponse } from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { ingestionSettingsEnabled } from '@pacs-ai/extension-core/src/ingestionSettings/flag';
import type { DICOMModalities } from '../types';
import type { UseIngestionJobsResult } from '../hooks/useIngestionJobs';
import AddEditIngestionJobModal from '../ingestion-jobs/components/AddEditIngestionJobModal';
import IngestionJobsTable from '../ingestion-jobs/components/IngestionJobsTable';
import IngestionPerformanceBlock from '../ingestion-jobs/components/IngestionPerformanceBlock';
import RemoveIngestionJobModal from '../ingestion-jobs/components/RemoveIngestionJobModal';
import UpgradeIngestionJobModal from '../ingestion-jobs/components/UpgradeIngestionJobModal';

type IngestionJobsSectionProps = {
  ingestion: UseIngestionJobsResult;
  dicomModalities: DICOMModalities[];
  availableModels: GetInferenceAvailableModelsResponse[];
  /** The user holds processing.manage: the ingestion performance block may be shown. */
  canManageProcessing?: boolean;
  /** The Ingestion Jobs tab is the open one: the block asks nothing while it is not. */
  active?: boolean;
};

const IngestionJobsSection = ({
  ingestion,
  dicomModalities,
  availableModels,
  canManageProcessing = false,
  active = true,
}: IngestionJobsSectionProps) => {
  const { t } = useTranslation('Common');

  return (
    <>
      <div>
        <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-center">
          <h1 className="text-xl text-white">{t('Inference Ingestion Service')}</h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={ingestion.loading}
              className="flex h-[35px] items-center gap-2 rounded-full bg-white bg-opacity-10 px-3"
              onClick={() => ingestion.refreshIngestionJobs()}
            >
              <img
                src={refreshIcon}
                alt="Refresh icon"
                className={`${ingestion.loading ? 'animate-spin' : ''} h-4 w-4`}
              />
              <span className={`text-white ${ingestion.loading ? 'opacity-40' : ''} text-[14px]`}>
                {t('Refresh')}
              </span>
            </button>
            <input
              ref={ingestion.ingestionJobsCsvInputRef}
              type="file"
              accept=".csv,text/csv,application/csv,text/plain"
              className="hidden"
              onChange={ingestion.handleImportIngestionJobsCsv}
            />
            <button
              type="button"
              disabled={ingestion.loading || ingestion.isImportingIngestionJobs}
              className="border-primary text-primary h-[35px] rounded-lg border px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => ingestion.ingestionJobsCsvInputRef.current?.click()}
            >
              {ingestion.isImportingIngestionJobs ? '...' : t('Import CSV')}
            </button>
            <Button
              className="h-[35px] rounded-lg px-6"
              onClick={ingestion.openAddJobModal}
            >
              {t('Add Job')}
            </Button>
          </div>
        </div>
      </div>
      <div className="bg-transparent py-5">
        <IngestionJobsTable
          jobs={ingestion.jobs}
          loading={ingestion.loading}
          starting={ingestion.startingIngestionJob}
          stopping={ingestion.stoppingIngestionJob}
          selectedJobToStartStop={ingestion.selectedIngestionJobToStartStop}
          onStartStop={ingestion.handleStartStop}
          onEdit={ingestion.openEditJobModal}
          usersById={ingestion.usersById}
          togglingNotificationsJobId={ingestion.togglingNotificationsJobId}
          onToggleNotifications={ingestion.setIngestionJobNotifications}
          onDelete={ingestion.openRemoveJobModal}
          upgradeTargets={ingestion.ingestionJobUpgradeTargets}
          upgradingJobId={ingestion.upgradingIngestionJobId}
          onUpgrade={ingestion.openUpgradeJobModal}
        />
      </div>

      {ingestionSettingsEnabled() && (
        <IngestionPerformanceBlock
          canManage={canManageProcessing}
          active={active}
        />
      )}

      <AddEditIngestionJobModal
        isOpen={ingestion.isOpenAddEditIngestionJobModal}
        isAdd={ingestion.isAddIngestionJob}
        isSaving={ingestion.isSavingIngestionJob}
        dicomModalities={dicomModalities}
        availableModels={availableModels}
        dicomModality={ingestion.newJobDicomModality}
        jobModel={ingestion.newJobModel}
        jobModalities={ingestion.newJobModalities}
        jobInterval={ingestion.newJobInterval}
        scheduleType={ingestion.newJobScheduleType}
        startDate={ingestion.newJobStartDate}
        endDate={ingestion.newJobEndDate}
        focusedInput={ingestion.newJobFocusedInput}
        startTime={ingestion.newJobStartTime}
        endTime={ingestion.newJobEndTime}
        onClose={ingestion.closeAddEditJobModal}
        onChangeDicomModality={ingestion.setNewJobDicomModality}
        onChangeJobModel={ingestion.setNewJobModel}
        onChangeJobModalities={ingestion.setNewJobModalities}
        onChangeJobInterval={ingestion.setNewJobInterval}
        onChangeScheduleType={ingestion.setNewJobScheduleType}
        onChangeStartDate={ingestion.setNewJobStartDate}
        onChangeEndDate={ingestion.setNewJobEndDate}
        onChangeFocusedInput={ingestion.setNewJobFocusedInput}
        onChangeStartTime={ingestion.setNewJobStartTime}
        onChangeEndTime={ingestion.setNewJobEndTime}
        onSave={ingestion.handleSaveIngestionJob}
      />

      <RemoveIngestionJobModal
        isOpen={ingestion.isOpenRemoveIngestionJobModal}
        jobId={ingestion.selectedIngestionJobId}
        isDeleting={ingestion.isDeletingIngestionJob}
        onClose={ingestion.closeRemoveJobModal}
        onConfirm={ingestion.deleteIngestionJob}
      />

      <UpgradeIngestionJobModal
        job={ingestion.selectedIngestionJobToUpgrade}
        targetVersion={
          ingestion.selectedIngestionJobToUpgrade
            ? ingestion.ingestionJobUpgradeTargets.get(ingestion.selectedIngestionJobToUpgrade.id)
                ?.version
            : undefined
        }
        isUpgrading={Boolean(ingestion.upgradingIngestionJobId)}
        onClose={ingestion.closeUpgradeJobModal}
        onConfirm={ingestion.upgradeIngestionJob}
      />
    </>
  );
};

export default IngestionJobsSection;
