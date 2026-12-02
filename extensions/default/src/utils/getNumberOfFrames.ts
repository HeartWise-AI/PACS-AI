/**
 * Most frames walked one by one for a single instance. Number of Frames (IS)
 * comes from the stored object, so it is untrusted and can declare far more
 * frames than the instance holds; a few thousand covers clinical cine.
 */
export const MAX_NUMBER_OF_FRAMES = 4096;

/**
 * Number of Frames of an instance as a positive integer no larger than
 * {@link MAX_NUMBER_OF_FRAMES}. Missing or malformed values count as one frame.
 */
export function getNumberOfFrames(instance: { NumberOfFrames?: unknown }): number {
  const declared = Number(instance?.NumberOfFrames);

  if (!Number.isInteger(declared) || declared < 1) {
    return 1;
  }

  return Math.min(declared, MAX_NUMBER_OF_FRAMES);
}
