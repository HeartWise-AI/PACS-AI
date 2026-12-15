/**
 * Video encoders of the export: MP4 (H.264) through WebCodecs + mp4Muxer, or
 * WebM through MediaRecorder when the browser cannot encode H.264. Both take
 * finished frames (a canvas of the output size) one at a time.
 */
import { bitrateFor, EncoderSupport, h264Codec, VideoFormat } from './exportVideoLogic';
import { Mp4Sample, muxH264 } from './mp4Muxer';

export interface FrameSink {
  format: VideoFormat;
  addFrame(frame: HTMLCanvasElement, index: number): Promise<void>;
  finish(): Promise<Blob>;
  cancel(): void;
}

const MP4_TIMESCALE = 90000;

/** window.VideoEncoder (WebCodecs); typed loosely, lib.dom may lack it. */
type VideoEncoderCtor = any;

function videoEncoderCtor(): VideoEncoderCtor | undefined {
  return (globalThis as any).VideoEncoder;
}

export function webmMimeType(): string | undefined {
  const Recorder: any = (globalThis as any).MediaRecorder;
  if (!Recorder) {
    return undefined;
  }
  return ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type =>
    Recorder.isTypeSupported(type)
  );
}

/** What this browser can encode at this size. */
export async function encoderSupport(width: number, height: number, fps: number): Promise<EncoderSupport> {
  let webCodecsH264 = false;
  const Encoder = videoEncoderCtor();
  if (Encoder && typeof (globalThis as any).VideoFrame === 'function') {
    try {
      const result = await Encoder.isConfigSupported(mp4Config(width, height, fps));
      webCodecsH264 = !!result?.supported;
    } catch (_error) {
      webCodecsH264 = false;
    }
  }
  return { webCodecsH264, mediaRecorderWebm: !!webmMimeType() };
}

function mp4Config(width: number, height: number, fps: number) {
  return {
    codec: h264Codec(width, height),
    width,
    height,
    bitrate: bitrateFor(width, height, fps),
    framerate: fps,
    avc: { format: 'avc' },
    latencyMode: 'quality',
  };
}

export async function createMp4Sink(width: number, height: number, fps: number): Promise<FrameSink> {
  const Encoder = videoEncoderCtor();
  if (!Encoder) {
    throw new Error('WebCodecs is not available');
  }
  const samples: Mp4Sample[] = [];
  let avcC: Uint8Array | undefined;
  let failure: Error | undefined;
  const encoder = new Encoder({
    output: (chunk, meta) => {
      const description = meta?.decoderConfig?.description;
      if (description && !avcC) {
        avcC = new Uint8Array(description instanceof ArrayBuffer ? description : description.buffer.slice(0));
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
    },
    error: error => {
      failure = error;
    },
  });
  encoder.configure(mp4Config(width, height, fps));
  const frameDurationUs = 1_000_000 / fps;
  const keyEvery = Math.max(1, Math.round(fps * 2));
  const VideoFrameCtor = (globalThis as any).VideoFrame;

  return {
    format: 'mp4',
    async addFrame(canvas, index) {
      if (failure) {
        throw failure;
      }
      const frame = new VideoFrameCtor(canvas, {
        timestamp: Math.round(index * frameDurationUs),
        duration: Math.round(frameDurationUs),
      });
      encoder.encode(frame, { keyFrame: index % keyEvery === 0 });
      frame.close();
      // Back-pressure: keep the encoder queue short.
      while (encoder.encodeQueueSize > 4) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    },
    async finish() {
      await encoder.flush();
      encoder.close();
      if (failure) {
        throw failure;
      }
      if (!avcC) {
        throw new Error('The encoder returned no H.264 configuration');
      }
      const file = muxH264({
        width,
        height,
        timescale: MP4_TIMESCALE,
        sampleDuration: Math.round(MP4_TIMESCALE / fps),
        avcC,
        samples,
      });
      return new Blob([file], { type: 'video/mp4' });
    },
    cancel() {
      try {
        encoder.close();
      } catch (_error) {
        // already closed
      }
    },
  };
}

/**
 * WebM fallback: records an output canvas in real time, one frame every
 * 1/fps second (so it takes the clip's duration).
 */
export function createWebmSink(width: number, height: number, fps: number): FrameSink {
  const mimeType = webmMimeType();
  if (!mimeType) {
    throw new Error('MediaRecorder WebM is not available');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const stream: MediaStream = (canvas as any).captureStream(0);
  const track: any = stream.getVideoTracks()[0];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: bitrateFor(width, height, fps),
  });
  const parts: Blob[] = [];
  recorder.ondataavailable = event => event.data?.size && parts.push(event.data);
  recorder.start();
  const interval = 1000 / fps;
  let start: number | undefined;

  return {
    format: 'webm',
    async addFrame(frame, index) {
      // MediaRecorder timestamps frames by wall clock: hand frame i over at
      // start + i / fps (absolute deadline), so the time spent preparing a
      // frame is not added to every interval.
      const now = performance.now();
      if (start === undefined) {
        start = now;
      }
      const due = start + index * interval;
      if (due > now) {
        await new Promise(resolve => setTimeout(resolve, due - now));
      }
      context.drawImage(frame, 0, 0, width, height);
      track.requestFrame?.();
    },
    async finish() {
      // The last frame lasts one interval too.
      await new Promise(resolve => setTimeout(resolve, interval));
      return new Promise<Blob>(resolve => {
        recorder.onstop = () => resolve(new Blob(parts, { type: 'video/webm' }));
        recorder.stop();
        stream.getTracks().forEach(t => t.stop());
      });
    },
    cancel() {
      try {
        recorder.stop();
      } catch (_error) {
        // not started
      }
      stream.getTracks().forEach(t => t.stop());
    },
  };
}

export async function createSink(format: VideoFormat, width: number, height: number, fps: number): Promise<FrameSink> {
  return format === 'mp4' ? createMp4Sink(width, height, fps) : createWebmSink(width, height, fps);
}
