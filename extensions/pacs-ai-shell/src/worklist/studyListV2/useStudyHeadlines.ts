import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isHeadlinesRefusal,
  loadStudyHeadlines,
  type LoadStudyHeadlines,
  type StudyHeadlines,
} from '@pacs-ai/extension-core/src/studyList/headlines';
import { onAuthenticatedSessionCleared } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';

/** Studies that finish within this time are asked for together. */
export const FINISHED_STUDIES_DELAY = 1500;
/** After this time the studies that the server had no time to read are asked for again. */
export const NOT_READ_DELAY = 3000;
/** So many times for a page; after that the user asks. */
export const NOT_READ_RETRIES = 2;
// A status this new may be of after the results were read.
const JUST_CHANGED = 60_000;

// The user and hospital the server refused: not asked again before the page is reloaded.
let refusedFor: string | null = null;

const currentTenant = () => localStorage.getItem('tenantId') ?? '';

export interface UseStudyHeadlinesOptions {
  enabled: boolean;
  authenticatedIdentity: string | null;
  /** The studies of the page in view, the same array until the list is loaded again. */
  studyInstanceUIDs: string[];
  /** False while the statuses of the page are asked for; after that a change is news. */
  statusesLoaded: boolean;
  getStudySummary: (studyInstanceUID: string) => StudyProcessingSummary | null | undefined;
  load?: LoadStudyHeadlines;
}

export interface StudyHeadlinesView {
  /** False when the server does not give them: the list is then shown without. */
  available: boolean;
  /** Undefined for a study that is not known yet; null for one without a result. */
  studies: Partial<StudyHeadlines>;
  /** The unknown ones that are not asked for any more, but by `retry`. */
  notLoaded: readonly string[];
  retry: (studyInstanceUID: string) => void;
}

type Statuses = Record<string, string | undefined>;

interface Known {
  owner: string;
  studies: Partial<StudyHeadlines>;
  notLoaded: readonly string[];
}

/** The page in view, from one loading of the list to the next. */
interface Page {
  ask: ((uids: string[]) => void) | null;
  /** The statuses last seen; null until those of this page are loaded. */
  seen: Statuses | null;
  /** For the studies asked for before that: filled in when they are. */
  first: Statuses;
  /** The studies the server has answered for. */
  answered: Set<string>;
  /** The statuses are there: what to do with the studies that were not read before. */
  decide: () => void;
}

const newPage = (): Page => ({
  ask: null,
  seen: null,
  first: {},
  answered: new Set(),
  decide: () => undefined,
});

/**
 * The main results of the page in view: one request for its studies once they are shown, and
 * one for those whose processing has finished since. When the list is loaded again, only the
 * studies with another status are asked for. One that was not read, and may have a result by its
 * status, is asked for again a few times, then left to the user; any other has no result. A
 * result that is shown stays meanwhile; if its study has another status since, it goes with the
 * last try, for it may not be the result any more. A
 * failure is silent; without any result it leaves them out until the next page.
 */
