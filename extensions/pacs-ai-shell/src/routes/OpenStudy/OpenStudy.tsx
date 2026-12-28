import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  createOpenStudyRepository,
  prepareStudyForViewer,
  type OpenStudyFailure,
  type OpenStudyRepository,
} from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import {
  pacsRetrieveFailureOf,
  pacsRetrieveFailureText,
  type PacsRetrieveFailure,
  type PacsRetrieveTranslate,
} from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure';
import uploadsRepository from '@pacs-ai/extension-core/src/api/uploadsRepository';
import { rememberPendingRetrieve } from '@pacs-ai/extension-inference/src/studyRefresh/progressiveRetrieve';
import {
  isStudySelectionTooLong,
  markViewerStudyRetrieved,
  routerBasename,
  studyInstanceUIDsFromSearch,
  studySearchKeepingOptions,
} from '@pacs-ai/extension-core/src/utils/viewerUrl';

type LinkFailure = 'missing' | 'tooMany';

type Phase =
  | { status: 'working'; percent: number | null }
  | { status: 'failed'; reason: OpenStudyFailure | LinkFailure; failure?: PacsRetrieveFailure };

export interface OpenStudyProps {
  // Tests inject the api-pacs calls.
  repository?: OpenStudyRepository;
  loadUploadedStudyUIDs?: () => Promise<ReadonlySet<string>>;
  // Opens the viewer path (router-relative). Default: a full page load.
  openViewer?: (path: string) => void;
}

/**
 * The viewer is opened with a full page load. OHIF keeps the study metadata
 * it fetched for the page's lifetime (retrieveStudyMetadata's promise cache,
 * DicomMetadataStore); a study it looked up before the retrieve (a /viewer
 * link that hit "not available") would otherwise stay empty, and the viewer
 * does not reload a study in place. sessionStorage (the pending retrieve
 * hand-over) survives the load.
 */
export function openViewerWithPageLoad(path: string, win: Window = window): void {
  win.location.replace(`${routerBasename(win)}${path}`);
}

// The other two reasons get the shared message of a failed PACS retrieval.
const FAILURE_KEYS: Record<
  Exclude<OpenStudyFailure, 'retrieveFailed' | 'timedOut'> | LinkFailure,
  string
> = {
  missing: 'OpenStudyMissing',
  tooMany: 'OpenStudyTooMany',
  noSource: 'OpenStudyNoSource',
  unavailable: 'OpenStudyUnavailable',
};

/**
 * `/open-study?StudyInstanceUIDs=…`: gets the study into the local store the
 * way the work list does (retrieve from the PACS, open once the first series
 * is stored), then replaces itself with the viewer. Links to a study from
 * anywhere in PACS-AI come here (see utils/viewerUrl studyOpenPath).
 */
