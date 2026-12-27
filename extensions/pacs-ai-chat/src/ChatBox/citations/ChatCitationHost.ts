import { createContext, useContext, useEffect, useRef } from 'react';
import type { ChatModelResultCitation } from '../types';

// What the application that hosts the chat can do with a cited model result.
// The chat does not know the viewer: the viewer provides this through
// ChatCitationHostContext around wherever the chat is mounted.
export interface ChatCitationResultActions {
  // Opens that exact stored result; null when the host does not hold it.
  open: (() => void) | null;
  // Loads the stored raw result data; absent when the host has no access to it.
  loadRawResult?: (() => Promise<unknown>) | null;
  // True while the host is still loading the results it could open.
  loading?: boolean;
}

export interface ChatCitationHost {
  resolveModelResult: (citation: ChatModelResultCitation) => ChatCitationResultActions;
  // A model result citation is being shown: the host can bring the results it
  // holds up to date.
  onModelResultShown?: (citation: ChatModelResultCitation) => void;
}

export const ChatCitationHostContext = createContext<ChatCitationHost | null>(null);

/** The exam the chat is about, for a citation of an older backend that does not say its own. */
export const ChatStudyContext = createContext<string | null>(null);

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
  const chatStudy = useContext(ChatStudyContext);
  const shown = useRef({ host, citation });
  shown.current = { host, citation };
  const isTold = useRef(false);
  useEffect(() => {
    if (isShown && !isTold.current) {
      isTold.current = true;
      shown.current.host?.onModelResultShown?.(shown.current.citation);
    }
  }, [isShown]);
  const cited =
    citation.studyInstanceUID || !chatStudy
      ? citation
      : { ...citation, studyInstanceUID: chatStudy };
  return host?.resolveModelResult(cited) || UNAVAILABLE;
}
