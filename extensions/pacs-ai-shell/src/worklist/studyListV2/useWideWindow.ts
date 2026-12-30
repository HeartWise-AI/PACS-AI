import { useEffect, useState } from 'react';

/** From here on the filters and the upload button of the study list fit on one line. */
const WIDE = '(min-width: 1400px)';

const query = () => (typeof window.matchMedia === 'function' ? window.matchMedia(WIDE) : null);

export function useWideWindow(): boolean {
  const [isWide, setIsWide] = useState(() => query()?.matches ?? true);
  useEffect(() => {
    const wide = query();
    const update = () => setIsWide(wide.matches);
    wide?.addEventListener?.('change', update);
    return () => wide?.removeEventListener?.('change', update);
  }, []);
  return isWide;
}
