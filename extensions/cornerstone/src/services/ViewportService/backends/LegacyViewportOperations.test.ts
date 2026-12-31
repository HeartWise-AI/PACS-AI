import { legacyViewportOperations } from './LegacyViewportOperations';

jest.mock('@cornerstonejs/core', () => ({ utilities: {}, Enums: {} }));
jest.mock('../../../utils/getLegacyViewportType', () => ({}));
jest.mock('../../../utils/getCenterExtent', () => ({}));
jest.mock('../../../utils/isMeasurementWithinViewport', () => ({}));

test('a reset gives back the zoom when Cornerstone finds no colormap for the display curve', () => {
  jest.spyOn(console, 'debug').mockImplementation(() => undefined);
  const viewport = {
    // StackViewport._resetProperties on an image with a sigmoid VOI LUT Function.
    resetProperties: jest.fn(() => {
      throw new TypeError("Cannot read properties of null (reading 'name')");
    }),
    resetCamera: jest.fn(),
  };
  legacyViewportOperations.reset(viewport as never);
  expect(viewport.resetProperties).toHaveBeenCalledTimes(1);
  expect(viewport.resetCamera).toHaveBeenCalledTimes(1);
});
