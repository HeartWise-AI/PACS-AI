import { addSegmentationFromLabelmap } from './addSegmentation';
import { imageLoader } from '@cornerstonejs/core';

jest.mock('@cornerstonejs/core', () => ({
  imageLoader: { loadAndCacheImage: jest.fn() },
  metaData: { get: () => ({ columns: 2, rows: 1 }) },
}));
jest.mock('@cornerstonejs/tools/enums', () => ({
  SegmentationRepresentations: { Labelmap: 'Labelmap' },
}));
jest.mock('@cornerstonejs/tools', () => ({
  segmentation: { getLabelmapImageIds: () => ['frame'] },
}));

function fixture() {
  const viewport = { displaySetInstanceUIDs: ['set'] };
  const segmentationService = {
    createLabelmapForDisplaySet: jest.fn().mockResolvedValue('overlay'),
    addSegment: jest.fn(),
    addSegmentationRepresentation: jest.fn(),
    remove: jest.fn(),
  };
  const services = {
    segmentationService,
    viewportGridService: {
      getState: () => ({ activeViewportId: 'active', viewports: new Map([['active', viewport]]) }),
    },
    displaySetService: {
      getDisplaySetByUID: () => ({ StudyInstanceUID: 'exam', SeriesInstanceUID: 'cine' }),
    },
  };
  const data = new Uint8Array(2);
  const image = { voxelManager: { getScalarData: () => data, setScalarData: jest.fn() } };
  (imageLoader.loadAndCacheImage as jest.Mock).mockResolvedValue(image);
  const input = {
    servicesManager: { services } as any,
    studyInstanceUID: 'exam',
    seriesInstanceUIDs: ['cine'],
    segmentation: {
      dimensions: [1, 1, 2],
      labelmap: 'AQI=',
      label: 'overlay',
      segments: { region: 1 },
    },
  };
  return { viewport, segmentationService, input, data };
}

test('writes only known labels in the selected study and series', async () => {
  const { input, data, segmentationService } = fixture();
  await addSegmentationFromLabelmap(input);
  expect([...data]).toEqual([1, 0]);
  expect(segmentationService.addSegmentationRepresentation).toHaveBeenCalledWith(
    'active',
    expect.objectContaining({ segmentationId: 'overlay' })
  );
});

test.each([
  { studyInstanceUID: 'other' },
  { seriesInstanceUIDs: ['other'] },
  { seriesInstanceUIDs: ['cine', 'other'] },
])('rejects an ambiguous or different target %j', async mismatch => {
  const { input, segmentationService } = fixture();
  await expect(addSegmentationFromLabelmap({ ...input, ...mismatch })).rejects.toThrow(
    /selected series/
  );
  expect(segmentationService.createLabelmapForDisplaySet).not.toHaveBeenCalled();
});

test.each(['viewport', 'shape'])('discards the overlay on %s mismatch', async mismatch => {
  const { input, viewport, segmentationService } = fixture();
  if (mismatch === 'shape') input.segmentation.dimensions = [1, 2, 1];
  const run = addSegmentationFromLabelmap(input);
  if (mismatch === 'viewport') viewport.displaySetInstanceUIDs = ['other'];
  await expect(run).rejects.toThrow();
  expect(segmentationService.remove).toHaveBeenCalledWith('overlay');
  expect(segmentationService.addSegmentationRepresentation).not.toHaveBeenCalled();
});
