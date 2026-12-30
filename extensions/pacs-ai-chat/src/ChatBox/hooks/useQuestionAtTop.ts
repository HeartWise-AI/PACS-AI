import { useCallback, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

/** The last message of the reader. */
const lastAsked = (content: HTMLElement) =>
  Array.from(content.querySelectorAll<HTMLElement>(':scope > [data-sender="user"]')).pop();

/**
 * Keeps the last question at the top of the messages, with its answer coming below it.
 *
 * The room must scroll far enough for that even when the answer is short: the floor, which takes
 * no place among the messages, marks how far. It does not depend on the height of the answer, so
 * the list does not move while the answer is written.
 */
export function useQuestionAtTop(
  roomRef: RefObject<HTMLDivElement>,
  contentRef: RefObject<HTMLDivElement>,
  floorRef: RefObject<HTMLDivElement>
) {
  const isOn = useRef(false);

  /** Places the floor, and gives where the room scrolls to. */
  const placeFloor = useCallback((): number | null => {
    const room = roomRef.current;
    const content = contentRef.current;
    const floor = floorRef.current;
    if (!room || !content || !floor) {
      return null;
    }
    const asked = isOn.current ? lastAsked(content) : undefined;
    floor.hidden = !asked;
    if (!asked) {
      return null;
    }
    const above = asked.getBoundingClientRect().top - content.getBoundingClientRect().top;
    // A long question would hide its answer: its first lines are left out of sight.
    const hidden = Math.max(0, asked.offsetHeight - room.clientHeight / 2);
    const target = Math.round(above + hidden);
    const padding = parseFloat(getComputedStyle(room).paddingTop) || 0;
    floor.style.top = `${target + room.clientHeight - padding - 1}px`;
    return target;
  }, [roomRef, contentRef, floorRef]);

  // The chat is resized, or a message changes its height: one above the question moves it.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !roomRef.current || !contentRef.current) {
      return;
    }
    const observer = new ResizeObserver(() => void placeFloor());
    observer.observe(roomRef.current);
    observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [placeFloor, roomRef, contentRef]);

  const show = useCallback(() => {
    isOn.current = true;
    const top = placeFloor();
    if (top !== null) {
      roomRef.current?.scrollTo?.({ top, behavior: 'smooth' });
    }
  }, [placeFloor, roomRef]);

  const release = useCallback(() => {
    isOn.current = false;
    placeFloor();
  }, [placeFloor]);

  return useMemo(() => ({ isOn, show, release }), [show, release]);
}