export default function OpenStudy({
  repository,
  loadUploadedStudyUIDs = uploadsRepository.GetUploadedStudyUIDs,
  openViewer = openViewerWithPageLoad,
}: OpenStudyProps = {}) {
  const { t } = useTranslation('StudyList');
  const location = useLocation();
  const [phase, setPhase] = useState<Phase>({ status: 'working', percent: null });
  const [attempt, setAttempt] = useState(0);
  const repositoryRef = useRef<OpenStudyRepository | null>(repository ?? null);
  if (!repositoryRef.current) {
    repositoryRef.current = createOpenStudyRepository();
  }

  const params = new URLSearchParams(location.search);
  const studyInstanceUIDs = studyInstanceUIDsFromSearch(params);
  const studiesKey = studyInstanceUIDs?.join(',') ?? '';
  const linkFailure: LinkFailure =
    !studyInstanceUIDs && isStudySelectionTooLong(params) ? 'tooMany' : 'missing';
  // Viewer options of the link (modalitiesInStudy, studyDate, initial series
  // or instance, hanging protocol) go on to the viewer; patient keys never do.
  const viewerSearch = studyInstanceUIDs
    ? studySearchKeepingOptions(studyInstanceUIDs, location.search)
    : '';

  useEffect(() => {
    const uids = studiesKey ? studiesKey.split(',') : [];
    if (!uids.length) {
      setPhase({ status: 'failed', reason: linkFailure });
      return undefined;
    }
    let cancelled = false;
    setPhase({ status: 'working', percent: null });

    // Each study of the selection (usually one), in turn.
    const run = async () => {
      const handovers: Array<[string, string[]]> = [];
      for (let index = 0; index < uids.length; index++) {
        const outcome = await prepareStudyForViewer({
          studyInstanceUID: uids[index],
          repository: repositoryRef.current as OpenStudyRepository,
          onProgress: percent =>
            !cancelled &&
            setPhase({
              status: 'working',
              percent: percent === null ? null : Math.floor((index * 100 + percent) / uids.length),
            }),
          isCancelled: () => cancelled,
          // The viewer follows the series still arriving for the first study
          // only (study browser); the others are opened once complete.
          openOnFirstSeries: index === 0,
          guessSourceUnlessUploaded: loadUploadedStudyUIDs,
        });
        if (cancelled || outcome.status === 'cancelled') {
          return;
        }
        if (outcome.status === 'failed') {
          setPhase({
            status: 'failed',
            reason: outcome.reason,
            ...(outcome.failure ? { failure: outcome.failure } : {}),
          });
          return;
        }
        handovers.push([uids[index], outcome.remainingJobIds]);
      }
      // The viewer reloads the series still arriving (progressiveRetrieve).
      handovers.forEach(([uid, jobIds]) => rememberPendingRetrieve(uid, jobIds));
      markViewerStudyRetrieved(uids);
      openViewer(`/viewer?${viewerSearch}`);
    };
    run().catch(() => !cancelled && setPhase({ status: 'failed', reason: 'retrieveFailed' }));
    return () => {
      cancelled = true;
    };
  }, [studiesKey, linkFailure, viewerSearch, attempt, openViewer, loadUploadedStudyUIDs]);

  const retrieveFailure =
    phase.status === 'failed' && (phase.reason === 'retrieveFailed' || phase.reason === 'timedOut')
      ? pacsRetrieveFailureText(
          pacsRetrieveFailureOf(phase.failure, phase.reason === 'timedOut'),
          t as PacsRetrieveTranslate
        )
      : null;

  return (
    <div
      className="absolute flex h-full w-full items-center justify-center bg-black text-white"
      data-cy="open-study"
    >
      {phase.status === 'working' ? (
        <div
          className="flex w-80 flex-col items-center gap-4"
          role="status"
          aria-live="polite"
        >
          <p className="text-base">{t('OpenStudyRetrieving')}</p>
          <div
            className="h-2 w-full overflow-hidden rounded bg-white/10"
            role="progressbar"
            aria-label={t('OpenStudyRetrieving')}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(phase.percent !== null ? { 'aria-valuenow': phase.percent } : {})}
          >
            <div
              className={`h-full rounded bg-[#C8F469] ${phase.percent === null ? 'w-1/4 animate-pulse' : ''}`}
              style={
                phase.percent !== null ? { width: `${Math.max(4, phase.percent)}%` } : undefined
              }
            />
          </div>
          {phase.percent !== null && (
            <p
              className="text-sm text-white/60"
              data-cy="open-study-percent"
            >
              {phase.percent} %
            </p>
          )}
        </div>
      ) : (
        <div
          className="flex max-w-xl flex-col items-center gap-4 text-center"
          role="alert"
        >
          <h4>
            {retrieveFailure
              ? retrieveFailure.message
              : t(FAILURE_KEYS[phase.reason as keyof typeof FAILURE_KEYS])}
          </h4>
          {retrieveFailure?.detail && (
            <p
              className="text-xs text-white/60"
              data-cy="open-study-failure-detail"
            >
              {retrieveFailure.detail}
            </p>
          )}
          <div className="flex gap-4">
            {phase.reason !== 'missing' && phase.reason !== 'tooMany' && (
              <button
                type="button"
                className="rounded bg-[#C8F469] px-4 py-2 text-black"
                onClick={() => setAttempt(value => value + 1)}
              >
                {t('OpenStudyTryAgain')}
              </button>
            )}
            <Link
              className="text-primary px-4 py-2 underline"
              to="/"
            >
              {t('OpenStudyBackToList')}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
