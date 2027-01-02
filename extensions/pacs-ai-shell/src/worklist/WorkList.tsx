import React, {
  useState,
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
  useContext,
  useMemo,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Select from 'react-select';
import { useQuery } from 'react-query';
import moment from 'moment';
import { Button, Input } from '@pacs-ai/ui';
import { modalityOptions as studyModalityFilterOptions } from './modalityOptions';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { rememberPendingRetrieve } from '@pacs-ai/extension-inference/src/studyRefresh/progressiveRetrieve';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { AlertContext } from '../alerts';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import chevronLefttIcon from '../assets/pacs/icons/chevron-left.png';
import chevronRightIcon from '../assets/pacs/icons/chevron-right.png';
import {
  createFixtureStudyProcessingSnapshotTransport,
  createRESTRunHistoryTransport,
  createStudyProcessingRESTRepository,
  createRESTStudyProcessingSnapshotTransport,
  ModelExecutionResultDrawer,
  StudyBulkReprocessAction,
  StudyProcessingAttention,
  StudyProcessingConnectionBanner,
  StudyProcessingRunHistoryPanel,
  StudyProcessingStatus,
  StudyProcessingUpdated,
  useModelExecutionResultViewer,
  useStudyProcessing,
  useStudyProcessingRealtime,
  useVisibleStudyProcessingSnapshot,
} from '@pacs-ai/extension-inference/src/studyProcessing';
import { isActiveRun, RUN_STATUS_LABELS } from '@pacs-ai/extension-core/src/runStatus';
import {
  awaitsRequestedRun,
  isReprocessBlocked,
} from '@pacs-ai/extension-core/src/studyProcessing/reprocessReducer';
import { useInferenceProcessing } from '@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider';
import {
  findProcessingNotificationStudyPage,
  PROCESSING_NOTIFICATION_STUDY_PARAM,
} from '@pacs-ai/extension-inference/src/processingNotificationNavigation';
import { toggleExpandedStudyRow, type ExpandedStudyRows } from './expandedStudyRows';
import {
  nextWorklistSort,
  sortStudiesNewestFirst,
  sortWorklistStudies,
  type WorklistSort,
  type WorklistSortKey,
} from './sortStudies';
import {
  DEFAULT_WORKLIST_VIEW_PREFERENCES,
  loadWorklistViewPreferences,
  saveWorklistViewPreferences,
  toggleWorklistColumn,
  WORKLIST_COLUMN_KEYS,
  type WorklistColumnKey,
  type WorklistItemsPerPage,
} from './worklistViewPreferences';
import {
  isProcessingSort,
  processingSortMetadata,
  type ProcessingSortMetadata,
} from './processingSort';
import { getWorklistPaginationItems } from './worklistPagination';
import { WorklistColumnVisibilityMenu, WorklistSortableHeader } from './WorklistTableControls';
import {
  retainBulkStudySelection,
  selectVisibleBulkStudies,
  toggleBulkStudySelection,
} from './bulkStudySelection';
import DateRangeFilter from '../components/DateRangeFilter';
import WorklistTopNavigation from './WorklistTopNavigation';
import StudyRowDisclosure from './StudyRowDisclosure';
import StudyRetrieveModal from './studyRetrieve/StudyRetrieveModal';
import { useStudyRetrieve } from './studyRetrieve/useStudyRetrieve';
import {
  fetchLocalStudyUIDs,
  isTutorialSearch,
  pickTutorialStudy,
  WORKLIST_NO_STUDIES_TOUR_ID,
  WORKLIST_OPEN_VIEWER_TOUR_ID,
  WORKLIST_STUDY_ROW_TOUR_ID,
} from '../tour/guidedStudyOpen';
import {
  getFiltersFromSearchParams,
  getProcessingNotificationSearchTransition,
} from './worklistSearchRestore';
import {
  createWorklistSearchFilters,
  loadSubmittedWorklistSearch,
  saveSubmittedWorklistSearch,
  updateSubmittedWorklistSearchPage,
  type WorklistSearchFilters,
} from '@pacs-ai/extension-core/src/utils/worklistSearchSession';
import { viewerSearchForStudy } from '@pacs-ai/extension-core/src/utils/viewerUrl';
import { aiAnalysisPath } from '@pacs-ai/extension-core/src/utils/aiAnalysisUrl';
import UploadStudiesButton from './uploads/UploadStudiesButton';
import { useWideWindow } from './studyListV2/useWideWindow';
import { useStudyUploads } from './uploads/useStudyUploads';
import { fetchUploadedStudyRows } from './uploads/uploadedStudyRows';
import { uploadChipLabel } from './uploads/uploadsModel';
import { STUDY_LIST_V2_SIZES, useWorklistScroll } from './useWorklistScroll';
import { studyListV2Enabled } from '@pacs-ai/extension-core/src/studyList/flag';
import { useStudyHeadlines } from './studyListV2/useStudyHeadlines';
import { StudyTable } from './studyListV2/StudyTable';
import { StudyDetails } from './studyListV2/StudyDetails';
import {
  formatViewerDICOMDate,
  viewerMonthNames,
} from '@pacs-ai/extension-core/src/utils/viewerDate';

function WorkList() {
  // Read once: the list does not change its form while it is open.
  const [isV2] = useState(studyListV2Enabled);
  const { t } = useTranslation('StudyList');
  const navigate = useNavigate();
  const showAlert = useContext(AlertContext);
  const studyRetrieve = useStudyRetrieve();
  const {
    onFocus,
    onKeyDown,
    showFirstRow,
    pageRef,
    filtersRef,
    controlsRef,
    bannerRef,
    footerRef,
  } = useWorklistScroll(isV2 ? STUDY_LIST_V2_SIZES : undefined);
  const [isStudyListDataLoading, setIsStudyListDataLoading] = useState<boolean>(false);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [modalityOptions, setModalityOptions] = useState<string[]>([]);
  const [areDICOMModalitiesLoaded, setAreDICOMModalitiesLoaded] = useState(false);
  const [tableDataSource, setTableDataSource] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<WorklistItemsPerPage>(
    DEFAULT_WORKLIST_VIEW_PREFERENCES.itemsPerPage
  );
  const [worklistSort, setWorklistSort] = useState<WorklistSort>(
    DEFAULT_WORKLIST_VIEW_PREFERENCES.sort
  );
  const [visibleColumns, setVisibleColumns] = useState<WorklistColumnKey[]>([
    ...DEFAULT_WORKLIST_VIEW_PREFERENCES.visibleColumns,
  ]);
  const [mainResultHidden, setMainResultHidden] = useState(false);
  const studyUploads = useStudyUploads();
  // "My uploads": the user's uploaded studies, read from PACS-AI's own store,
  // in place of the hospital PACS search results.
  const [showMyUploads, setShowMyUploads] = useState(false);
  const [uploadRows, setUploadRows] = useState([]);
  const [isLoadingUploadRows, setIsLoadingUploadRows] = useState(false);
  const myUploadsActive = showMyUploads && studyUploads.available;
  // The filters fill their line in a narrower window: the button then is on the next one.
  const isWide = useWideWindow();
  const isUploadInControls = isV2 && !isWide;
  const [uploadSlot, setUploadSlot] = useState<HTMLElement | null>(null);
  const listSource = myUploadsActive ? uploadRows : tableDataSource;
  const [expandedStudyRows, setExpandedStudyRows] = useState<ExpandedStudyRows>({});
  const [selectedStudyInstanceUIDs, setSelectedStudyInstanceUIDs] = useState<string[]>([]);
  const [studyQueryId, setStudyQueryId] = useState('');
  const ownUploadKey = useMemo(
    () => [...studyUploads.ownStudyUIDs].sort().join('\u0000'),
    [studyUploads.ownStudyUIDs]
  );
  useEffect(() => {
    if (!myUploadsActive) {
      return;
    }
    let cancelled = false;
    setIsLoadingUploadRows(true);
    const own = studyUploads.uploads.filter(upload =>
      studyUploads.ownStudyUIDs.has(upload.studyInstanceUID)
    );
    fetchUploadedStudyRows(own)
      .then(rows => {
        if (!cancelled) {
          setUploadRows(sortStudiesNewestFirst(rows));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingUploadRows(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // ownUploadKey stands for studyUploads.ownStudyUIDs / uploads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myUploadsActive, ownUploadKey]);
  const [startDate, setStartDate] = useState(moment());
  const [endDate, setEndDate] = useState(moment());
  const isDateInvalidRef = useRef(false);
  const [isDateErrorShown, setIsDateErrorShown] = useState(false);
  const handleDateInvalidChange = useCallback((invalid: boolean) => {
    isDateInvalidRef.current = invalid;
    if (!invalid) {
      setIsDateErrorShown(false);
    }
  }, []);
  const [studyListFilter, setStudyListFilter] = useState<WorklistSearchFilters>(() => {
    const today = moment().format('YYYYMMDD');
    return createWorklistSearchFilters({ studyDate: `${today}-${today}` });
  });
  const filterRef = useRef(studyListFilter);
  const restoredIdentityRef = useRef<string | null>(null);
  const restoredViewPreferencesIdentityRef = useRef<string | null>(null);
  const handledNotificationStudyRef = useRef<string | null>(null);
  const pendingRestoredSearchRef = useRef(false);
  const handledTutorialSearchRef = useRef<string | null>(null);
  // Tutorial search progress: the tour points at a row only once its own
  // search has answered, never at rows left from an earlier search.
  const [tutorialSearchState, setTutorialSearchState] = useState<
    'idle' | 'searching' | 'found' | 'empty'
  >('idle');
  const tutorialSearchStateRef = useRef(tutorialSearchState);
  // Studies of the tutorial's modality already stored on the PACS-AI server.
  const [tutorialLocalUIDs, setTutorialLocalUIDs] = useState<Set<string> | null>(null);
  tutorialSearchStateRef.current = tutorialSearchState;
  const tenantId = localStorage.getItem('tenantId') || '';
  const [searchParams] = useSearchParams();
  const {
    canReprocessStudy,
    canUseStudyProcessingFixtures,
    canUseStudyProcessingREST,
    canUseStudyProcessingRealtime,
    canViewStudyProcessing,
    canViewStudyProcessingRunHistory,
    handleStudyProcessingNotificationTransition,
    setVisibleStudyNotificationMetadata,
    studyProcessingAuthIdentity,
  } = useInferenceProcessing();
  const showStudyProcessingFixtures =
    canUseStudyProcessingFixtures && searchParams.get('studyProcessingFixtures') === 'true';
  const showStudyProcessing =
    showStudyProcessingFixtures || (canViewStudyProcessing && canUseStudyProcessingREST);
  const showStudyProcessingRunHistory =
    showStudyProcessingFixtures || canViewStudyProcessingRunHistory;
  const {
    getStudyReprocessRequestEntry,
    getStudySummary,
    getVisibleSummaries,
    initialSnapshotStatus,
  } = useStudyProcessing();
  // Processing summaries are loaded for the rows of the page only. A processing
  // column therefore sorts the rows of each page, whose content stays that of the
  // last other sort: sorting never changes which studies must be loaded.
  const sortsByProcessing = isProcessingSort(worklistSort.key);
  const pageSortRef = useRef<WorklistSort>(DEFAULT_WORKLIST_VIEW_PREFERENCES.sort);
  if (!sortsByProcessing) {
    pageSortRef.current = worklistSort;
  }
  const pageSort = pageSortRef.current;
  const sortedListSource = useMemo(
    () => sortWorklistStudies(listSource, pageSort),
    [listSource, pageSort]
  );
  const totalPages = Math.ceil(sortedListSource.length / itemsPerPage);
  const pageItems = useMemo(
    () => sortedListSource.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage),
    [currentPage, itemsPerPage, sortedListSource]
  );
  const processingSortMetadataRef = useRef<ProcessingSortMetadata | null>(null);
  const processingSortMetadataByStudyInstanceUID = useMemo(() => {
    processingSortMetadataRef.current = processingSortMetadata(
      worklistSort.key,
      pageItems.map(study => study.studyInstanceUID),
      getVisibleSummaries,
      processingSortMetadataRef.current
    );
    return processingSortMetadataRef.current;
  }, [getVisibleSummaries, pageItems, worklistSort.key]);
  const currentItems = useMemo(
    () =>
      processingSortMetadataByStudyInstanceUID
        ? sortWorklistStudies(pageItems, worklistSort, study =>
            processingSortMetadataByStudyInstanceUID.get(study.studyInstanceUID)
          )
        : pageItems,
    [pageItems, processingSortMetadataByStudyInstanceUID, worklistSort]
  );
  const canBulkReprocessStudies =
    showStudyProcessing && canReprocessStudy && !showStudyProcessingFixtures;
  const availableColumns = WORKLIST_COLUMN_KEYS.filter(
    column =>
      showStudyProcessing || (column !== 'processingStatus' && column !== 'processingUpdated')
  );
  const effectiveVisibleColumns = availableColumns.filter(column =>
    visibleColumns.includes(column)
  );
  const isColumnVisible = (column: WorklistColumnKey) => effectiveVisibleColumns.includes(column);
  const tableColumnCount = effectiveVisibleColumns.length + (canBulkReprocessStudies ? 1 : 0);
  const lastVisibleColumn = effectiveVisibleColumns[effectiveVisibleColumns.length - 1];
  useLayoutEffect(() => {
    showFirstRow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage]);
  const expandedStudyInstanceUID = Object.keys(expandedStudyRows)[0] ?? null;
  useEffect(() => {
    // An empty list has no last page: its studies are still to come, as on the way back from
    // the viewer. Nor has the list of before, once the page of another search is restored.
    if (totalPages === 0 || pendingRestoredSearchRef.current) {
      return;
    }
    const lastPage = totalPages;
    if (currentPage <= lastPage) {
      return;
    }
    setCurrentPage(lastPage);
    if (studyProcessingAuthIdentity) {
      updateSubmittedWorklistSearchPage(studyProcessingAuthIdentity, lastPage);
    }
  }, [currentPage, studyProcessingAuthIdentity, totalPages]);
  const modelExecutionResultViewer = useModelExecutionResultViewer(studyProcessingAuthIdentity);
  const studyProcessingRESTRepository = useMemo(() => createStudyProcessingRESTRepository(), []);
  const restStudyProcessingSnapshotTransport = useMemo(
    () => createRESTStudyProcessingSnapshotTransport(studyProcessingRESTRepository),
    [studyProcessingRESTRepository]
  );
  const restRunHistoryTransport = useMemo(
    () => createRESTRunHistoryTransport(studyProcessingRESTRepository),
    [studyProcessingRESTRepository]
  );
  const fixtureStudyProcessingSnapshotTransport = useMemo(
    () => createFixtureStudyProcessingSnapshotTransport(),
    []
  );
  const studyProcessingSnapshotTransport = showStudyProcessingFixtures
    ? fixtureStudyProcessingSnapshotTransport
    : restStudyProcessingSnapshotTransport;
  // The studies of the page whatever their order; a new search asks again.
  const visibleStudyInstanceUIDKey = pageItems
    .map(study => study.studyInstanceUID)
    .sort()
    .join('\u0000');
  const visibleStudyInstanceUIDs = useMemo(
    () => (visibleStudyInstanceUIDKey ? visibleStudyInstanceUIDKey.split('\u0000') : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listSource, visibleStudyInstanceUIDKey]
  );
  const headlines = useStudyHeadlines({
    enabled: isV2 && showStudyProcessing && !showStudyProcessingFixtures,
    authenticatedIdentity: studyProcessingAuthIdentity,
    studyInstanceUIDs: visibleStudyInstanceUIDs,
    statusesLoaded: initialSnapshotStatus === 'ready',
    getStudySummary,
  });
  const eligibleVisibleStudyInstanceUIDs = canBulkReprocessStudies
    ? currentItems
        .filter(
          study =>
            !isReprocessBlocked(
              getStudyReprocessRequestEntry(study.studyInstanceUID),
              getStudySummary(study.studyInstanceUID)
            )
        )
        .map(study => study.studyInstanceUID)
    : [];
  const eligibleVisibleStudyInstanceUIDsRef = useRef(eligibleVisibleStudyInstanceUIDs);
  eligibleVisibleStudyInstanceUIDsRef.current = eligibleVisibleStudyInstanceUIDs;
  const eligibleVisibleStudyInstanceUIDKey = eligibleVisibleStudyInstanceUIDs.join('\u0000');
  const allEligibleVisibleStudiesSelected =
    eligibleVisibleStudyInstanceUIDs.length > 0 &&
    eligibleVisibleStudyInstanceUIDs.every(studyInstanceUID =>
      selectedStudyInstanceUIDs.includes(studyInstanceUID)
    );

  useEffect(() => {
    setSelectedStudyInstanceUIDs(selected =>
      retainBulkStudySelection(
        selected,
        eligibleVisibleStudyInstanceUIDKey ? eligibleVisibleStudyInstanceUIDKey.split('\u0000') : []
      )
    );
  }, [eligibleVisibleStudyInstanceUIDKey]);
  const applyLatestEligibleBulkSelection = useCallback((studyInstanceUIDs: string[]) => {
    setSelectedStudyInstanceUIDs(
      retainBulkStudySelection(studyInstanceUIDs, eligibleVisibleStudyInstanceUIDsRef.current)
    );
  }, []);
  useEffect(() => {
    setVisibleStudyNotificationMetadata(
      currentItems.map(study => ({
        modalitiesInStudy: study.modalitiesInStudy || null,
        patientName: study.patientName || null,
        studyInstanceUID: study.studyInstanceUID,
      }))
    );

    return () => setVisibleStudyNotificationMetadata([]);
  }, [currentItems, setVisibleStudyNotificationMetadata]);
  const retryVisibleStudyProcessingSnapshot = useVisibleStudyProcessingSnapshot({
    enabled: showStudyProcessingFixtures || canUseStudyProcessingREST,
    authenticatedIdentity: studyProcessingAuthIdentity,
    fixtureMode: showStudyProcessingFixtures,
    studyInstanceUIDs: visibleStudyInstanceUIDs,
    transport: studyProcessingSnapshotTransport,
  });
  useStudyProcessingRealtime({
    enabled: canUseStudyProcessingRealtime && !showStudyProcessingFixtures,
    authenticatedIdentity: studyProcessingAuthIdentity,
    refreshVisibleStudySnapshot: retryVisibleStudyProcessingSnapshot,
    onNotificationTransition: handleStudyProcessingNotificationTransition,
  });
  const [selectedModalities, setSelectedModalities] = useState([]);
  const [selectedDICOMModality, setSelectedDICOMModality] = useState<{
    value: string;
    label: string;
  } | null>(null);

  const applyStudyListSearchState = useCallback((filters: WorklistSearchFilters, page: number) => {
    const restoredFilters = { ...filters };
    filterRef.current = restoredFilters;
    setStudyListFilter(restoredFilters);
    setCurrentPage(Math.max(1, page));

    const restoredModalities = restoredFilters.modalitiesInStudy
      ? restoredFilters.modalitiesInStudy.split('\\')
      : [];
    setSelectedModalities(
      studyModalityFilterOptions.filter(option => restoredModalities.includes(option.value))
    );

    if (restoredFilters.modalityId) {
      setSelectedDICOMModality({
        value: restoredFilters.modalityId,
        label: restoredFilters.modalityId,
      });
      localStorage.setItem('selectedDICOMModality', restoredFilters.modalityId);
    } else {
      setSelectedDICOMModality(null);
    }

    const [start, end] = restoredFilters.studyDate.split('-');
    const restoredStartDate = moment(start, 'YYYYMMDD', true);
    const restoredEndDate = moment(end, 'YYYYMMDD', true);
    if (restoredStartDate.isValid() && restoredEndDate.isValid()) {
      setStartDate(restoredStartDate);
      setEndDate(restoredEndDate);
    } else {
      setStartDate(null);
      setEndDate(null);
    }
  }, []);

  const { data, error, refetch } = useQuery(
    ['studyData', JSON.stringify(studyListFilter)],
    async () => await orthancRepository.GetModalityStudies(filterRef.current),
    {
      enabled: false, // manually trigger the query
      staleTime: 30 * 60 * 1000, // 30 minutes in milliseconds
      cacheTime: 30 * 60 * 1000, // 30 minutes in milliseconds
      retry: 1,
    }
  );

  // Set page title
  useEffect(() => {
    document.title = 'Studies - PACS AI';
  }, []);

  /**
   * Effect hook to handle data and error states from the study data query
   * Updates the table data source and study query ID when new data is received
   */
  useEffect(() => {
    if (data) {
      // sort the studies
      const sortedStudies = sortStudies(data.data.studies);
      // update the table with the new or cached study data
      setTableDataSource(sortedStudies);
      const lastAvailablePage = Math.max(1, Math.ceil(sortedStudies.length / itemsPerPage));
      if (currentPage > lastAvailablePage) {
        setCurrentPage(lastAvailablePage);
        if (studyProcessingAuthIdentity) {
          updateSubmittedWorklistSearchPage(studyProcessingAuthIdentity, lastAvailablePage);
        }
      }
      const notificationStudyInstanceUID = searchParams.get(PROCESSING_NOTIFICATION_STUDY_PARAM);
      if (notificationStudyInstanceUID) {
        const targetPage = findProcessingNotificationStudyPage(
          sortedStudies.map(study => study.studyInstanceUID),
          notificationStudyInstanceUID,
          itemsPerPage
        );
        if (targetPage) {
          setCurrentPage(targetPage);
          setExpandedStudyRows(previousExpandedStudyRows => ({
            ...previousExpandedStudyRows,
            [notificationStudyInstanceUID]: true,
          }));
        } else {
          showAlert(t('ProcessingNotificationStudyNotFound'), 'error');
        }
      }
      setStudyQueryId(data.data.queryId);
      setIsSearching(false); // reset searching flag after successful response
    }
    if (error) {
      // only show error if it occurred during an explicit search
      if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
        setTimeout(() => {
          logoutUser(navigate, tenantId);
        }, 3000);
      }
      if (isSearching) {
        showAlert(error.message, 'error');
      }
      setIsSearching(false); // reset searching flag after error
    }
  }, [data, error]);

  /**
   * Fetches study list data
   * This function resets the table data source, sets loading state, and triggers a refetch
   * The refetch may return cached data if it's still fresh (within the staleTime of 30 minutes)
   * If the cache is stale, it will trigger a new network request
   *
   * @async
   */
  /** Runs the study search; resolves with the number of studies found. */
  const fetchStudyListData = async (): Promise<number> => {
    setSelectedStudyInstanceUIDs([]);
    setTableDataSource([]);
    setIsStudyListDataLoading(true);
    try {
      const result = await refetch();
      return result?.data?.data?.studies?.length ?? 0;
    } finally {
      setIsStudyListDataLoading(false);
    }
  };

  useEffect(() => {
    const fetchDICOMModalities = async () => {
      try {
        const response = await orthancRepository.GetDICOMModalities();

        const options = Object.keys(response.data.modalities);
        setModalityOptions(options);

        if (options.length === 0) {
          localStorage.removeItem('selectedDICOMModality');
          setSelectedDICOMModality(null);
        }
      } catch (error) {
        console.error('Error fetching DICOM modalities:', error);
      } finally {
        setAreDICOMModalitiesLoaded(true);
      }
    };

    fetchDICOMModalities();
  }, [orthancRepository]);

  useEffect(() => {
    filterRef.current = studyListFilter;
  }, [studyListFilter]);

  // Set body style
  useEffect(() => {
    document.body.classList.add('bg-black');
    return () => {
      document.body.classList.remove('bg-black');
    };
  }, []);

  useEffect(() => {
    if (
      !areDICOMModalitiesLoaded ||
      !studyProcessingAuthIdentity ||
      restoredIdentityRef.current === studyProcessingAuthIdentity
    ) {
      return;
    }

    const previousIdentity = restoredIdentityRef.current;
    restoredIdentityRef.current = studyProcessingAuthIdentity;
    if (previousIdentity && previousIdentity !== studyProcessingAuthIdentity) {
      setTableDataSource([]);
      setExpandedStudyRows({});
      setSelectedStudyInstanceUIDs([]);
      setStudyQueryId('');
    }
    const storedDICOMModality = localStorage.getItem('selectedDICOMModality');
    const fallbackDICOMModality =
      (storedDICOMModality && modalityOptions.includes(storedDICOMModality)
        ? storedDICOMModality
        : modalityOptions[0]) || '';
    const notificationStudyInstanceUID = searchParams.get(PROCESSING_NOTIFICATION_STUDY_PARAM);
    const tutorialSearch = isTutorialSearch(searchParams);
    const restoredViewPreferences =
      loadWorklistViewPreferences(studyProcessingAuthIdentity) ?? DEFAULT_WORKLIST_VIEW_PREFERENCES;
    restoredViewPreferencesIdentityRef.current = studyProcessingAuthIdentity;
    setItemsPerPage(restoredViewPreferences.itemsPerPage);
    setWorklistSort(restoredViewPreferences.sort);
    setVisibleColumns([...restoredViewPreferences.visibleColumns]);
    setShowMyUploads(restoredViewPreferences.showMyUploads);
    setMainResultHidden(restoredViewPreferences.mainResultHidden === true);
    setExpandedStudyRows(
      !notificationStudyInstanceUID &&
        !tutorialSearch &&
        restoredViewPreferences.expandedStudyInstanceUID
        ? { [restoredViewPreferences.expandedStudyInstanceUID]: true }
        : {}
    );
    if (tutorialSearch) {
      handledTutorialSearchRef.current = searchParams.toString();
      setTutorialSearchState('searching');
    }
    const submittedSearch =
      notificationStudyInstanceUID || tutorialSearch
        ? null
        : loadSubmittedWorklistSearch(studyProcessingAuthIdentity);

    if (submittedSearch) {
      const restoredDICOMModality = modalityOptions.includes(submittedSearch.filters.modalityId)
        ? submittedSearch.filters.modalityId
        : fallbackDICOMModality;
      applyStudyListSearchState(
        {
          ...submittedSearch.filters,
          modalityId: restoredDICOMModality,
        },
        submittedSearch.currentPage
      );
      if (restoredDICOMModality) {
        pendingRestoredSearchRef.current = true;
      }
      return;
    }

    const today = moment().format('YYYYMMDD');
    const restoredSearch = getFiltersFromSearchParams(
      searchParams,
      fallbackDICOMModality,
      `${today}-${today}`
    );
    applyStudyListSearchState(restoredSearch.filters, 1);
    if (notificationStudyInstanceUID) {
      handledNotificationStudyRef.current = notificationStudyInstanceUID;
    }
    if (restoredSearch.shouldSearch && fallbackDICOMModality) {
      pendingRestoredSearchRef.current = true;
    }
  }, [
    applyStudyListSearchState,
    areDICOMModalitiesLoaded,
    modalityOptions,
    searchParams,
    studyProcessingAuthIdentity,
  ]);

  useEffect(() => {
    if (
      !studyProcessingAuthIdentity ||
      restoredViewPreferencesIdentityRef.current !== studyProcessingAuthIdentity
    ) {
      return;
    }
    saveWorklistViewPreferences(studyProcessingAuthIdentity, {
      expandedStudyInstanceUID,
      itemsPerPage,
      ...(mainResultHidden ? { mainResultHidden } : {}),
      showMyUploads,
      sort: worklistSort,
      visibleColumns,
    });
  }, [
    expandedStudyInstanceUID,
    itemsPerPage,
    mainResultHidden,
    showMyUploads,
    studyProcessingAuthIdentity,
    visibleColumns,
    worklistSort,
  ]);

  useEffect(() => {
    const notificationStudyInstanceUID = searchParams.get(PROCESSING_NOTIFICATION_STUDY_PARAM);
    const notificationTransition = getProcessingNotificationSearchTransition(
      handledNotificationStudyRef.current,
      notificationStudyInstanceUID
    );
    if (
      !notificationTransition ||
      !areDICOMModalitiesLoaded ||
      !studyProcessingAuthIdentity ||
      restoredIdentityRef.current !== studyProcessingAuthIdentity
    ) {
      return;
    }

    const storedDICOMModality = localStorage.getItem('selectedDICOMModality');
    const fallbackDICOMModality =
      (storedDICOMModality && modalityOptions.includes(storedDICOMModality)
        ? storedDICOMModality
        : modalityOptions[0]) || '';

    if (notificationTransition.kind === 'leave') {
      handledNotificationStudyRef.current = null;
      const submittedSearch = loadSubmittedWorklistSearch(studyProcessingAuthIdentity);
      if (submittedSearch) {
        const restoredDICOMModality = modalityOptions.includes(submittedSearch.filters.modalityId)
          ? submittedSearch.filters.modalityId
          : fallbackDICOMModality;
        applyStudyListSearchState(
          {
            ...submittedSearch.filters,
            modalityId: restoredDICOMModality,
          },
          submittedSearch.currentPage
        );
        if (restoredDICOMModality) {
          pendingRestoredSearchRef.current = true;
        }
        return;
      }
    } else {
      handledNotificationStudyRef.current = notificationTransition.studyInstanceUID;
    }

    const today = moment().format('YYYYMMDD');
    const restoredSearch = getFiltersFromSearchParams(
      searchParams,
      fallbackDICOMModality,
      `${today}-${today}`
    );
    applyStudyListSearchState(restoredSearch.filters, 1);
    if (fallbackDICOMModality) {
      pendingRestoredSearchRef.current = true;
    }
  }, [
    applyStudyListSearchState,
    areDICOMModalitiesLoaded,
    modalityOptions,
    searchParams,
    studyProcessingAuthIdentity,
  ]);

  // The tutorial sends the user here with a modality selected and the dates
  // cleared; this runs that search even when the study list was already open.
  useEffect(() => {
    if (
      !isTutorialSearch(searchParams) ||
      !areDICOMModalitiesLoaded ||
      !studyProcessingAuthIdentity ||
      restoredIdentityRef.current !== studyProcessingAuthIdentity ||
      handledTutorialSearchRef.current === searchParams.toString()
    ) {
      return;
    }
    handledTutorialSearchRef.current = searchParams.toString();

    const storedDICOMModality = localStorage.getItem('selectedDICOMModality');
    const fallbackDICOMModality =
      (storedDICOMModality && modalityOptions.includes(storedDICOMModality)
        ? storedDICOMModality
        : modalityOptions[0]) || '';
    const today = moment().format('YYYYMMDD');
    const restoredSearch = getFiltersFromSearchParams(
      searchParams,
      fallbackDICOMModality,
      `${today}-${today}`
    );
    setExpandedStudyRows({});
    setTutorialSearchState('searching');
    applyStudyListSearchState(restoredSearch.filters, 1);
    if (fallbackDICOMModality) {
      pendingRestoredSearchRef.current = true;
    }
  }, [
    applyStudyListSearchState,
    areDICOMModalitiesLoaded,
    modalityOptions,
    searchParams,
    studyProcessingAuthIdentity,
  ]);

  useEffect(() => {
    if (!pendingRestoredSearchRef.current) {
      return;
    }

    pendingRestoredSearchRef.current = false;
    const forTutorial = tutorialSearchStateRef.current === 'searching';
    if (forTutorial) {
      setTutorialLocalUIDs(null);
      fetchLocalStudyUIDs(filterRef.current.modalitiesInStudy?.split('\\')[0] || 'XA').then(
        setTutorialLocalUIDs
      );
    }
    fetchStudyListData()
      .then(count => {
        if (forTutorial) {
          setTutorialSearchState(count > 0 ? 'found' : 'empty');
        }
      })
      .catch(() => {
        if (forTutorial) {
          setTutorialSearchState('empty');
        }
      });
  }, [studyListFilter]);

  /**
   *  Sort studies
   *
   * @param studies
   * @returns
   */
  const sortStudies = (studies: any[]) => sortStudiesNewestFirst<any>(studies);

  // The study the tutorial walks the user into: the most recent one already
  // stored on the PACS-AI server (see pickTutorialStudy). The list turns to
  // its page.
  const tutorialStudyUID = useMemo(
    () =>
      tutorialSearchState === 'found' && tutorialLocalUIDs
        ? (pickTutorialStudy(tableDataSource, tutorialLocalUIDs)?.studyInstanceUID ?? null)
        : null,
    [tableDataSource, tutorialLocalUIDs, tutorialSearchState]
  );
  // Nothing the tutorial can open without a retrieve from the hospital PACS.
  const tutorialFoundNothing =
    tutorialSearchState === 'empty' ||
    (tutorialSearchState === 'found' &&
      tutorialLocalUIDs !== null &&
      tableDataSource.length > 0 &&
      !tutorialStudyUID);
  useEffect(() => {
    if (!tutorialStudyUID) {
      return;
    }
    const index = tableDataSource.findIndex(study => study.studyInstanceUID === tutorialStudyUID);
    if (index >= 0) {
      setCurrentPage(Math.floor(index / itemsPerPage) + 1);
    }
    // only when the tutorial's study is chosen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tutorialStudyUID]);

  /**
   * Table toggle for expandable rows
   * @param studyInstanceUID
   */
  const toggleRow = (studyInstanceUID: string) => {
    setExpandedStudyRows(previousExpandedStudyRows =>
      toggleExpandedStudyRow(previousExpandedStudyRows, studyInstanceUID)
    );
  };

  /**
   * Debounce search
   */
  const debounceSearch = useCallback(
    debounce(() => {
      // check filters if all empty, if true return and erase data in table
      if (Object.values(filterRef.current).every(value => value === '')) {
        setIsStudyListDataLoading(false);
        setTableDataSource([]);
        return;
      }
      fetchStudyListData();
    }, 2000),
    []
  );

  /**
   * Debounce function implementation
   *
   * @param func
   * @param wait
   * @returns
   */
  function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  // Handle page change
  const handlePageChange = page => {
    if (page < 1 || page > totalPages || page === currentPage) {
      return;
    }
    setSelectedStudyInstanceUIDs([]);
    setCurrentPage(page);
    if (studyProcessingAuthIdentity) {
      updateSubmittedWorklistSearchPage(studyProcessingAuthIdentity, page);
    }
  };

  const handleSortChange = (column: WorklistSortKey) => {
    setWorklistSort(currentSort => nextWorklistSort(currentSort, column));
    setSelectedStudyInstanceUIDs([]);
    // A processing column sorts the page in view.
    if (isProcessingSort(column)) {
      return;
    }
    setCurrentPage(1);
    if (studyProcessingAuthIdentity) {
      updateSubmittedWorklistSearchPage(studyProcessingAuthIdentity, 1);
    }
  };

  const handleColumnToggle = (column: WorklistColumnKey) => {
    setVisibleColumns(currentColumns => {
      const nextColumns = toggleWorklistColumn(currentColumns, column);
      if (
        currentColumns.includes(column) &&
        !nextColumns.includes(column) &&
        worklistSort.key === column
      ) {
        setWorklistSort(DEFAULT_WORKLIST_VIEW_PREFERENCES.sort);
      }
      return nextColumns;
    });
  };

  const handleItemsPerPageChange = (nextItemsPerPage: WorklistItemsPerPage) => {
    setItemsPerPage(nextItemsPerPage);
    setSelectedStudyInstanceUIDs([]);
    setCurrentPage(1);
    if (studyProcessingAuthIdentity) {
      updateSubmittedWorklistSearchPage(studyProcessingAuthIdentity, 1);
    }
  };

  /**
   * Handle input change filter
   *
   * @param field
   * @param value
   */
  const handleInputChange = (field, value) => {
    setStudyListFilter(prevFilter => {
      const updatedFilter = {
        ...prevFilter,
        [field]: value ? `${value}` : '',
      };
      filterRef.current = updatedFilter;

      return updatedFilter;
    });
  };

  /**
   * Search study list
   */
  const searchStudyList = async () => {
    await fetchStudyListData();
  };

  const submitStudyListSearch = async () => {
    // The filter still holds the last whole range: not the dates in the fields.
    if (isDateInvalidRef.current) {
      setIsDateErrorShown(true);
      return;
    }
    setIsSearching(true);
    setCurrentPage(1);
    setSelectedStudyInstanceUIDs([]);
    if (studyProcessingAuthIdentity) {
      saveSubmittedWorklistSearch(studyProcessingAuthIdentity, {
        filters: { ...filterRef.current },
        currentPage: 1,
      });
    }
    await searchStudyList();
  };

  // Enter in a filter searches, as the button does. Only from a text field of this row: the
  // upload dialog is a React child of it. Not from the modality list while it is open or holds
  // a text that is no option ("MRI"): that text would not be searched.
  const searchOnEnter = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const { target, currentTarget, key, repeat, nativeEvent } = event;
    if (
      key !== 'Enter' ||
      repeat ||
      nativeEvent.isComposing ||
      event.defaultPrevented ||
      isStudyListDataLoading ||
      !(target instanceof HTMLInputElement) ||
      target.type !== 'text' ||
      target.getAttribute('aria-expanded') === 'true' ||
      (target.getAttribute('role') === 'combobox' && target.value !== '') ||
      !currentTarget.contains(target)
    ) {
      return;
    }
    event.preventDefault();
    void submitStudyListSearch();
  };

  /**
   * Handle select for modalities filter
   *
   * @param selectedOptions
   */
  const handleModalitiesChange = selectedOptions => {
    const updatedModalitiesInStudy = selectedOptions.map(option => option.value).join('\\');
    setSelectedModalities(selectedOptions || []);
    setStudyListFilter(prevFilter => ({
      ...prevFilter,
      modalitiesInStudy: updatedModalitiesInStudy,
    }));
  };

  /**
   * Handle select for DICOM modality
   *
   * @param selectedOption
   */
  const handleDICOMModalityChange = selectedOption => {
    setSelectedDICOMModality(selectedOption);
    setStudyListFilter(prevFilter => ({
      ...prevFilter,
      modalityId: selectedOption.value,
    }));
    localStorage.setItem('selectedDICOMModality', selectedOption.value);
  };

  /**
   * Handle select for date range filter
   *
   * @param startDate
   * @param endDate
   */
  const handleDateRangeChange = ({ startDate, endDate }) => {
    if (startDate && endDate) {
      const formattedStartDate = startDate.format('YYYYMMDD');
      const formattedEndDate = endDate.format('YYYYMMDD');
      const formattedDateRange = `${formattedStartDate}-${formattedEndDate}`;

      setStudyListFilter(prevFilter => ({
        ...prevFilter,
        studyDate: formattedDateRange,
      }));
    } else {
      setStudyListFilter(prevFilter => ({ ...prevFilter, studyDate: '' }));
    }

    setStartDate(startDate);
    setEndDate(endDate);
  };

  /**
   * View selected study
   *
   * @param type
   * @param studyInstanceUID
   */
  const viewStudy = (type, studyInstanceUID, modalitiesInStudy, alreadyStored = false) => {
    if (alreadyStored) {
      // An upload is already in PACS-AI: nothing to retrieve from the hospital PACS.
      const search = viewerSearchForStudy(studyInstanceUID, studyListFilter);
      navigate(`/${type === 'segmentation' ? 'segmentation' : 'viewer'}?${search}`);
      return;
    }
    // The viewer URL carries the study and non-identifying filters only (no
    // patientId/patientName: they ended up in browser history and, through the
    // Referer, in server logs). The search itself is kept in session storage.
    const viewerSearch = viewerSearchForStudy(studyInstanceUID, studyListFilter);

    studyRetrieve.start({
      studyInstanceUID,
      modalityId: selectedDICOMModality?.value,
      // The viewer opens once the first series is stored; it shows the other
      // series as they arrive (see progressiveRetrieve).
      onOpen: remainingJobIds => {
        rememberPendingRetrieve(studyInstanceUID, remainingJobIds);
        navigate(`/${type === 'segmentation' ? 'segmentation' : 'viewer'}?${viewerSearch}`);
      },
      onUnauthorized: message => {
        setTimeout(() => {
          logoutUser(navigate, tenantId);
        }, 3000);

        showAlert(message, 'error');
      },
    });
  };

  const selectCustomStyles = {
    control: styles => ({
      ...styles,
      height: '50px',
      backgroundColor: 'rgba(255, 255, 255, 0.1)',
      borderRadius: '8px',
      border: 'none',
      outline: 'none',
    }),
    option: (styles, { isFocused }) => ({
      ...styles,
      border: isFocused ? 'none' : '',
      cursor: 'pointer',
      outline: 'none',
    }),
    input: styles => ({
      ...styles,
      color: 'rgba(255, 255, 255, 0.85)',
    }),
    multiValue: styles => ({
      ...styles,
      backgroundColor: '#c8f469',
      margin: '1px',
      borderRadius: '4px',
      color: 'white',
    }),
    multiValueRemove: styles => ({
      ...styles,
      color: '#1e427e',
      ':hover': {
        backgroundColor: '#1e427e',
        color: 'white',
        borderRadius: '0 3px 3px 0',
      },
    }),
  };

  const filterSelectStyles = isV2
    ? {
        ...selectCustomStyles,
        control: styles => ({
          ...selectCustomStyles.control(styles),
          height: 'auto',
          minHeight: '38px',
          border: '1px solid rgba(255, 255, 255, 0.24)',
          fontSize: '14px',
        }),
        dropdownIndicator: styles => ({ ...styles, padding: '4px 8px' }),
        indicatorSeparator: () => ({ display: 'none' }),
      }
    : selectCustomStyles;

  const worklistColumnLabels: Record<WorklistColumnKey, string> = {
    patientName: t('PatientName'),
    patientId: t('MRN'),
    studyDate: t('StudyDate'),
    studyDescription: t('Description'),
    modalitiesInStudy: t('Modality'),
    accessionNumber: t('AccessionNumber'),
    numberOfStudyRelatedSeries: isV2
      ? t('StudyListSeriesColumn', { defaultValue: 'Series' })
      : t('Instances'),
    processingStatus: t('Processing'),
    processingUpdated: t('ProcessingUpdated', { defaultValue: 'Updated' }),
  };
  const noOptionsMessage = () => t('NoOptions', { defaultValue: 'No options' });
  // Above and below the rows: as wide as the window shows, and in view when the wider
  // table is scrolled sideways (left: the padding of the page and of the card).
  const besideRowsClassName = isV2
    ? 'sticky left-4 max-w-[var(--worklist-controls-width)] sm:left-5 lg:left-7'
    : 'sticky left-[37px] max-w-[var(--worklist-controls-width)] sm:left-[41px] lg:left-[49px]';
  const firstVisibleStudyNumber =
    sortedListSource.length === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1;
  const lastVisibleStudyNumber = Math.min(currentPage * itemsPerPage, sortedListSource.length);

  const selectAllCheckbox = (
    <input
      type="checkbox"
      ref={element => {
        if (element) {
          element.indeterminate =
            selectedStudyInstanceUIDs.length > 0 && !allEligibleVisibleStudiesSelected;
        }
      }}
      checked={allEligibleVisibleStudiesSelected}
      disabled={eligibleVisibleStudyInstanceUIDs.length === 0}
      onChange={event =>
        setSelectedStudyInstanceUIDs(
          event.target.checked ? selectVisibleBulkStudies(eligibleVisibleStudyInstanceUIDs) : []
        )
      }
      aria-label={t('ProcessingBulkSelectAllVisible', {
        defaultValue: 'Select all eligible studies on this page',
      })}
      className="accent-primary h-4 w-4"
    />
  );

  /** The checkbox of a study, with what became of its request to be processed again. */
  const studyCheckbox = (studyInstanceUID: string) => {
    const summary = getStudySummary(studyInstanceUID);
    const requestEntry = getStudyReprocessRequestEntry(studyInstanceUID);
    const hasActiveRun = isActiveRun(summary) || awaitsRequestedRun(requestEntry, summary);
    const selected = selectedStudyInstanceUIDs.includes(studyInstanceUID);
    return (
      <div className="flex flex-col items-start gap-1">
        <input
          type="checkbox"
          checked={selected}
          disabled={isReprocessBlocked(requestEntry, summary)}
          onChange={() =>
            setSelectedStudyInstanceUIDs(previous =>
              toggleBulkStudySelection(previous, studyInstanceUID)
            )
          }
          aria-label={t('ProcessingBulkSelectStudy', {
            defaultValue: 'Select study for reprocessing',
          })}
          title={
            hasActiveRun
              ? t('ProcessingReprocessActiveRun', {
                  defaultValue: 'This study already has an active processing run.',
                })
              : undefined
          }
          className="accent-primary h-4 w-4"
        />
        {requestEntry.status === 'submitting' && (
          <span
            className="text-[10px] text-white/60"
            role="status"
          >
            {t('ProcessingBulkQueueingShort', {
              defaultValue: 'Queueing',
            })}
          </span>
        )}
        {awaitsRequestedRun(requestEntry, summary) && (
          <span
            className="text-[10px] font-semibold text-[#5bea8f]"
            role="status"
          >
            {t(RUN_STATUS_LABELS.queued.key, {
              defaultValue: RUN_STATUS_LABELS.queued.defaultValue,
            })}
          </span>
        )}
        {requestEntry.status === 'error' && (
          <span
            className="text-[10px] font-semibold text-[#ff9b9b]"
            role="alert"
          >
            {t('ProcessingBulkNotQueuedShort', {
              defaultValue: 'Not queued',
            })}
          </span>
        )}
      </div>
    );
  };

  const uploadChip = (studyInstanceUID: string) =>
    studyUploads.available &&
    studyUploads.byStudyUID.has(studyInstanceUID) && (
      <span className="mt-1 block w-fit rounded-full border border-[#8fd14f]/40 bg-[#8fd14f]/10 px-2 py-0.5 text-xs text-[#c9f29b]">
        {uploadChipLabel(t, studyUploads.byStudyUID.get(studyInstanceUID))}
      </span>
    );

  const emptyListText = myUploadsActive
    ? t('NoUploads', { defaultValue: 'You have no uploaded studies.' })
    : t('searchStudyListInfo');

  const showMainResult = headlines.available && !mainResultHidden;

  // table pagination actions
  const TablePagination = () => {
    const paginationItems = getWorklistPaginationItems(currentPage, totalPages);
    return (
      <nav
        className="pagination flex items-center justify-center gap-1"
        aria-label={t('WorklistPagination', { defaultValue: 'Study pages' })}
      >
        <button
          onClick={() => handlePageChange(currentPage - 1)}
          disabled={currentPage === 1}
          aria-label={isV2 ? undefined : t('PreviousPage', { defaultValue: 'Previous page' })}
          className={`${isV2 ? 'px-2 text-white' : 'w-7'} h-7 rounded bg-transparent disabled:cursor-not-allowed disabled:opacity-25`}
        >
          {isV2 ? (
            t('StudyListPrevious', { defaultValue: 'Previous' })
          ) : (
            <img
              src={chevronLefttIcon}
              alt="Chevron left icon"
            />
          )}
        </button>
        {paginationItems.map(item =>
          typeof item === 'number' ? (
            <button
              key={item}
              onClick={() => handlePageChange(item)}
              aria-label={t('GoToPage', {
                page: item,
                defaultValue: 'Go to page {{page}}',
              })}
              aria-current={item === currentPage ? 'page' : undefined}
              className={`min-w-7 h-7 rounded-md px-1 ${
                item === currentPage ? 'text-black' : 'text-white text-opacity-70'
              }`}
              style={{
                background:
                  item === currentPage
                    ? 'linear-gradient(98.05deg, #C8F469 21.15%, #05905E 100%)'
                    : 'rgba(204, 204, 204, 0.1)',
              }}
            >
              {item}
            </button>
          ) : (
            <span
              key={item}
              className="text-white/45 px-1"
              aria-hidden="true"
            >
              …
            </span>
          )
        )}
        <button
          onClick={() => handlePageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          aria-label={isV2 ? undefined : t('NextPage', { defaultValue: 'Next page' })}
          className={`${isV2 ? 'px-2 text-white' : 'w-7'} h-7 rounded bg-transparent disabled:cursor-not-allowed disabled:opacity-25`}
        >
          {isV2 ? (
            t('StudyListNext', { defaultValue: 'Next' })
          ) : (
            <img
              src={chevronRightIcon}
              alt="Chevron right icon"
            />
          )}
        </button>
      </nav>
    );
  };

  /**
   * Dropdown for react-dates select date
   * @param param0
   * @returns
   */
  const renderMonthElement = ({ month, onMonthSelect, onYearSelect }) => {
    const years = [];
    const currentYear = moment().year();

    // generate a range of years for the dropdown
    for (let i = currentYear - 50; i <= currentYear + 50; i++) {
      years.push(i);
    }

    return (
      <div className="MonthElementWrapper">
        <select
          value={month.month()}
          onChange={e => onMonthSelect(month, e.target.value)}
        >
          {viewerMonthNames().map((label, index) => (
            <option
              key={index}
              value={index}
            >
              {label}
            </option>
          ))}
        </select>
        <select
          value={month.year()}
          onChange={e => onYearSelect(month, e.target.value)}
        >
          {years.map(year => (
            <option
              key={year}
              value={year}
            >
              {year}
            </option>
          ))}
        </select>
      </div>
    );
  };

  return (
    // What scrolls here is `relative`: text for screen readers (sr-only) is positioned, and
    // is only cut off by a positioned ancestor. Else it makes the document higher.
    <div className="relative flex h-screen w-screen max-w-full flex-col overflow-hidden bg-[#151815]">
      <WorklistTopNavigation fixturePreview={showStudyProcessingFixtures} />
      <main
        ref={pageRef}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        tabIndex={0}
        className="ohif-scrollbar ohif-scrollbar-stable-gutter focus-visible:ring-primary relative mx-auto flex min-h-0 w-full max-w-[1900px] grow flex-col overflow-auto px-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset sm:px-5 lg:px-7"
      >
        {showStudyProcessingFixtures && (
          <div className="flex items-baseline gap-4 pb-5 pt-6">
            <h1 className="text-2xl font-bold text-white">
              {t('ProcessingStudyWorklist', { defaultValue: 'Study Worklist' })}
            </h1>
            <span className="text-white/35 text-xs">
              {t('ProcessingStudyCount', {
                count: tableDataSource.length,
                defaultValue: '{{count}} studies',
              })}{' '}
              ·{' '}
              {t('ProcessingJoinedByUID', {
                defaultValue: 'processing status joined by StudyInstanceUID',
              })}
            </span>
          </div>
        )}
        <div
          ref={filtersRef}
          className={`sticky left-0 top-[var(--worklist-filters-top)] z-30 -mx-4 shrink-0 bg-[#151815] px-4 sm:-mx-5 sm:px-5 lg:-mx-7 lg:px-7 ${isV2 ? 'pb-2 pt-3' : 'pb-5'}`}
        >
          <div
            className={
              isV2
                ? 'w-full'
                : 'w-full rounded-xl border border-white/10 bg-[#1c201c]/95 shadow-lg backdrop-blur'
            }
          >
            <div
              onKeyDown={searchOnEnter}
              className={
                isV2
                  ? 'study-list-v2-filters flex w-full flex-wrap items-start gap-2'
                  : 'flex w-full flex-wrap items-center gap-3 bg-transparent p-5'
              }
            >
              <Input
                value={studyListFilter.patientName?.replace(/\*/g, '') || ''}
                placeholder={t('Patient name')}
                id="PatientName"
                className="w-full min-w-[140px] flex-1"
                type="text"
                onChange={e => handleInputChange('patientName', e.target.value)}
              />
              <Input
                value={studyListFilter.patientId?.replace(/\*/g, '') || ''}
                placeholder={t('MRN')}
                id="MRN"
                className="w-full min-w-[140px] flex-1"
                type="text"
                onChange={e => handleInputChange('patientId', e.target.value)}
              />
              <div
                className={`w-full flex-1 sm:flex-none ${isV2 ? 'sm:w-[236px]' : 'md:w-[300px]'}`}
              >
                <DateRangeFilter
                  startDate={startDate}
                  endDate={endDate}
                  onDatesChange={handleDateRangeChange}
                  onInvalidChange={handleDateInvalidChange}
                  showErrors={isDateErrorShown}
                  renderMonthElement={renderMonthElement}
                />
              </div>
              <Input
                value={studyListFilter.studyDescription?.replace(/\*/g, '') || ''}
                placeholder={t('Description')}
                id="Description"
                className="w-full min-w-[140px] flex-1"
                type="text"
                onChange={e => handleInputChange('studyDescription', e.target.value.toUpperCase())}
              />
              <Select
                isMulti
                placeholder={t('Modality')}
                value={selectedModalities}
                options={studyModalityFilterOptions}
                noOptionsMessage={noOptionsMessage}
                onChange={handleModalitiesChange}
                styles={filterSelectStyles}
                className={`w-full bg-transparent ${isV2 ? 'md:w-[150px]' : 'md:w-[180px]'}`}
                classNamePrefix="select"
              />
              <Input
                value={studyListFilter.accessionNumber?.replace(/\*/g, '') || ''}
                id="Accession"
                placeholder={t('Accession #')}
                className="w-full min-w-[140px] flex-1"
                type="text"
                onChange={e => handleInputChange('accessionNumber', e.target.value)}
              />
              <Button
                disabled={isStudyListDataLoading}
                className={`h-[51px] w-full rounded-lg !px-5 ${isV2 ? 'md:w-auto' : 'md:w-[100px]'}`}
                onClick={submitStudyListSearch}
              >
                {isStudyListDataLoading ? '...' : t('Search')}
              </Button>
              <UploadStudiesButton
                triggerContainer={isUploadInControls ? uploadSlot : undefined}
                onUploaded={() => void studyUploads.refresh()}
                onAnalyse={studyInstanceUID => navigate(aiAnalysisPath(studyInstanceUID))}
              />
            </div>
          </div>
        </div>
        {/* The card: controls, rows and pages each draw their part of its border, as the
            rows pass under the two others. As wide as the table. */}
        <div className={`flex shrink-0 grow flex-col ${isV2 ? 'min-w-[920px]' : 'min-w-[1162px]'}`}>
          <div
            ref={controlsRef}
            className="sticky top-[var(--worklist-controls-top)] z-[25] shrink-0 bg-[#151815]"
          >
            <div
              className={
                isV2
                  ? 'pb-2'
                  : 'rounded-t-xl border border-b-0 border-white/10 bg-[#212421] px-5 pt-5'
              }
            >
              <div className={`${besideRowsClassName} ${isV2 ? 'study-list-v2-controls' : ''}`}>
                <div
                  data-controls-row
                  className={`flex flex-wrap items-center ${isV2 ? 'min-h-10 gap-x-5 gap-y-1' : 'gap-3'}`}
                >
                  {studyUploads.available && (
                    <label
                      className={`flex cursor-pointer items-center gap-2 text-white ${isV2 ? 'text-[14px]' : 'text-[16px]'}`}
                    >
                      <input
                        type="checkbox"
                        className="accent-primary h-4 w-4"
                        checked={showMyUploads}
                        onChange={event => {
                          setShowMyUploads(event.target.checked);
                          setCurrentPage(1);
                          setExpandedStudyRows({});
                        }}
                      />
                      {t('MyUploads', { defaultValue: 'My uploads' })}
                    </label>
                  )}
                  {isUploadInControls && (
                    <div
                      ref={setUploadSlot}
                      className="study-list-v2-upload contents"
                    />
                  )}
                  <WorklistColumnVisibilityMenu
                    availableColumns={availableColumns}
                    labels={worklistColumnLabels}
                    visibleColumns={effectiveVisibleColumns}
                    onToggle={handleColumnToggle}
                    buttonLabel={t('Columns', { defaultValue: 'Columns' })}
                    {...(isV2 && {
                      buttonClassName:
                        'focus-visible:ring-primary cursor-pointer list-none rounded text-[14px] font-medium text-white hover:text-primary focus:outline-none focus-visible:ring-2',
                      panelClassName: 'left-0',
                      sorting: {
                        sort: worklistSort,
                        onSort: handleSortChange,
                        label: column =>
                          t('StudyListSortBy', { column, defaultValue: 'Sort by {{column}}' }),
                      },
                    })}
                  >
                    {headlines.available && (
                      <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm text-white hover:bg-white/5">
                        <input
                          type="checkbox"
                          className="accent-primary h-4 w-4"
                          checked={!mainResultHidden}
                          onChange={event => setMainResultHidden(!event.target.checked)}
                        />
                        <span>{t('StudyListMainResult', { defaultValue: 'Main result' })}</span>
                      </label>
                    )}
                  </WorklistColumnVisibilityMenu>
                  {isV2 && canBulkReprocessStudies && (
                    <StudyBulkReprocessAction
                      selectedStudyInstanceUIDs={selectedStudyInstanceUIDs}
                      onSelectionChange={applyLatestEligibleBulkSelection}
                      refreshVisibleStudySnapshot={retryVisibleStudyProcessingSnapshot}
                      runHistoryTransport={restRunHistoryTransport}
                      buttonClassName="border-primary text-primary h-8 rounded-md border px-3 text-[14px] font-medium hover:bg-[#c8f469]/10 disabled:cursor-not-allowed disabled:border-white/20 disabled:text-white/40"
                      clearClassName="h-8 rounded-md px-1 text-[14px] text-white/70 hover:text-white hover:underline disabled:opacity-40"
                    />
                  )}
                  <div className={`ml-auto flex items-center ${isV2 ? 'gap-1' : 'gap-3'}`}>
                    <span className={`text-white ${isV2 ? 'text-[14px]' : 'text-[16px]'}`}>
                      {isV2
                        ? t('StudyListDicomSource', { defaultValue: 'DICOM source:' })
                        : t('DICOM Modality')}
                    </span>
                    <Select
                      placeholder={t('Modality')}
                      value={selectedDICOMModality}
                      options={modalityOptions.map(option => ({ value: option, label: option }))}
                      noOptionsMessage={noOptionsMessage}
                      onChange={selectedOption => {
                        handleDICOMModalityChange(selectedOption);
                        setSelectedDICOMModality(selectedOption);
                      }}
                      styles={{
                        ...selectCustomStyles,
                        singleValue: provided => ({
                          ...provided,
                          color: 'white', // Ensure the selected value is visible
                        }),
                        ...(isV2 && {
                          control: styles => ({
                            ...styles,
                            minHeight: '32px',
                            backgroundColor: 'transparent',
                            border: 'none',
                            fontSize: '14px',
                          }),
                          valueContainer: styles => ({ ...styles, padding: '0 4px' }),
                          dropdownIndicator: styles => ({ ...styles, padding: '4px' }),
                          indicatorSeparator: () => ({ display: 'none' }),
                          menu: styles => ({
                            ...styles,
                            right: 0,
                            width: 'max-content',
                            minWidth: '100%',
                          }),
                        }),
                      }}
                      aria-label={
                        isV2
                          ? t('StudyListDicomSource', { defaultValue: 'DICOM source:' })
                          : undefined
                      }
                      className={isV2 ? 'min-w-[96px]' : 'min-w-[180px] bg-transparent'}
                      classNamePrefix="select"
                    />
                  </div>
                </div>
                {!isV2 && canBulkReprocessStudies && (
                  <div
                    data-controls-row
                    className="min-h-10 mt-4 flex items-center border-t border-white/10 pt-4"
                  >
                    <StudyBulkReprocessAction
                      selectedStudyInstanceUIDs={selectedStudyInstanceUIDs}
                      onSelectionChange={applyLatestEligibleBulkSelection}
                      refreshVisibleStudySnapshot={retryVisibleStudyProcessingSnapshot}
                      runHistoryTransport={restRunHistoryTransport}
                    />
                  </div>
                )}
                <div
                  ref={bannerRef}
                  className={isV2 ? 'flow-root [&>*]:mt-2' : 'flow-root [&>*]:mt-4'}
                >
                  {showStudyProcessing && <StudyProcessingConnectionBanner />}
                </div>
              </div>
            </div>
          </div>
          <div
            className={`min-h-[260px] grow ${isV2 ? '' : 'border-x border-white/10 bg-[#212421] px-5'}`}
          >
            {tutorialFoundNothing && (
              <span
                hidden
                data-tour-id={WORKLIST_NO_STUDIES_TOUR_ID}
              />
            )}
            {(myUploadsActive && isLoadingUploadRows) ||
            (!myUploadsActive &&
              isStudyListDataLoading &&
              !Object.values(filterRef.current).every(value => value === '')) ? (
              <div className="flex items-center justify-center p-5 text-center text-white">
                <span className="text-lg font-normal text-opacity-70">
                  {t('Searching for data')} ...
                </span>
              </div>
            ) : isV2 ? (
              <StudyTable
                rows={currentItems}
                emptyText={emptyListText}
                isColumnVisible={isColumnVisible}
                labels={worklistColumnLabels}
                sort={worklistSort}
                onSort={handleSortChange}
                selectAll={canBulkReprocessStudies ? selectAllCheckbox : null}
                renderSelect={row => studyCheckbox(row.studyInstanceUID)}
                isSelected={row => selectedStudyInstanceUIDs.includes(row.studyInstanceUID)}
                isOpen={row => Boolean(expandedStudyRows[row.studyInstanceUID])}
                onToggle={row => toggleRow(row.studyInstanceUID)}
                renderChip={row => uploadChip(row.studyInstanceUID)}
                tourIdOf={row =>
                  row.studyInstanceUID === tutorialStudyUID ? WORKLIST_STUDY_ROW_TOUR_ID : undefined
                }
                getStudySummary={getStudySummary}
                onRetryStatus={retryVisibleStudyProcessingSnapshot}
                headlines={headlines}
                showMainResult={showMainResult}
                renderDetails={row => {
                  const open = (type: string) =>
                    viewStudy(
                      type,
                      row.studyInstanceUID,
                      row.modalitiesInStudy,
                      Boolean((row as { isLocalUpload?: boolean }).isLocalUpload)
                    );
                  return (
                    <StudyDetails
                      studyInstanceUID={row.studyInstanceUID}
                      headline={
                        headlines.available ? headlines.studies[row.studyInstanceUID] : null
                      }
                      onRetryHeadline={
                        headlines.available && headlines.notLoaded.includes(row.studyInstanceUID)
                          ? () => headlines.retry(row.studyInstanceUID)
                          : undefined
                      }
                      showProcessing={showStudyProcessing}
                      showRunHistory={showStudyProcessingRunHistory}
                      canReprocessStudy={canReprocessStudy}
                      reprocessingDisabled={showStudyProcessingFixtures}
                      refreshVisibleStudySnapshot={retryVisibleStudyProcessingSnapshot}
                      runHistoryTransport={
                        showStudyProcessingFixtures ? undefined : restRunHistoryTransport
                      }
                      onOpenResult={modelExecutionResultViewer.open}
                      onOpenViewer={() => open('viewer')}
                      onOpenSegmentation={() => open('segmentation')}
                      openViewerTourId={
                        row.studyInstanceUID === tutorialStudyUID
                          ? WORKLIST_OPEN_VIEWER_TOUR_ID
                          : undefined
                      }
                      className={`${besideRowsClassName} ${canBulkReprocessStudies ? 'pl-[80px]' : 'pl-9'}`}
                    />
                  );
                }}
              />
            ) : (
              <table className="mb-4 w-full min-w-[1120px] table-fixed rounded-xl border-none bg-transparent">
                <thead className="sticky top-[var(--worklist-header-top)] z-20 bg-[#202420] shadow-sm">
                  <tr className="bg-[#202420]">
                    {canBulkReprocessStudies && (
                      <th className="w-[4%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {selectAllCheckbox}
                      </th>
                    )}
                    {isColumnVisible('patientName') && (
                      <WorklistSortableHeader
                        column="patientName"
                        label={worklistColumnLabels.patientName}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[12%]"
                      />
                    )}
                    {isColumnVisible('patientId') && (
                      <WorklistSortableHeader
                        column="patientId"
                        label={worklistColumnLabels.patientId}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[8%]"
                      />
                    )}
                    {isColumnVisible('studyDate') && (
                      <WorklistSortableHeader
                        column="studyDate"
                        label={worklistColumnLabels.studyDate}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[9%]"
                      />
                    )}
                    {isColumnVisible('studyDescription') && (
                      <WorklistSortableHeader
                        column="studyDescription"
                        label={worklistColumnLabels.studyDescription}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[18%]"
                      />
                    )}
                    {isColumnVisible('modalitiesInStudy') && (
                      <WorklistSortableHeader
                        column="modalitiesInStudy"
                        label={worklistColumnLabels.modalitiesInStudy}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[8%]"
                      />
                    )}
                    {isColumnVisible('accessionNumber') && (
                      <WorklistSortableHeader
                        column="accessionNumber"
                        label={worklistColumnLabels.accessionNumber}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[10%]"
                      />
                    )}
                    {isColumnVisible('numberOfStudyRelatedSeries') && (
                      <WorklistSortableHeader
                        column="numberOfStudyRelatedSeries"
                        label={worklistColumnLabels.numberOfStudyRelatedSeries}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[7%]"
                      />
                    )}
                    {isColumnVisible('processingStatus') && (
                      <WorklistSortableHeader
                        column="processingStatus"
                        label={worklistColumnLabels.processingStatus}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[20%]"
                      />
                    )}
                    {isColumnVisible('processingUpdated') && (
                      <WorklistSortableHeader
                        column="processingUpdated"
                        label={worklistColumnLabels.processingUpdated}
                        sort={worklistSort}
                        onSort={handleSortChange}
                        className="w-[8%]"
                      />
                    )}
                  </tr>
                </thead>
                {listSource.length > 0 ? (
                  <tbody className="!rounded-lg bg-transparent">
                    {currentItems.map(row => {
                      return (
                        <React.Fragment key={row.studyInstanceUID}>
                          <tr
                            className="expandable-row my-5 !rounded-lg bg-white bg-opacity-[10%] px-2 py-2 text-white"
                            data-tour-id={
                              row.studyInstanceUID === tutorialStudyUID
                                ? WORKLIST_STUDY_ROW_TOUR_ID
                                : undefined
                            }
                          >
                            {canBulkReprocessStudies && (
                              <td
                                className="w-16 px-4 py-2"
                                onClick={event => event.stopPropagation()}
                              >
                                {studyCheckbox(row.studyInstanceUID)}
                              </td>
                            )}
                            {isColumnVisible('patientName') && (
                              <td
                                className={`text-md min-w-0 px-4 py-2 font-normal ${
                                  expandedStudyRows[row.studyInstanceUID]
                                    ? 'border-primary rounded-tl-lg border-l-[3px]'
                                    : 'rounded-l-lg'
                                } ${lastVisibleColumn === 'patientName' ? 'rounded-r-lg' : ''}`}
                              >
                                <div
                                  className="min-w-0"
                                  title={row.patientName || undefined}
                                >
                                  <StudyRowDisclosure
                                    expanded={Boolean(expandedStudyRows[row.studyInstanceUID])}
                                    controls={`study-details-${row.studyInstanceUID}`}
                                    onToggle={() => toggleRow(row.studyInstanceUID)}
                                  >
                                    {row.patientName}
                                  </StudyRowDisclosure>
                                </div>
                                {uploadChip(row.studyInstanceUID)}
                              </td>
                            )}
                            {isColumnVisible('patientId') && (
                              <td
                                className={`text-md min-w-0 px-4 py-2 font-normal ${lastVisibleColumn === 'patientId' ? 'rounded-r-lg' : ''}`}
                              >
                                <span
                                  className="block truncate"
                                  title={row.patientId || undefined}
                                >
                                  {row.patientId.substring(0, 10)}
                                </span>
                              </td>
                            )}
                            {isColumnVisible('studyDate') && (
                              <td
                                className={`text-md min-w-0 px-4 py-2 font-normal ${lastVisibleColumn === 'studyDate' ? 'rounded-r-lg' : ''}`}
                              >
                                <span
                                  className="block truncate"
                                  title={formatViewerDICOMDate(row.studyDate) || undefined}
                                >
                                  {formatViewerDICOMDate(row.studyDate)}
                                </span>
                              </td>
                            )}
                            {isColumnVisible('studyDescription') && (
                              <td
                                className={`text-md min-w-0 px-4 py-2 font-normal ${lastVisibleColumn === 'studyDescription' ? 'rounded-r-lg' : ''}`}
                              >
                                <span
                                  className="block truncate"
                                  title={row.studyDescription || undefined}
                                >
                                  {row.studyDescription}
                                </span>
                              </td>
                            )}
                            {isColumnVisible('modalitiesInStudy') && (
                              <td
                                className={`text-md min-w-0 px-4 py-2 font-normal ${lastVisibleColumn === 'modalitiesInStudy' ? 'rounded-r-lg' : ''}`}
                              >
                                <span
                                  className="block truncate"
                                  title={row.modalitiesInStudy || undefined}
                                >
                                  {row.modalitiesInStudy}
                                </span>
                              </td>
                            )}
                            {isColumnVisible('accessionNumber') && (
                              <td
                                className={`min-w-0 px-4 py-2 ${lastVisibleColumn === 'accessionNumber' ? 'rounded-r-lg' : ''}`}
                              >
                                <span
                                  className="block truncate"
                                  title={row.accessionNumber || undefined}
                                >
                                  {row.accessionNumber}
                                </span>
                              </td>
                            )}
                            {isColumnVisible('numberOfStudyRelatedSeries') && (
                              <td
                                className={`px-4 py-2 text-sm font-normal ${lastVisibleColumn === 'numberOfStudyRelatedSeries' ? 'rounded-r-lg' : ''}`}
                              >
                                {row.numberOfStudyRelatedSeries}
                              </td>
                            )}
                            {isColumnVisible('processingStatus') && (
                              <td
                                className={`min-w-0 px-4 py-2 ${lastVisibleColumn === 'processingStatus' ? 'rounded-r-lg' : ''}`}
                              >
                                <StudyProcessingStatus
                                  studyInstanceUID={row.studyInstanceUID}
                                  onRetry={retryVisibleStudyProcessingSnapshot}
                                />
                              </td>
                            )}
                            {isColumnVisible('processingUpdated') && (
                              <td
                                className={`px-4 py-2 ${lastVisibleColumn === 'processingUpdated' ? 'rounded-r-lg' : ''}`}
                              >
                                <StudyProcessingUpdated studyInstanceUID={row.studyInstanceUID} />
                              </td>
                            )}
                          </tr>
                          {expandedStudyRows[row.studyInstanceUID] && (
                            <tr
                              id={`study-details-${row.studyInstanceUID}`}
                              className="expandable-content mb-5 bg-white bg-opacity-[10%] pb-5"
                            >
                              <td
                                colSpan={tableColumnCount}
                                className="border-primary min-w-0 overflow-clip rounded-bl-lg rounded-br-lg border-l-[3px] px-4 py-4"
                              >
                                <div>
                                  {/* Under the header row of the table, which stays at the top. */}
                                  <div
                                    data-study-tools
                                    className="sticky top-[calc(var(--worklist-header-top)+44px)] z-10 -mt-4 mb-4 flex items-center gap-3 border-b border-white/5 bg-[#343834] py-4"
                                  >
                                    <h1 className="text-lg text-white text-opacity-70">
                                      {t('Tools')}
                                    </h1>
                                    <span
                                      className="inline-flex"
                                      data-tour-id={
                                        row.studyInstanceUID === tutorialStudyUID
                                          ? WORKLIST_OPEN_VIEWER_TOUR_ID
                                          : undefined
                                      }
                                    >
                                      <Button
                                        onClick={() => {
                                          viewStudy(
                                            'viewer',
                                            row.studyInstanceUID,
                                            row.modalitiesInStudy,
                                            Boolean(row.isLocalUpload)
                                          );
                                        }}
                                      >
                                        {t('BasicViewer')}
                                      </Button>
                                    </span>
                                    <Button
                                      onClick={() => {
                                        viewStudy(
                                          'segmentation',
                                          row.studyInstanceUID,
                                          row.modalitiesInStudy,
                                          Boolean(row.isLocalUpload)
                                        );
                                      }}
                                    >
                                      {t('Segmentation')}
                                    </Button>
                                  </div>
                                  {showStudyProcessing && (
                                    <StudyProcessingAttention
                                      studyInstanceUID={row.studyInstanceUID}
                                    />
                                  )}
                                  {showStudyProcessing && showStudyProcessingRunHistory && (
                                    <StudyProcessingRunHistoryPanel
                                      studyInstanceUID={row.studyInstanceUID}
                                      canReprocessStudy={canReprocessStudy}
                                      reprocessingDisabled={showStudyProcessingFixtures}
                                      refreshVisibleStudySnapshot={
                                        retryVisibleStudyProcessingSnapshot
                                      }
                                      runHistoryTransport={
                                        showStudyProcessingFixtures
                                          ? undefined
                                          : restRunHistoryTransport
                                      }
                                      onSelectExecutionResult={modelExecutionResultViewer.open}
                                    />
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                          {/* adding an empty row for spacing */}
                          <tr
                            className="h-3"
                            aria-hidden="true"
                          ></tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                ) : (
                  <tbody>
                    <tr>
                      <td
                        colSpan={Math.max(1, tableColumnCount)}
                        className="p-5 text-center"
                      >
                        <div className="flex h-full w-full items-center justify-center">
                          <span className="mt-5 text-lg font-normal text-white text-opacity-70">
                            {emptyListText}
                          </span>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                )}
              </table>
            )}
          </div>
          <div
            ref={footerRef}
            className={`sticky bottom-0 z-20 shrink-0 bg-[#151815] ${isV2 ? '' : 'pb-5'}`}
          >
            <div
              className={
                isV2
                  ? 'flow-root'
                  : 'flow-root rounded-b-xl border border-t-0 border-white/10 bg-[#212421] px-5 pb-5'
              }
            >
              {sortedListSource.length > 0 && (
                <div
                  className={`text-white/65 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 text-sm ${isV2 ? 'px-3 py-2.5' : 'mt-1 pt-4'} ${besideRowsClassName}`}
                >
                  <span>
                    {t(isV2 ? 'StudyListRange' : 'WorklistShowingRange', {
                      from: firstVisibleStudyNumber,
                      to: lastVisibleStudyNumber,
                      total: sortedListSource.length,
                      defaultValue: isV2
                        ? '{{from}} to {{to}} of {{total}} exams'
                        : 'Showing {{from}}–{{to}} of {{total}} studies',
                    })}
                  </span>
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2">
                      {!isV2 && <span>{t('RowsPerPage', { defaultValue: 'Rows per page' })}</span>}
                      <select
                        value={itemsPerPage}
                        onChange={event =>
                          handleItemsPerPageChange(
                            Number(event.target.value) as WorklistItemsPerPage
                          )
                        }
                        className="focus:ring-primary border-white/15 rounded border bg-[#202420] px-2 py-1 text-white focus:outline-none focus:ring-2"
                      >
                        {[10, 25, 50].map(size => (
                          <option
                            key={size}
                            value={size}
                          >
                            {size}
                          </option>
                        ))}
                      </select>
                      {isV2 && (
                        <span>{t('StudyListRowsPerPage', { defaultValue: 'rows per page' })}</span>
                      )}
                    </label>
                    {totalPages > 1 && <TablePagination />}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
      <ModelExecutionResultDrawer
        state={modelExecutionResultViewer.state}
        onClose={modelExecutionResultViewer.close}
        onRetry={modelExecutionResultViewer.retry}
      />
      <StudyRetrieveModal
        phase={studyRetrieve.phase}
        onCancel={studyRetrieve.cancel}
        onClose={studyRetrieve.close}
      />
    </div>
  );
}

export default WorkList;
