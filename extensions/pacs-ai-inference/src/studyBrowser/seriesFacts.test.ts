import { seriesFacts } from './seriesFacts';

test('gives the images, the frames per second and the acquisition time of a series', () => {
  expect(
    seriesFacts({
      numImageFrames: 80,
      FrameRate: 66.7,
      instance: { AcquisitionDate: '20260102', AcquisitionTime: '101530.000' },
    })
  ).toEqual({ frameCount: 80, frameRate: 15, acquisitionTime: '10:15' });
  expect(seriesFacts({ FrameRate: 133.3 }).frameRate).toBe(7.5);
});

test('leaves out what is not known or not usable', () => {
  const nothing = { frameCount: undefined, frameRate: undefined, acquisitionTime: undefined };
  expect(seriesFacts({})).toEqual(nothing);
  expect(seriesFacts({ FrameRate: 0, instance: { AcquisitionTime: 'x' } })).toEqual(nothing);
});
