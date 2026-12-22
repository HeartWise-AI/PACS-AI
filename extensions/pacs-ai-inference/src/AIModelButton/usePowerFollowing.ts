import { useEffect, useRef } from 'react';
import { pacsAiModelsService } from '@pacs-ai/extension-core/src/services/PacsAiModelsService';
import { usePageVisible } from '../runningJobs/useStudyProcessingRunPoll';

// How often the power of a model that changes is asked again, and for how long at most.
export const WAKE_POLL_MS = 5_000;
export const WAKE_TIMEOUT_MS = 6 * 60_000;
// The longest wait between two reads while they fail.
const MAX_RETRY_MS = 60_000;

/**
 * Reads the listed models again while `changing` (the models whose power
 * changes, and to what) is not empty: not while the tab is hidden, less and
 * less often while reads fail, and no longer than a wake may take.
 */
export function usePowerFollowing(changing: string): void {
  const visible = usePageVisible();
  const since = useRef(0);
  const wasHidden = useRef(false);

  useEffect(() => {
    since.current = Date.now();
    wasHidden.current = false;
  }, [changing]);

  useEffect(() => {
    if (!changing) {
      return undefined;
    }
    if (!visible) {
      wasHidden.current = true;
      return undefined;
    }
    let timer: number | undefined;
    let stopped = false;
    const read = async () => {
      await pacsAiModelsService.refreshListedModels();
      if (!stopped) {
        readLater();
      }
    };
    const readLater = () => {
      const wait = Math.min(
        WAKE_POLL_MS * 2 ** pacsAiModelsService.getListFailures(),
        MAX_RETRY_MS
      );
      if (Date.now() + wait <= since.current + WAKE_TIMEOUT_MS) {
        timer = window.setTimeout(read, wait);
      }
    };
    if (wasHidden.current) {
      wasHidden.current = false;
      void read();
    } else {
      readLater();
    }
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [changing, visible]);
}
