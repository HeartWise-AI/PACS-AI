import { useEffect, useRef, useState } from 'react';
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

// The user and hospital the server refused: not asked again before the page is reloaded.
let refusedFor: string | null = null;

const currentTenant = () => localStorage.getItem('tenantId') ?? '';

export interface UseStudyHeadlinesOptions {
  enabled: boolean;
  authenticatedIdentity: string | null;
  /** The studies of the page in view, the same array until they change. */
  studyInstanceUIDs: string[];
  /** False while the statuses of the page are asked for; after that a change is news. */
  statusesLoaded: boolean;
  getStudySummary: (studyInstanceUID: string) => StudyProcessingSummary | null | undefined;
  load?: LoadStudyHeadlines;
}

export interface StudyHeadlinesView {
  /** False when the server does not give them: the list is then shown without. */
  available: boolean;
  /** Undefined for a study that is still being asked for; null for one without a result. */
  studies: Partial<StudyHeadlines>;
}

const NO_STUDIES: Partial<StudyHeadlines> = {};

/**
 * The main results of the page in view: one request for all its studies once they are shown,
 * and one for those whose processing has finished since. A failure is silent and is not tried
 * again; the next page asks anew, except after a refusal.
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
  const [answer, setAnswer] = useState<{
    of: string[] | null;
    owner: string;
    studies: Partial<StudyHeadlines>;
  }>({ of: null, owner, studies: NO_STUDIES });
  const askRef = useRef<((uids: string[]) => void) | null>(null);

  useEffect(() => {
    if (!active || studyInstanceUIDs.length === 0) {
      return undefined;
    }
    const controller = new AbortController();
    const drop = () => controller.abort();
    // The answer of the last request about a study wins, whenever it arrives.
    const lastRequest: Record<string, number> = {};
    let requests = 0;
    const ask = (uids: string[]) => {
      const request = ++requests;
      uids.forEach(uid => {
        lastRequest[uid] = request;
      });
      load(uids, controller.signal).then(
        studies => {
          if (controller.signal.aborted || tenant !== currentTenant()) {
            return;
          }
          const news = Object.fromEntries(
            Object.entries(studies).filter(([uid]) => lastRequest[uid] === request)
          );
          setFailedFor(null);
          setAnswer(shown => ({
            of: studyInstanceUIDs,
            owner,
            studies:
              shown.of === studyInstanceUIDs && shown.owner === owner
                ? { ...shown.studies, ...news }
                : news,
          }));
        },
        (error: unknown) => {
          if (controller.signal.aborted) {
            return;
          }
          const refused = isHeadlinesRefusal(error);
          if (refused) {
            refusedFor = owner;
          }
          // What is shown stays when only the update of a few studies failed.
          if (refused || request === 1) {
            askRef.current = null;
            setFailedFor(owner);
          }
        }
      );
    };
    askRef.current = ask;
    ask(studyInstanceUIDs);
    const stopListening = onAuthenticatedSessionCleared(drop);
    return () => {
      stopListening();
      drop();
      askRef.current = null;
    };
  }, [active, load, owner, studyInstanceUIDs, tenant]);

  const statuses = active
    ? studyInstanceUIDs.map(uid => {
        const summary = getStudySummary(uid);
        return summary ? `${summary.runId}:${summary.lifecycle}` : '';
      })
    : [];
  const statusesKey = statuses.join('\u0000');
  const known = useRef<{ of: string[]; statuses: string[] } | null>(null);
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
    const before = known.current?.of === studyInstanceUIDs ? known.current.statuses : statuses;
    known.current = { of: studyInstanceUIDs, statuses };
    const batch = finished.current;
    studyInstanceUIDs.forEach((uid, index) => {
      if (statuses[index] !== before[index] && statuses[index].endsWith(':TERMINAL')) {
        batch.uids.add(uid);
      }
    });
    if (batch.uids.size > 0 && batch.timer === undefined) {
      batch.timer = setTimeout(() => {
        const uids = [...batch.uids];
        batch.uids.clear();
        batch.timer = undefined;
        askRef.current?.(uids);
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

  return {
    available: active && failedFor !== owner,
    studies:
      answer.of === studyInstanceUIDs && answer.owner === owner ? answer.studies : NO_STUDIES,
  };
}
