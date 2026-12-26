import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import useGridOnScreen from '@pacs-ai/extension-core/src/hooks/useGridOnScreen';
import type { ViewportGrid } from '@pacs-ai/extension-core/src/hooks/useGridOnScreen';
import ChatBox from '../ChatBox';
import { getOpenStudyContext } from '../ChatBox/utils/getOpenStudyContext';
import { AI_CHAT_PARAM, consumeViewerFlag } from '@pacs-ai/extension-core/src/utils/aiAnalysisUrl';

// Import the Message interface from ChatBox
interface Message {
  id: string;
  text: string;
  sender: 'user' | 'assistant';
  timestamp: Date;
}

interface ChatButtonProps {
  servicesManager: any;
}

function openStudyUID(servicesManager: any, grid: ViewportGrid): string {
  try {
    return getOpenStudyContext(servicesManager, grid)?.studyInstanceUID || '';
  } catch {
    return '';
  }
}

const ChatButton: React.FC<ChatButtonProps> = ({ servicesManager }) => {
  const { t } = useTranslation('ChatBox');
  // The grid on screen. Its service, and the events of the service, are a moment later.
  const grid = useGridOnScreen();
  const gridRef = useRef<ViewportGrid>(grid);
  gridRef.current = grid;
  const getViewportGrid = useCallback(() => gridRef.current, []);
  // Opened from an upload's "Analyse with AI": the chat starts open.
  const [isChatOpen, setIsChatOpen] = useState(() => consumeViewerFlag(AI_CHAT_PARAM));
  // The chat of the open study with its messages, in one state: when another study is
  // opened, those of the last one leave the screen in the same render, and what its chat
  // box still had to say is dropped (`visit`).
  // The chat box is remounted only then, never on a mere viewport or display-set
  // change: a remount dropped the thread in use and the answer in flight, so the
  // next question went to another thread (busy, 409).
  const [chat, setChat] = useState(() => ({
    visit: 0,
    study: openStudyUID(servicesManager, grid),
    // No study is open any more: its chat is hidden until the viewer knows which one is.
    away: false,
    messages: [] as Message[],
  }));
  const buttonRef = useRef<HTMLButtonElement>(null);

  const refreshChatStudy = useCallback(() => {
    const study = openStudyUID(servicesManager, gridRef.current);
    setChat(previous => {
      if (study && study !== previous.study) {
        return { visit: previous.visit + 1, study, away: false, messages: [] };
      }
      const away = !study && !!previous.study;
      return away === previous.away ? previous : { ...previous, away };
    });
  }, [servicesManager]);

  // Another viewport is active, or shows another exam: the chat of the last one is never on
  // screen with it. React renders again with this state before it shows anything.
  const [followedGrid, setFollowedGrid] = useState(grid);
  if (grid !== followedGrid) {
    setFollowedGrid(grid);
    refreshChatStudy();
  }

  // Listen for viewport changes to follow the open study
  useEffect(() => {
    if (!servicesManager?.services) {
      console.warn('servicesManager or services not available for viewport tracking');
      return;
    }

    const { viewportGridService, displaySetService } = servicesManager.services;

    if (!viewportGridService) {
      console.warn('viewportGridService not available for viewport tracking');
      return;
    }

    // Another viewport is active, or the active one shows something else
    const { ACTIVE_VIEWPORT_ID_CHANGED, GRID_STATE_CHANGED } = viewportGridService.EVENTS;
    const viewportSubscriptions: { unsubscribe: () => void }[] = [];
    try {
      [ACTIVE_VIEWPORT_ID_CHANGED, GRID_STATE_CHANGED].filter(Boolean).forEach(event => {
        viewportSubscriptions.push(viewportGridService.subscribe(event, () => refreshChatStudy()));
      });
    } catch (error) {
      console.error('Failed to subscribe to viewport changes:', error);
    }

    // Track display set changes (for when staying in the same viewport but content changes)
    let unsubscribeDisplaySet: () => void;
    if (displaySetService && displaySetService.EVENTS && displaySetService.subscribe) {
      try {
        const displaySetSubscription = displaySetService.subscribe(
          displaySetService.EVENTS.DISPLAY_SETS_CHANGED,
          () => {
            refreshChatStudy();
          }
        );
        unsubscribeDisplaySet = displaySetSubscription.unsubscribe;
      } catch (error) {
        console.error('Failed to subscribe to display set changes:', error);
      }
    }

    // Clean up subscriptions
    return () => {
      viewportSubscriptions.forEach(({ unsubscribe }) => unsubscribe());
      if (unsubscribeDisplaySet) {
        unsubscribeDisplaySet();
      }
    };
  }, [servicesManager, refreshChatStudy]);

  // Handle keyboard shortcut to toggle chat (Ctrl+/)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === '/') {
        e.preventDefault();
        setIsChatOpen(prev => !prev);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const toggleChat = () => {
    // Force a refresh of series info when opening
    if (!isChatOpen) {
      refreshChatStudy();
    }
    setIsChatOpen(prev => !prev);
  };

  // Handle adding new messages: only those of the chat box on screen
  const { visit } = chat;
  const handleAddMessage = useCallback(
    (messages: Message[]) =>
      setChat(previous => (previous.visit === visit ? { ...previous, messages } : previous)),
    [visit]
  );

  // Handle clearing chat messages
  const handleClearChat = () => handleAddMessage([]);

  return (
    <>
      <button
        ref={buttonRef}
        className="relative flex items-center gap-1 overflow-hidden rounded-lg bg-gradient-to-r from-[rgba(40,120,255,1)] to-[rgba(0,210,255,1)] p-1"
        type="button"
        onClick={toggleChat}
        title={t('ChatToggle')}
      >
        <svg
          className="h-6 w-6 text-white"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"
          />
        </svg>
      </button>

      {createPortal(
        <ChatBox
          key={`chat-box-${visit}`}
          isOpen={isChatOpen && !chat.away}
          onClose={toggleChat}
          servicesManager={servicesManager}
          getViewportGrid={getViewportGrid}
          messages={chat.messages}
          onMessagesChange={handleAddMessage}
          onClearChat={handleClearChat}
        />,
        document.body
      )}
    </>
  );
};

export default ChatButton;
