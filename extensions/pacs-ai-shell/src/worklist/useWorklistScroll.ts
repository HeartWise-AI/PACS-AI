import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from 'react';

/** The table's header row and about five studies: what must stay between the pinned parts. */
export const MIN_ROWS_HEIGHT = 420;

/** A study on two lines, with the space under it; on three in a narrow window. */
const STUDY_HEIGHT = 88;

export interface WorklistSizes {
  /** The table's header row, and one for scroll positions that a zoom rounds. */
  headerRow: number;
  /** Padding and border of the card, left and right. */
  cardInset: number;
}
export const WORKLIST_SIZES: WorklistSizes = { headerRow: 46, cardInset: 42 };
/** studyListV2: a lower header row, and no card. */
export const STUDY_LIST_V2_SIZES: WorklistSizes = { headerRow: 45, cardInset: 0 };

const px = (value: string) => parseFloat(value) || 0;

export interface PinnedParts {
  /** The visible height of the page, less the pages under the table. */
  room: number;
  filters: number;
  /** The heights that the controls keep when they begin at their first, second... row. */
  controlsFrom: number[];
  /** The connection banner under the controls, not counted in the above. */
  banner: number;
}

/**
 * How much stays above the rows: filters and controls when enough rows are left, else
 * whole rows of the controls from the bottom up. The banner always does, and changes
 * nothing else: when it comes, the filters do not go.
 */
export function pinParts({ room, filters, controlsFrom, banner }: PinnedParts) {
  const free = room - MIN_ROWS_HEIGHT;
  const all = filters + (controlsFrom[0] ?? 0);
  // Said here, and not found again from the height: sums of fractions do not compare.
  const filtersPinned = all <= free;
  const kept = filtersPinned ? all : Math.max(0, ...controlsFrom.filter(size => size <= free));
  return { filtersPinned, height: banner + kept };
}

/**
 * The page is the only thing that scrolls on the study list, down and sideways. This
 * says where its parts stop (position: sticky), as CSS variables on `page`.
 *
 * It cannot loop: window -> width of the filters -> width, then height of the controls -> offsets,
 * and no offset changes a size (sticky, and a stable scrollbar gutter). Nothing is rendered again.
 */
export function useWorklistScroll({ headerRow, cardInset }: WorklistSizes = WORKLIST_SIZES) {
  const pageRef = useRef<HTMLElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const page = pageRef.current;
    const filters = filtersRef.current;
    const controls = controlsRef.current;
    const banner = bannerRef.current;
    const footer = footerRef.current;
    const set = (name: string, value: number) =>
      page.style.setProperty(`--worklist-${name}`, `${value}px`);

    const place = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(filters);
      const { width, height: filtersHeight } = filters.getBoundingClientRect();
      // Never wider than the real box, which a zoomed page rounds.
      set('controls-width', Math.floor(width - px(paddingLeft) - px(paddingRight)) - cardInset);

      const { bottom, height: controlsHeight } = controls.getBoundingClientRect();
      const footerHeight = footer.getBoundingClientRect().height;
      const bannerHeight = banner.getBoundingClientRect().height;
      const { filtersPinned, height: pinned } = pinParts({
        room: page.clientHeight - footerHeight,
        filters: filtersHeight,
        controlsFrom: [...controls.querySelectorAll('[data-controls-row]')].map(
          (row, index) =>
            (index ? bottom - row.getBoundingClientRect().top : controlsHeight) - bannerHeight
        ),
        banner: bannerHeight,
      });
      set('filters-top', filtersPinned ? 0 : -filtersHeight);
      set('controls-top', pinned - controlsHeight);
      set('header-top', pinned);
      set('footer-height', footerHeight);
    };

    place();
    const observer = new ResizeObserver(place);
    // Not the card or the rows: their height says nothing here, and it changes often.
    [page, filters, controls, footer].forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, [cardInset]);

  /** What lies between the pinned parts, on the screen. */
  const visibleRows = (page: HTMLElement) => {
    const pinned = (name: string) => px(page.style.getPropertyValue(`--worklist-${name}`));
    const { top } = page.getBoundingClientRect();
    return {
      top: top + pinned('header-top') + headerRow,
      bottom: top + page.clientHeight - pinned('footer-height'),
    };
  };

  /** Another page of studies begins at its first one, not where the last page was left. */
  const showFirstRow = () => {
    const page = pageRef.current;
    const row = page?.querySelector('tbody tr');
    if (row) {
      page.scrollTop += Math.min(0, row.getBoundingClientRect().top - visibleRows(page).top);
    }
  };

  /**
   * Tab never stops at a control that is out of sight: to the browser one under a pinned part
   * is in view, whatever its scroll-margin, and it cannot bring back a part that has gone up.
   */
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const page = event.currentTarget;
    const target = event.target as HTMLElement;
    if (!page.contains(target) || !target.matches(':focus-visible')) {
      return;
    }
    const inFilters = filtersRef.current.contains(target);
    if (inFilters || controlsRef.current.contains(target)) {
      if (target.getBoundingClientRect().top < page.getBoundingClientRect().top) {
        const above = inFilters ? 0 : filtersRef.current.getBoundingClientRect().height;
        page.scrollTop = Math.min(page.scrollTop, above);
      }
      return;
    }
    if (!target.closest('tbody') || target.closest('dialog, [role="dialog"]')) {
      return;
    }
    const view = visibleRows(page);
    // An opened study: its tools are pinned too, under the header row.
    const details = target.closest('.expandable-content');
    const tools = details?.querySelector('[data-study-tools]');
    if (tools && !tools.contains(target)) {
      view.top += tools.getBoundingClientRect().height;
    }
    const height = view.bottom - view.top;
    // The whole row of a study, but only the control itself in an opened one.
    const box = (details ? target : target.closest('tr')).getBoundingClientRect();
    if (box.top < view.top || box.height > height) {
      page.scrollTop += box.top - view.top;
    } else if (box.bottom > view.bottom) {
      page.scrollTop += box.bottom - view.bottom;
    }
  };

  /**
   * A page of the keyboard is what is between the pinned parts: the browser's own would jump
   * over studies. Not with scroll-padding: each letter typed in a pinned filter then scrolls.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const page = event.currentTarget;
    const target = event.target as HTMLElement;
    const space = event.key === ' ' && target === page;
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      !(space || event.key === 'PageDown' || event.key === 'PageUp') ||
      target.tagName === 'SELECT' ||
      // The keys of a dialog come here too, from wherever it is in the document.
      !page.contains(target) ||
      target.closest('dialog, [role="dialog"]')
    ) {
      return;
    }
    event.preventDefault();
    const { top, bottom } = visibleRows(page);
    const up = event.key === 'PageUp' || (space && event.shiftKey);
    // Less one study: the one that was cut off is then seen whole.
    const step = Math.max(bottom - top - STUDY_HEIGHT, STUDY_HEIGHT);
    page.scrollTop += up ? -step : step;
  };

  return {
    onFocus,
    onKeyDown,
    showFirstRow,
    pageRef,
    filtersRef,
    controlsRef,
    bannerRef,
    footerRef,
  };
}
