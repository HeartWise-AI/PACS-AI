import { seriesAcquiredAt, type InputDisplaySet } from '../viewerResults/viewerResultsModel';

/** What the series picker says of a series beside its name; what is not known is left out. */
export function seriesFacts(
  displaySet: InputDisplaySet & { numImageFrames?: number; FrameRate?: unknown }
) {
  // OHIF keeps the time of a frame, in ms, under this name (see cineAutoplay.ts in the shell).
  const framesPerSecond = 1000 / Number(displaySet.FrameRate);
  const usable = framesPerSecond >= 0.5 && framesPerSecond <= 1000;
  return {
    // For display only: `numImageFrames` decides which series a model is offered.
    frameCount: displaySet.numImageFrames,
    frameRate: usable
      ? framesPerSecond >= 10
        ? Math.round(framesPerSecond)
        : Math.round(framesPerSecond * 10) / 10
      : undefined,
    acquisitionTime: seriesAcquiredAt(displaySet)?.split(' ')[1],
  };
}
