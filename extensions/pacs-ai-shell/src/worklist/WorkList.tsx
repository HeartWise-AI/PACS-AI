import React, { useState, useEffect, useCallback, useRef, useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Select from 'react-select';
import { DateRangePicker } from 'react-dates';
import { useQuery } from 'react-query';
import moment from 'moment';
import { Button, Input } from '@pacs-ai/ui';
import { modalityOptions as studyModalityFilterOptions } from './modalityOptions';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { summarizeRetrieveJobs } from '@pacs-ai/extension-inference/src/studyRefresh/retrieveJobs';
import {
  firstSeriesJobIds,
  isReadyToOpen,
  rememberPendingRetrieve,
} from '@pacs-ai/extension-inference/src/studyRefresh/progressiveRetrieve';
import { rememberStudySourceModality } from '@pacs-ai/extension-inference/src/studyRefresh/sourceModality';
import Modal from '../components/Modal';
import { JobState } from '@pacs-ai/extension-core/src/api/orthancDTO';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { AlertContext } from '../alerts';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import circularLoading from '../assets/pacs/icons/circular-loading.png';
import closeInactive from '../assets/pacs/icons/close-inactive.png';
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
import { useInferenceProcessing } from '@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider';
import {
  findProcessingNotificationStudyPage,
  PROCESSING_NOTIFICATION_STUDY_PARAM,
} from '@pacs-ai/extension-inference/src/processingNotificationNavigation';
import { toggleExpandedStudyRow, type ExpandedStudyRows } from './expandedStudyRows';
import { sortStudiesNewestFirst } from './sortStudies';
import {
  retainBulkStudySelection,
  selectVisibleBulkStudies,
  toggleBulkStudySelection,
} from './bulkStudySelection';
import WorklistTopNavigation from './WorklistTopNavigation';
import StudyRowDisclosure from './StudyRowDisclosure';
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
import { useStudyUploads } from './uploads/useStudyUploads';
import { fetchUploadedStudyRows } from './uploads/uploadedStudyRows';
import { uploadChipLabel } from './uploads/uploadsModel';

function WorkList() {
  const { t } = useTranslation('StudyList');
  const navigate = useNavigate();
  const showAlert = useContext(AlertContext);
  const [isOpenOrthancServiceModal, setIsOpenOrthancServiceModal] = useState<boolean>(false);
  const [isStudyListDataLoading, setIsStudyListDataLoading] = useState<boolean>(false);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [modalityOptions, setModalityOptions] = useState<string[]>([]);
  const [areDICOMModalitiesLoaded, setAreDICOMModalitiesLoaded] = useState(false);
  const [tableDataSource, setTableDataSource] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(10);
  const studyUploads = useStudyUploads();
  // "My uploads": the user's uploaded studies, read from PACS-AI's own store,
  // in place of the hospital PACS search results.
  const [showMyUploads, setShowMyUploads] = useState(false);
  const [uploadRows, setUploadRows] = useState([]);
  const [isLoadingUploadRows, setIsLoadingUploadRows] = useState(false);
  const myUploadsActive = showMyUploads && studyUploads.available;
  const listSource = myUploadsActive ? uploadRows : tableDataSource;
  const [expandedStudyRows, setExpandedStudyRows] = useState<ExpandedStudyRows>({});
  const [selectedStudyInstanceUIDs, setSelectedStudyInstanceUIDs] = useState<string[]>([]);
  const [jobInfo, setJobInfo] = useState({
    id: '',
    priority: 0,
    progress: 0,
    state: JobState.RUNNING,
  });
  const [syncingStudyProgress, setSyncingStudyProgress] = useState(0);
  const [studyQueryId, setStudyQueryId] = useState('');
  const [focusedInput, setFocusedInput] = useState(null);
  const totalPages = Math.ceil(listSource.length / itemsPerPage);
  const currentItems = useMemo(
    () => listSource.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage),
    [currentPage, itemsPerPage, listSource]
  );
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
  const [studyListFilter, setStudyListFilter] = useState<WorklistSearchFilters>(() => {
    const today = moment().format('YYYYMMDD');
    return createWorklistSearchFilters({ studyDate: `${today}-${today}` });
  });
  const filterRef = useRef(studyListFilter);
  const restoredIdentityRef = useRef<string | null>(null);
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
  const { getStudyReprocessRequestEntry, getStudySummary } = useStudyProcessing();
  const canBulkReprocessStudies =
    showStudyProcessing && canReprocessStudy && !showStudyProcessingFixtures;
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
  const visibleStudyInstanceUIDs = useMemo(
    () => currentItems.map(study => study.studyInstanceUID),
    [currentItems]
  );
  const eligibleVisibleStudyInstanceUIDs = canBulkReprocessStudies
    ? currentItems
        .filter(study => {
          const phase = getStudySummary(study.studyInstanceUID)?.phase;
          return phase !== 'QUEUED' && phase !== 'PROCESSING';
        })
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
        ? pickTutorialStudy(tableDataSource, tutorialLocalUIDs)?.studyInstanceUID ?? null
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
    setSelectedStudyInstanceUIDs([]);
    setCurrentPage(page);
    if (studyProcessingAuthIdentity) {
      updateSubmittedWorklistSearchPage(studyProcessingAuthIdentity, page);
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
    console.log(startDate, moment());
    if (startDate && endDate) {
      const formattedStartDate = startDate.format('YYYYMMDD');
      const formattedEndDate = endDate.format('YYYYMMDD');
      const formattedDateRange = `${formattedStartDate}-${formattedEndDate}`;

      setStudyListFilter(prevFilter => ({
        ...prevFilter,
        studyDate: formattedDateRange,
      }));
    }

    setStartDate(startDate);
    setEndDate(endDate);
  };

  /**
   * Clear date range
   */
  const handleClearDates = () => {
    setStartDate(null);
    setEndDate(null);

    setStudyListFilter(prevFilter => ({
      ...prevFilter,
      studyDate: '',
    }));
  };

  /**
   * View selected study
   *
   * @param type
   * @param studyInstanceUID
   */
  const viewStudy = async (type, studyInstanceUID, modalitiesInStudy, alreadyStored = false) => {
    if (alreadyStored) {
      // An upload is already in PACS-AI: nothing to retrieve from the hospital PACS.
      const search = viewerSearchForStudy(studyInstanceUID, studyListFilter);
      navigate(`/${type === 'segmentation' ? 'segmentation' : 'viewer'}?${search}`);
      return;
    }
    setIsOpenOrthancServiceModal(true);

    let jobInfoResponse;
    // The viewer URL carries the study and non-identifying filters only (no
    // patientId/patientName: they ended up in browser history and, through the
    // Referer, in server logs). The search itself is kept in session storage.
    const viewerSearch = viewerSearchForStudy(studyInstanceUID, studyListFilter);

    // the viewer's "Refresh study from PACS" retrieves from the same modality
    rememberStudySourceModality(studyInstanceUID, selectedDICOMModality?.value);

    try {
      // retrieve modality study
      const modalityStudyResponse = await orthancRepository.RetrieveModalityStudy({
        modalityId: selectedDICOMModality.value,
        studyInstanceUID,
      });

      // extract job IDs from the response
      const jobIds = modalityStudyResponse.data.map(item => item.id);
      // The viewer opens once the first series is stored; it shows the other
      // series as they arrive (see progressiveRetrieve).
      const firstIds = firstSeriesJobIds(modalityStudyResponse.data);
      let opened = false;

      const openViewer = (remainingJobIds: string[]) => {
        rememberPendingRetrieve(studyInstanceUID, remainingJobIds);
        if (type === 'viewer') {
          navigate(`/viewer?${viewerSearch}`);
        }
        if (type === 'segmentation') {
          navigate(`/segmentation?${viewerSearch}`);
        }
      };

      // get job info every second
      const intervalId = setInterval(async () => {
        if (opened) {
          return;
        }
        jobInfoResponse = await orthancRepository.GetJobsInfo({
          jobIds: jobIds,
        });
        if (opened) {
          return;
        }

        // overall progress: share of the jobs that have completed (progress
        // is 100%), rounded down to nearest integer
        const { overallProgress } = summarizeRetrieveJobs(jobInfoResponse.data);
        const ready = overallProgress === 100 || isReadyToOpen(jobInfoResponse.data, firstIds);

        setSyncingStudyProgress(overallProgress);

        // set job info
        setJobInfo({
          id: jobInfoResponse.data[0].id,
          priority: jobInfoResponse.data[0].priority,
          progress: overallProgress,
          state: ready ? JobState.SUCCESS : JobState.RUNNING,
        });

        // open as soon as the first series is in, with no extra pause
        if (ready) {
          opened = true;
          clearInterval(intervalId);
          const remaining = jobInfoResponse.data
            .filter(job => !(job.progress === 100 && job.state === JobState.SUCCESS))
            .map(job => job.id);
          openViewer(overallProgress === 100 ? [] : remaining);
        }
      }, 1000);
    } catch (error) {
      if (error.errorCode === Error.DUPLICATE_RECORD) {
        if (type === 'viewer') {
          navigate(`/viewer?${viewerSearch}`);
        }
        if (type === 'segmentation') {
          navigate(`/segmentation?${viewerSearch}`);
        }
      }

      if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
        setTimeout(() => {
          logoutUser(navigate, tenantId);
        }, 3000);

        showAlert(error.message, 'error');
      }
    }
  };

  /**
   * Format date
   */
  function formatDate(dateString) {
    const year = dateString.substring(0, 4);
    const month = dateString.substring(4, 6) - 1; // Months are 0-indexed in JavaScript
    const day = dateString.substring(6, 8);

    const date = new Date(year, month, day);

    const options = { year: 'numeric', month: 'short', day: 'numeric' };
    return new Intl.DateTimeFormat('en-US', options).format(date);
  }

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

  // table pagination actions
  const TablePagination = () => {
    const pageNumbers = [];
    for (let i = 1; i <= totalPages; i++) {
      pageNumbers.push(i);
    }
    return (
      <div className="pagination flex items-center justify-center gap-1">
        <button
          onClick={() => handlePageChange(currentPage - 1)}
          className={`h-5 w-5 bg-transparent ${currentPage === 1 ? 'invisible' : 'visible'}`}
        >
          <img
            src={chevronLefttIcon}
            alt="Chevron left icon"
          />
        </button>
        {pageNumbers.map(number => (
          <button
            key={number}
            onClick={() => handlePageChange(number)}
            className={`h-7 w-7 rounded-md ${
              number === currentPage ? 'text-black' : 'text-white text-opacity-70'
            }`}
            style={{
              background:
                number === currentPage
                  ? 'linear-gradient(98.05deg, #C8F469 21.15%, #05905E 100%)'
                  : 'rgba(204, 204, 204, 0.1)',
            }}
          >
            {number}
          </button>
        ))}
        <button
          onClick={() => handlePageChange(currentPage + 1)}
          className={`h-5 w-5 bg-transparent ${
            currentPage === totalPages ? 'invisible' : 'visible'
          }`}
        >
          <img
            src={chevronRightIcon}
            alt="Chevron right icon"
          />
        </button>
      </div>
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
          {moment.months().map((label, index) => (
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
    <div className="flex h-screen w-screen max-w-full flex-col overflow-hidden bg-[#151815]">
      <WorklistTopNavigation fixturePreview={showStudyProcessingFixtures} />
      <main className="ohif-scrollbar mx-auto flex min-h-0 w-full max-w-[1900px] grow flex-col overflow-x-hidden overflow-y-auto px-4 pb-8 sm:px-5 lg:px-7">
          {showStudyProcessingFixtures && (
            <div className="flex items-baseline gap-4 pb-5 pt-6">
              <h1 className="text-2xl font-bold text-white">
                {t('ProcessingStudyWorklist', { defaultValue: 'Study Worklist' })}
              </h1>
              <span className="text-xs text-white/35">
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
          <div className="sticky -top-1 z-10 mx-auto mb-5 w-full rounded-xl border border-white border-opacity-10 bg-white bg-opacity-[5%]">
            <div className="flex w-full flex-wrap items-center gap-3 bg-transparent p-5">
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
              <div className="pacs-date-range relative w-full flex-1 sm:flex-none md:w-[300px]">
                <DateRangePicker
                  startDate={startDate}
                  startDateId="FilterStartDate"
                  endDate={endDate}
                  endDateId="FilterEndDate"
                  onDatesChange={handleDateRangeChange}
                  focusedInput={focusedInput}
                  onFocusChange={focusedInput => {
                    setFocusedInput(focusedInput);
                  }}
                  isOutsideRange={() => false}
                  renderMonthElement={renderMonthElement}
                  minimumNights={0}
                />
                {(startDate || endDate) && (
                  <button onClick={handleClearDates}>
                    <img
                      src={closeInactive}
                      alt="Close icon"
                      className="absolute right-[10px] top-1/2 w-4 -translate-y-1/2"
                    />
                  </button>
                )}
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
                onChange={handleModalitiesChange}
                styles={selectCustomStyles}
                className="w-full bg-transparent md:w-[180px]"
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
                className="h-[51px] w-full rounded-lg !px-5 md:w-[100px]"
                onClick={submitStudyListSearch}
              >
                {isStudyListDataLoading ? '...' : t('Search')}
              </Button>
              <UploadStudiesButton
                onUploaded={() => void studyUploads.refresh()}
                onAnalyse={studyInstanceUID => navigate(aiAnalysisPath(studyInstanceUID))}
              />
            </div>
          </div>
          <div className="mb-5 flex min-w-0 flex-col rounded-xl border border-white border-opacity-10 bg-white bg-opacity-[5%] p-5">
            {showStudyProcessing && <StudyProcessingConnectionBanner />}
            <div className="flex flex-wrap items-center gap-3">
            {studyUploads.available && (
              <label className="flex cursor-pointer items-center gap-2 text-[16px] text-white">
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
            <div className="ml-auto flex items-center gap-3">
              <span className="text-[16px] text-white">{t('DICOM Modality')}</span>
              <Select
                placeholder={t('Modality')}
                value={selectedDICOMModality}
                options={modalityOptions.map(option => ({ value: option, label: option }))}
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
                }}
                className="min-w-[180px] bg-transparent"
                classNamePrefix="select"
              />
            </div>
            </div>
            {canBulkReprocessStudies && (
              <div className="mt-4 flex min-h-10 items-center border-t border-white/10 pt-4">
                <StudyBulkReprocessAction
                  selectedStudyInstanceUIDs={selectedStudyInstanceUIDs}
                  onSelectionChange={applyLatestEligibleBulkSelection}
                  refreshVisibleStudySnapshot={retryVisibleStudyProcessingSnapshot}
                  runHistoryTransport={restRunHistoryTransport}
                />
              </div>
            )}
            <div className="ohif-scrollbar mx-auto w-full min-w-0 max-w-full overflow-x-auto">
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
              ) : (
                <table className="mb-4 w-full min-w-[1120px] table-fixed rounded-xl border-none bg-transparent">
                  <thead className="bg-transparent">
                    <tr className="bg-transparent">
                      {canBulkReprocessStudies && (
                        <th className="w-[4%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                          <input
                            type="checkbox"
                            ref={element => {
                              if (element) {
                                element.indeterminate =
                                  selectedStudyInstanceUIDs.length > 0 &&
                                  !allEligibleVisibleStudiesSelected;
                              }
                            }}
                            checked={allEligibleVisibleStudiesSelected}
                            disabled={eligibleVisibleStudyInstanceUIDs.length === 0}
                            onChange={event =>
                              setSelectedStudyInstanceUIDs(
                                event.target.checked
                                  ? selectVisibleBulkStudies(eligibleVisibleStudyInstanceUIDs)
                                  : []
                              )
                            }
                            aria-label={t('ProcessingBulkSelectAllVisible', {
                              defaultValue: 'Select all eligible studies on this page',
                            })}
                            className="accent-primary h-4 w-4"
                          />
                        </th>
                      )}
                      <th className="w-[10%] py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {t('PatientName')}
                      </th>
                      <th className="w-[8%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {t('MRN')}
                      </th>
                      <th className="w-[8%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {t('StudyDate')}
                      </th>
                      <th className="w-[18%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {t('Description')}
                      </th>
                      <th className="w-[8%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {t('Modality')}
                      </th>
                      <th className="w-[10%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {t('AccessionNumber')}
                      </th>
                      <th className="w-[6%] py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                        {t('Instances')}
                      </th>
                      {showStudyProcessing && (
                        <th className="w-[20%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                          {t('Processing')}
                        </th>
                      )}
                      {showStudyProcessing && (
                        <th className="w-[8%] px-4 py-3 text-left text-sm font-normal tracking-wider text-white text-opacity-70">
                          {t('ProcessingUpdated', { defaultValue: 'Updated' })}
                        </th>
                      )}
                    </tr>
                  </thead>
                  {listSource.length > 0 ? (
                    <tbody className="!rounded-lg bg-transparent">
                      {currentItems.map(row => {
                        const summary = getStudySummary(row.studyInstanceUID);
                        const requestEntry = getStudyReprocessRequestEntry(row.studyInstanceUID);
                        const hasActiveRun =
                          summary?.phase === 'QUEUED' || summary?.phase === 'PROCESSING';
                        const selected = selectedStudyInstanceUIDs.includes(row.studyInstanceUID);

                        return (
                        <React.Fragment key={row.studyInstanceUID}>
                          <tr
                            className="expandable-row my-5 cursor-pointer !rounded-lg bg-white bg-opacity-[10%] px-2 py-2 text-white"
                            data-tour-id={
                              row.studyInstanceUID === tutorialStudyUID
                                ? WORKLIST_STUDY_ROW_TOUR_ID
                                : undefined
                            }
                            onClick={event => {
                              if (!(event.target as HTMLElement).closest('button, a, input, select')) {
                                toggleRow(row.studyInstanceUID);
                              }
                            }}
                          >
                            {canBulkReprocessStudies && (
                              <td
                                className="w-16 px-4 py-2"
                                onClick={event => event.stopPropagation()}
                              >
                                <div className="flex flex-col items-start gap-1">
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    disabled={hasActiveRun || requestEntry.status === 'submitting'}
                                    onChange={() =>
                                      setSelectedStudyInstanceUIDs(previous =>
                                        toggleBulkStudySelection(previous, row.studyInstanceUID)
                                      )
                                    }
                                    aria-label={t('ProcessingBulkSelectStudy', {
                                      defaultValue: 'Select study for reprocessing',
                                    })}
                                    title={
                                      hasActiveRun
                                        ? t('ProcessingReprocessActiveRun', {
                                            defaultValue:
                                              'This study already has an active processing run.',
                                          })
                                        : undefined
                                    }
                                    className="accent-primary h-4 w-4"
                                  />
                                  {requestEntry.status === 'submitting' && (
                                    <span className="text-[10px] text-white/60" role="status">
                                      {t('ProcessingBulkQueueingShort', {
                                        defaultValue: 'Queueing',
                                      })}
                                    </span>
                                  )}
                                  {requestEntry.status === 'success' && (
                                    <span className="text-[10px] font-semibold text-[#5bea8f]" role="status">
                                      {t('ProcessingBulkQueuedShort', { defaultValue: 'Queued' })}
                                    </span>
                                  )}
                                  {requestEntry.status === 'error' && (
                                    <span className="text-[10px] font-semibold text-[#ff9b9b]" role="alert">
                                      {t('ProcessingBulkNotQueuedShort', {
                                        defaultValue: 'Not queued',
                                      })}
                                    </span>
                                  )}
                                </div>
                              </td>
                            )}
                            <td
                              className={`text-md break-words px-4 py-2 font-normal ${
                                expandedStudyRows[row.studyInstanceUID]
                                  ? 'border-primary rounded-tl-lg border-l-[3px]'
                                  : 'rounded-l-lg'
                              }`}
                            >
                              <StudyRowDisclosure
                                expanded={Boolean(expandedStudyRows[row.studyInstanceUID])}
                                controls={`study-details-${row.studyInstanceUID}`}
                                onToggle={() => toggleRow(row.studyInstanceUID)}
                              >
                                {row.patientName}
                              </StudyRowDisclosure>
                              {studyUploads.available &&
                                studyUploads.byStudyUID.has(row.studyInstanceUID) && (
                                  <span className="mt-1 block w-fit rounded-full border border-[#8fd14f]/40 bg-[#8fd14f]/10 px-2 py-0.5 text-xs text-[#c9f29b]">
                                    {uploadChipLabel(
                                      t,
                                      studyUploads.byStudyUID.get(row.studyInstanceUID)
                                    )}
                                  </span>
                                )}
                            </td>
                            <td className="text-md break-words px-4 py-2 font-normal">
                              {row.patientId.substring(0, 10)}
                            </td>
                            <td className="text-md break-words px-4 py-2 font-normal">
                              {formatDate(row.studyDate)}
                            </td>
                            <td className="text-md break-words px-4 py-2 font-normal">
                              {row.studyDescription}
                            </td>
                            <td className="text-md break-words px-4 py-2 font-normal">
                              {row.modalitiesInStudy}
                            </td>
                            <td className="break-words px-4 py-2">{row.accessionNumber}</td>
                            <td
                              className={`px-4 py-2 text-sm font-normal ${
                                showStudyProcessing
                                  ? ''
                                  : expandedStudyRows[row.studyInstanceUID]
                                    ? '!rounded-tr-lg'
                                    : '!rounded-r-lg'
                              }`}
                            >
                              {row.numberOfStudyRelatedSeries}
                            </td>
                            {showStudyProcessing && (
                              <td className="px-4 py-2">
                                <StudyProcessingStatus
                                  studyInstanceUID={row.studyInstanceUID}
                                  onRetry={retryVisibleStudyProcessingSnapshot}
                                />
                              </td>
                            )}
                            {showStudyProcessing && (
                              <td
                                className={`px-4 py-2 ${
                                  expandedStudyRows[row.studyInstanceUID]
                                    ? '!rounded-tr-lg'
                                    : '!rounded-r-lg'
                                }`}
                              >
                                <div className="flex items-center gap-4">
                                  <StudyProcessingUpdated studyInstanceUID={row.studyInstanceUID} />
                                  <span
                                    className="ml-auto text-lg text-white/35"
                                    aria-hidden="true"
                                  >
                                    {expandedStudyRows[row.studyInstanceUID] ? '⌃' : '⌄'}
                                  </span>
                                </div>
                              </td>
                            )}
                          </tr>
                          {expandedStudyRows[row.studyInstanceUID] && (
                            <tr
                              id={`study-details-${row.studyInstanceUID}`}
                              className="expandable-content mb-5 bg-white bg-opacity-[10%] pb-5"
                            >
                              <td
                                colSpan={
                                  (showStudyProcessing ? 9 : 7) + (canBulkReprocessStudies ? 1 : 0)
                                }
                                className="border-primary min-w-0 overflow-hidden rounded-bl-lg rounded-br-lg border-l-[3px] px-4 py-4"
                              >
                                <div className="mb-4 flex items-center gap-3 border-b border-white/5 pb-4">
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
                              </td>
                            </tr>
                          )}
                          {/* adding an empty row for spacing */}
                          <tr className="h-3"></tr>
                        </React.Fragment>
                        );
                      })}
                    </tbody>
                  ) : (
                    <tbody>
                      <tr>
                        <td
                          colSpan={12}
                          className="p-5 text-center"
                        >
                          <div className="flex h-full w-full items-center justify-center">
                            <span className="mt-5 text-lg font-normal text-white text-opacity-70">
                              {myUploadsActive
                                ? t('NoUploads', { defaultValue: 'You have no uploaded studies.' })
                                : t('searchStudyListInfo')}
                            </span>
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  )}
                </table>
              )}
            </div>
            {totalPages > 1 && <TablePagination />}
          </div>
      </main>
        <ModelExecutionResultDrawer
          state={modelExecutionResultViewer.state}
          onClose={modelExecutionResultViewer.close}
          onRetry={modelExecutionResultViewer.retry}
        />
        <Modal
          isOpen={isOpenOrthancServiceModal}
          size="w-[400px]"
          isCloseable={false}
        >
          {(JobState.PENDING === jobInfo.state || JobState.RUNNING === jobInfo.state) && (
            <div
              role="status"
              className="mb-3"
            >
              <img
                src={circularLoading}
                alt="Circular loading"
                className="mx-auto w-8 animate-spin"
              />
            </div>
          )}
          <h1 className="mb-4 text-center text-xl text-white">{t('OrthancServiceProgress')}</h1>
          <div className="h-2.5 w-full rounded-full bg-gray-500">
            <div
              className={`bg-primary h-2.5 rounded-full`}
              style={{ width: `${syncingStudyProgress}%` }}
            ></div>
          </div>
          <h2 className="mt-4 text-base text-white">{t('OrthancServiceInfo')}</h2>
          <h3 className="mt-4 text-white">
            <span className="text-white text-opacity-70">{t('Status')}:</span> {jobInfo.state}
          </h3>
          {(jobInfo.state === JobState.PAUSED ||
            jobInfo.state === JobState.RETRY ||
            jobInfo.state === JobState.FAILURE) && (
            <div className="mt-2">
              <h1 className="text-white">{t('OrthancServiceProgressMessage')}</h1>
              <div className="mt-6 flex justify-end">
                <Button
                  className="block h-5 w-11"
                  onClick={() => {
                    setIsOpenOrthancServiceModal(false);
                    setJobInfo({ id: '', priority: 0, progress: 0, state: JobState.RUNNING });
                    setSyncingStudyProgress(0);
                  }}
                >
                  {t('Okay')}
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
  );
}

export default WorkList;
