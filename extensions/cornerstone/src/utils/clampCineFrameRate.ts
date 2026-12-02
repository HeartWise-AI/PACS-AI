export const DEFAULT_CINE_FRAME_RATE = 24;
export const MIN_CINE_FRAME_RATE = 1;
/** The cine bar's own maximum (ui-next CinePlayer `maxFrameRate`). */
export const MAX_CINE_FRAME_RATE = 90;
/**
 * Ceiling for a rate computed from a series' Frame Time (0018,1063): the header
 * is untrusted, and playClip schedules one render every 1000 / fps ms.
 */
export const MAX_SERIES_FRAME_RATE = 60;

/**
 * Frames per second safe to hand to playClip: `fallback` when not a positive
 * finite number, otherwise kept between MIN_CINE_FRAME_RATE and `max`.
 */
export function clampCineFrameRate(
  fps: number,
  max = MAX_CINE_FRAME_RATE,
  fallback = DEFAULT_CINE_FRAME_RATE
): number {
  if (!Number.isFinite(fps) || fps <= 0) {
    return fallback;
  }
  return Math.min(Math.max(fps, MIN_CINE_FRAME_RATE), max);
}