export function useStudyHeadlines({
  enabled,
  authenticatedIdentity,
  studyInstanceUIDs,
  statusesLoaded,
  getStudySummary,
  load = loadStudyHeadlines,
}: UseStudyHeadlinesOptions): StudyHeadlinesView {
  const tenant = currentTenant();
  const owner = JSON.stringify([authenticatedIdentity, tenant]);
  const active = enabled && Boolean(authenticatedIdentity) && refusedFor !== owner;
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [shown, setShown] = useState<Known>({ owner, studies: {}, notLoaded: [] });
  const known = useRef<Known>(shown);
  /** The status of a study when the server was asked for the result that is shown. */
  const statusOf = useRef<Statuses>({});
  /** Studies whose result was taken away: "no result" is not said of them without an answer. */
  const hadResult = useRef<Set<string>>(new Set());
  const page = useRef<Page>(newPage());
  const summaryOf = useRef(getStudySummary);
  summaryOf.current = getStudySummary;

  useEffect(() => {
    if (!active || studyInstanceUIDs.length === 0) {
      return undefined;
    }
    const controller = new AbortController();
    const show = (changes: Partial<Known>) => {
      known.current = { ...known.current, ...changes };
      setShown(known.current);
    };
    const drop = () => controller.abort();
    // The answer of the last request about a study wins, whenever it arrives.
    const lastRequest: Record<string, number> = {};
    let requests = 0;
    let retries = NOT_READ_RETRIES;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waiting = new Set<string>();
    const undecided = new Set<string>();
    let undecidedTimer: ReturnType<typeof setTimeout> | undefined;
    const current = newPage();
    page.current = current;

    const notRead = (all: string[]) => {
      const studies = { ...known.current.studies };
      if (!current.seen) {
        // Without its status a study is not known to have a result, nor to have none.
        all.forEach(uid => {
          undecided.add(uid);
          if (!studies[uid]) {
            delete studies[uid];
          }
        });
        if (all.length > 0) {
          // Nor is a result that is shown known to be the last one: it was asked for again.
          undecidedTimer ??= setTimeout(() => {
            undecidedTimer = undefined;
            leave([...undecided]);
          }, NOT_READ_DELAY);
          show({ studies });
        }
        return;
      }
      const isOld = (uid: string) =>
        Boolean(studies[uid]) &&
        (statusOf.current[uid] === undefined || statusOf.current[uid] !== current.seen[uid]);
      // The status is that of the newest run: an earlier one may have a result.
      const mayHaveResult = (uid: string) => {
        const summary = summaryOf.current(uid);
        return (summary?.completedModels ?? 0) > 0 || (summary?.runNumber ?? 0) > 1;
      };
      const uids = all.filter(
        uid => isOld(uid) || hadResult.current.has(uid) || mayHaveResult(uid)
      );
      all
        .filter(uid => !studies[uid])
        .forEach(uid => {
          studies[uid] = null;
        });
      uids.filter(uid => !studies[uid]).forEach(uid => delete studies[uid]);
      if (uids.length > 0 && (timer !== undefined || retries > 0)) {
        uids.forEach(uid => waiting.add(uid));
        timer ??= setTimeout(() => {
          timer = undefined;
          retries -= 1;
          if (waiting.size > 0) {
            ask([...waiting]);
          }
        }, NOT_READ_DELAY);
        show({ studies });
      } else {
        show({ studies });
        leave(uids.filter(uid => !studies[uid] || isOld(uid)));
      }
    };

    /** Not loaded: for the user to ask, and for the next loading of the list. */
    const leave = (uids: string[]) => {
      const studies = { ...known.current.studies };
      uids.forEach(uid => {
        if (studies[uid]) {
          hadResult.current.add(uid);
        }
        delete studies[uid];
        delete statusOf.current[uid];
      });
      show({ studies, notLoaded: [...new Set([...known.current.notLoaded, ...uids])] });
    };

    const ask = (uids: string[]) => {
      const request = ++requests;
      const statuses = current.seen ?? current.first;
      uids.forEach(uid => {
        lastRequest[uid] = request;
        waiting.delete(uid);
        undecided.delete(uid);
        if (!current.seen) {
          current.first[uid] = undefined;
        }
      });
      // "No result" was said of the study as it was before: not while the server is asked.
      const studies = { ...known.current.studies };
      uids.filter(uid => !studies[uid]).forEach(uid => delete studies[uid]);
      show({
        studies,
        notLoaded: known.current.notLoaded.filter(uid => !uids.includes(uid)),
      });
      const isLast = (uid: string) => lastRequest[uid] === request;
      load(uids, controller.signal).then(
        answer => {
          if (controller.signal.aborted || tenant !== currentTenant()) {
            return;
          }
          const news = Object.entries(answer.studies).filter(([uid]) => isLast(uid));
          news.forEach(([uid]) => {
            statusOf.current[uid] = statuses[uid];
            current.answered.add(uid);
            hadResult.current.delete(uid);
          });
          setFailedFor(null);
          show({ studies: { ...known.current.studies, ...Object.fromEntries(news) } });
          notRead(answer.notRead.filter(isLast));
        },
        (error: unknown) => {
          if (controller.signal.aborted) {
            return;
          }
          const refused = isHeadlinesRefusal(error);
          if (refused) {
            refusedFor = owner;
          }
          if (refused || (request === 1 && kept.length === 0)) {
            clearTimeout(timer);
            current.ask = null;
            setFailedFor(owner);
          } else {
            notRead(uids.filter(isLast));
          }
        }
      );
    };
    current.ask = ask;
    current.decide = () => {
      clearTimeout(undecidedTimer);
      const uids = [...undecided];
      undecided.clear();
      if (uids.length > 0) {
        show({ notLoaded: known.current.notLoaded.filter(uid => !uids.includes(uid)) });
        notRead(uids);
      }
    };

    // What is known of the same studies, from before the list was loaded again.
    const before = known.current.owner === owner ? known.current.studies : {};
    if (known.current.owner !== owner) {
      hadResult.current.clear();
    }
    const kept = studyInstanceUIDs.filter(uid => uid in before);
    const statuses = statusOf.current;
    statusOf.current = Object.fromEntries(kept.map(uid => [uid, statuses[uid]]));
    show({
      owner,
      studies: Object.fromEntries(kept.map(uid => [uid, before[uid]])),
      notLoaded: [],
    });
    const isUnsure = (uid: string) => statusOf.current[uid] === undefined;
    const uids = studyInstanceUIDs.filter(isUnsure);
    if (uids.length > 0) {
      ask(uids);
    }

    const stopListening = onAuthenticatedSessionCleared(drop);
    return () => {
      stopListening();
      drop();
      clearTimeout(timer);
      clearTimeout(undecidedTimer);
      current.ask = null;
      current.decide = () => undefined;
    };
  }, [active, load, owner, studyInstanceUIDs, tenant]);

  const statuses = active
    ? studyInstanceUIDs.map(uid => {
        const summary = getStudySummary(uid);
        // The version is that of the run. `updatedAt` also moves when only its exam is looked at.
        return summary
          ? `${summary.runId}:${summary.runId && (summary.version ?? summary.updatedAt)}:${summary.lifecycle}`
          : '';
      })
    : [];
  const statusesKey = statuses.join('\u0000');
  const loadingSeenOf = useRef<string[] | null>(null);
  const finished = useRef<{ uids: Set<string>; timer?: ReturnType<typeof setTimeout> }>({
    uids: new Set(),
  });

  useEffect(() => {
    if (!statusesLoaded) {
      loadingSeenOf.current = studyInstanceUIDs;
      return;
    }
    // Loaded, but for the page before: the statuses of this one are asked for right now.
    if (!active || loadingSeenOf.current !== studyInstanceUIDs) {
      return;
    }
    const current = page.current;
    const now: Statuses = Object.fromEntries(
      studyInstanceUIDs.map((uid, index) => [uid, statuses[index]])
    );
    const before = current.seen;
    current.seen = now;
    if (!before) {
      const isJustChanged = (uid: string) => {
        const summary = getStudySummary(uid);
        const changed = summary?.completedAt ?? summary?.updatedAt ?? '';
        return Boolean(summary?.runId) && Date.now() - Date.parse(changed) < JUST_CHANGED;
      };
      Object.keys(current.first).forEach(uid => {
        const status = isJustChanged(uid) ? undefined : now[uid];
        current.first[uid] = status;
        if (current.answered.has(uid)) {
          statusOf.current[uid] = status;
        }
      });
      const changed = studyInstanceUIDs.filter(
        uid => !(uid in current.first) && statusOf.current[uid] !== now[uid]
      );
      if (changed.length > 0) {
        current.ask?.(changed);
      }
      current.decide();
      return;
    }
    const batch = finished.current;
    studyInstanceUIDs.forEach(uid => {
      if (now[uid] !== before[uid] && now[uid]?.endsWith(':TERMINAL')) {
        batch.uids.add(uid);
      }
    });
    if (batch.uids.size > 0 && batch.timer === undefined) {
      batch.timer = setTimeout(() => {
        const uids = [...batch.uids];
        batch.uids.clear();
        batch.timer = undefined;
        page.current.ask?.(uids);
      }, FINISHED_STUDIES_DELAY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, statusesKey, statusesLoaded, studyInstanceUIDs]);

  // Another page, or none: its request asks for everything.
  useEffect(() => {
    const batch = finished.current;
    return () => {
      clearTimeout(batch.timer);
      batch.timer = undefined;
      batch.uids.clear();
    };
  }, [studyInstanceUIDs]);

  const retry = useCallback((uid: string) => page.current.ask?.([uid]), []);
  const isOwn = active && shown.owner === owner;
  return {
    available: active && failedFor !== owner,
    studies: isOwn ? shown.studies : {},
    notLoaded: isOwn ? shown.notLoaded : [],
    retry,
  };
}
