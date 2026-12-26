import React, { useCallback, useEffect, useRef, useState } from 'react';

export const AlertContext =
  React.createContext<(message: string, variant?: AlertVariant, options?: AlertOptions) => void>(
    null
  );

type AlertVariant = 'error' | 'success' | 'info' | string;

interface AlertOptions {
  // Shown until closed, as an error is: the user must not miss it.
  stays?: boolean;
}

// Readable on every background (WCAG ≥ 4.5:1): dark text on lime, white on
// dark red and on the dark card.
export const ALERT_STYLES: Record<string, string> = {
  success: 'bg-[#C8F03C] text-[#0B0D0C] border-[#9DBF22]',
  error: 'bg-[#8C1D18] text-white border-[#B3261E]',
  info: 'bg-[#232823] text-white border-white/15',
};

export const ALERT_AUTO_HIDE_MS = 5000;

// eslint-disable-next-line react/prop-types
export const AlertProvider = ({ children }) => {
  const [alert, setAlert] = useState<{
    message: string;
    variant: AlertVariant;
    stays: boolean;
    id: number;
  }>({
    message: '',
    variant: '',
    stays: false,
    id: 0,
  });

  const closeButton = useRef<HTMLButtonElement>(null);
  const focusedBefore = useRef<HTMLElement | null>(null);

  const showAlert = useCallback(
    (message: string, variant: AlertVariant, options?: AlertOptions) => {
      setAlert(previous => ({
        message,
        variant: variant || 'info',
        stays: variant === 'error' || !!options?.stays,
        id: previous.id + 1,
      }));
    },
    []
  );

  const close = useCallback(() => setAlert(previous => ({ ...previous, message: '' })), []);

  useEffect(() => {
    // Errors, and what is asked to stay, are shown until closed; the others leave after a few seconds.
    if (!alert.message || alert.stays) {
      return undefined;
    }
    const timer = setTimeout(close, ALERT_AUTO_HIDE_MS);
    return () => clearTimeout(timer);
  }, [alert, close]);

  const style = ALERT_STYLES[alert.variant] || ALERT_STYLES.info;

  return (
    <AlertContext.Provider value={showAlert}>
      {children}
      {alert.message && (
        <div
          role={alert.variant === 'error' ? 'alert' : 'status'}
          aria-live={alert.variant === 'error' ? 'assertive' : 'polite'}
          data-testid="pacs-ai-alert"
          data-variant={alert.variant}
          className={`${style} fixed bottom-4 right-4 z-[2147483647] flex max-w-[min(24rem,calc(100vw-2rem))] items-start gap-3 rounded-lg border px-4 py-3 text-sm font-medium shadow-2xl`}
        >
          <span className="min-w-0 flex-1 break-words">{alert.message}</span>
          <button
            type="button"
            // The focus stays where it was, or goes back there: what is under the notice, a drawer
            // for example, still gets the keys.
            onMouseDown={event => event.preventDefault()}
            onFocus={event => {
              focusedBefore.current = event.relatedTarget as HTMLElement | null;
            }}
            onClick={() => {
              if (document.activeElement === closeButton.current) {
                focusedBefore.current?.focus();
              }
              close();
            }}
            ref={closeButton}
            aria-label="Close"
            className="-mr-1 shrink-0 rounded px-1 text-base leading-5 opacity-70 hover:opacity-100"
          >
            ×
          </button>
        </div>
      )}
    </AlertContext.Provider>
  );
};
