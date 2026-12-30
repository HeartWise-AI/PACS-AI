import { createContext, useContext, useEffect, useRef } from 'react';
import {
  isProvisional,
  PROVISIONAL_NAMESPACE,
  provisionalText,
  provisionalWord,
  type ExamCoverage,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { useTranslation } from 'react-i18next';
import type { ChatModelResultCitation } from '../types';

// What the application that hosts the chat can do with a cited model result.
// The chat does not know the viewer: the viewer provides this through
// ChatCitationHostContext around wherever the chat is mounted.
export interface ChatRawResult {
  // The stored result, as it is shown.
  result: unknown;
  // What api-pacs says beside it: an older stored result does not say it itself.
  examCoverage?: ExamCoverage;
}

export interface ChatCitationResultActions {
  // Opens that exact stored result; null when the host does not hold it.
  open: (() => void) | null;
  // Loads the stored raw result data; absent when the host has no access to it.
  loadRawResult?: (() => Promise<ChatRawResult>) | null;
  // True while the host is still loading the results it could open.
  loading?: boolean;
  // What the host knows the result was read on.
  examCoverage?: ExamCoverage;
}

export interface ChatCitationHost {
  resolveModelResult: (citation: ChatModelResultCitation) => ChatCitationResultActions;
  // A model result citation is being shown: the host can bring the results it
  // holds up to date.
  onModelResultShown?: (citation: ChatModelResultCitation) => void;
}

export const ChatCitationHostContext = createContext<ChatCitationHost | null>(null);

const UNAVAILABLE: ChatCitationResultActions = { open: null, loadRawResult: null };

/**
 * The host's actions for a cited model result; none outside a host. The host is
 * told once that the result is shown, when `isShown`: it may then load its results
 * again, which a list of sources or a pointer passing over a mark must not cause.
 */
export function useChatCitationResultActions(
  citation: ChatModelResultCitation,
  isShown = true
): ChatCitationResultActions {
  const host = useContext(ChatCitationHostContext);
  const shown = useRef({ host, citation });
  shown.current = { host, citation };
  const isTold = useRef(false);
  useEffect(() => {
    if (isShown && !isTold.current) {
      isTold.current = true;
      shown.current.host?.onModelResultShown?.(shown.current.citation);
    }
  }, [isShown]);
  return host?.resolveModelResult(citation) || UNAVAILABLE;
}

/**
 * The mark of a cited result that was read on part of an exam, as the viewer words it; null for
 * a final one. Provisional when the citation or the host says so: an answer kept from before
 * may cite a run that the viewer does not list any more.
 */
export function useProvisionalCitation(
  citation: ChatModelResultCitation
): { word: string; text: string } | null {
  const { t } = useTranslation(PROVISIONAL_NAMESPACE);
  const { examCoverage } = useChatCitationResultActions(citation, false);
  const said = [citation, { examCoverage }].find(isProvisional);
  return said ? { word: provisionalWord(t), text: provisionalText(t, said) as string } : null;
}
