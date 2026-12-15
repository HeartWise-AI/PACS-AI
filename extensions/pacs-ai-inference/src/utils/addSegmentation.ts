import type { PredictInferenceModelOHIFResponse } from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { imageLoader, metaData, Types } from '@cornerstonejs/core';
import { SegmentationRepresentations } from '@cornerstonejs/tools/enums';
import { segmentation as csSegmentation } from '@cornerstonejs/tools';
import { ServicesManager } from '@ohif/core';

/**
 * Generates a color from an index using a perceptually distinct colormap
 * @param index The index to generate a color for
 * @returns RGBA color array
 */
function generateColorFromIndex(index: number): Types.Color {
  // HSL provides better perceptual distinction than RGB
  // We use golden ratio to spread the hues evenly
  const goldenRatio = 0.618033988749895;
  const hue = (index * goldenRatio) % 1;

  // Use fixed saturation and lightness for good visibility
  const saturation = 0.85;
  const lightness = 0.5;

  // Convert HSL to RGB
  const h = hue;
  const s = saturation;
  const l = lightness;

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;

  const hueToRgb = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };

  const r = Math.round(hueToRgb(h + 1 / 3) * 255);
  const g = Math.round(hueToRgb(h) * 255);
  const b = Math.round(hueToRgb(h - 1 / 3) * 255);

  return [r, g, b, 255] as Types.Color;
}

export async function addSegmentationFromLabelmap({
  servicesManager,
  studyInstanceUID,
  seriesInstanceUIDs,
  segmentation,
}: {
  servicesManager: ServicesManager;
  studyInstanceUID: string;
  seriesInstanceUIDs: string[];
  segmentation?: PredictInferenceModelOHIFResponse['segmentation'];
}): Promise<string> {
  const { viewportGridService, displaySetService, segmentationService } = servicesManager.services;
  const { activeViewportId } = viewportGridService.getState();
  const currentDisplaySet = () => {
    const ids = viewportGridService
      .getState()
      .viewports.get(activeViewportId)?.displaySetInstanceUIDs;
    return ids?.length === 1 ? ids[0] : null;
  };
  const uid = currentDisplaySet();
  const displaySet = uid && displaySetService.getDisplaySetByUID(uid);
  if (
    !displaySet ||
    displaySet.StudyInstanceUID !== studyInstanceUID ||
    seriesInstanceUIDs.length !== 1 ||
    displaySet.SeriesInstanceUID !== seriesInstanceUIDs[0]
  ) {
    throw new Error('Open the selected series in a single viewport to apply annotations.');
  }
  if (!segmentation) throw new Error('Missing segmentation data.');
  const { dimensions, segments, labelmap, label } = segmentation;
  const [depth, height, width] = dimensions;
  const pixels = atob(labelmap);
  const size = height * width;
  const values = new Set(Object.values(segments));
  if (
    dimensions.length !== 3 ||
    dimensions.some(n => !Number.isSafeInteger(n) || n <= 0) ||
    pixels.length !== depth * size ||
    !values.size ||
    [...values].some(n => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    throw new Error('Invalid segmentation data.');
  }
  const segmentationId = await segmentationService.createLabelmapForDisplaySet(displaySet, {
    label: label || 'Inference API Segmentation',
  });
  try {
    const imageIds = csSegmentation.getLabelmapImageIds(segmentationId);
    if (!Array.isArray(imageIds) || imageIds.length !== depth)
      throw new Error('Segmentation depth does not match the series.');
    for (const [index, id] of imageIds.entries()) {
      const metadata = metaData.get('imagePixelModule', id);
      const { voxelManager } = await imageLoader.loadAndCacheImage(id);
      const data = voxelManager.getScalarData();
      if (metadata?.columns !== width || metadata?.rows !== height || data.length !== size) {
        throw new Error('Segmentation dimensions do not match the series.');
      }
      for (let offset = 0; offset < size; offset++) {
        const value = pixels.charCodeAt(index * size + offset);
        data[offset] = values.has(value) ? value : 0;
      }
      voxelManager.setScalarData(data);
    }
    if (currentDisplaySet() !== uid) throw new Error('The displayed series changed.');
    for (const [name, segmentIndex] of Object.entries(segments)) {
      if (segmentIndex === 0) continue;
      segmentationService.addSegment(segmentationId, {
        label: name,
        color: generateColorFromIndex(segmentIndex),
        visibility: true,
        segmentIndex,
      });
    }
    await segmentationService.addSegmentationRepresentation(activeViewportId, {
      segmentationId,
      type: SegmentationRepresentations.Labelmap,
    });
    if (currentDisplaySet() !== uid) throw new Error('The displayed series changed.');
    return segmentationId;
  } catch (error) {
    segmentationService.remove(segmentationId);
    throw error;
  }
}
