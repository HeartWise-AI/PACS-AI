import { encoderSupport, webmMimeType } from './videoEncoders';

afterEach(() => {
  delete (globalThis as any).VideoEncoder;
  delete (globalThis as any).VideoFrame;
  delete (globalThis as any).MediaRecorder;
});

describe('encoder support', () => {
  test('MP4 when WebCodecs accepts the H.264 config', async () => {
    (globalThis as any).VideoFrame = function () {};
    (globalThis as any).VideoEncoder = { isConfigSupported: jest.fn(async () => ({ supported: true })) };
    expect(await encoderSupport(512, 512, 30)).toEqual({ webCodecsH264: true, mediaRecorderWebm: false });
    expect((globalThis as any).VideoEncoder.isConfigSupported).toHaveBeenCalledWith(
      expect.objectContaining({ codec: 'avc1.42001f', width: 512, height: 512, avc: { format: 'avc' } })
    );
  });

  test('WebM fallback when only MediaRecorder exists, nothing without either', async () => {
    (globalThis as any).MediaRecorder = { isTypeSupported: (t: string) => t === 'video/webm;codecs=vp8' };
    expect(webmMimeType()).toBe('video/webm;codecs=vp8');
    expect(await encoderSupport(512, 512, 30)).toEqual({ webCodecsH264: false, mediaRecorderWebm: true });
    delete (globalThis as any).MediaRecorder;
    expect(await encoderSupport(512, 512, 30)).toEqual({ webCodecsH264: false, mediaRecorderWebm: false });
  });

  test('an encoder that rejects the config falls back', async () => {
    (globalThis as any).VideoFrame = function () {};
    (globalThis as any).VideoEncoder = { isConfigSupported: jest.fn(async () => { throw new Error('no'); }) };
    expect((await encoderSupport(4000, 4000, 30)).webCodecsH264).toBe(false);
  });
});
