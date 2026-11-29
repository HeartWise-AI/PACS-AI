import { decodeInt16Multiplex, buildEcgModule } from './ecgMetadata';

const BYTES_PER_SAMPLE = 2;
const DECLARED_SAMPLES = 2_147_483_647;
const DECLARED_CHANNELS = 2_147_483_647;

class WaveformBoundsProbe extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WaveformBoundsProbe';
  }
}

async function withWaveformBoundsProbe<T>(
  byteLength: number,
  run: () => T | Promise<T>
): Promise<T> {
  const OriginalInt16Array = Int16Array;
  const maxSamples = Math.floor(byteLength / BYTES_PER_SAMPLE);
  let constructions = 0;

  function ProbeInt16Array(this: unknown, value?: ArrayBuffer | number) {
    if (typeof value === 'number') {
      constructions += 1;
      if (value > maxSamples || constructions > maxSamples) {
        throw new WaveformBoundsProbe(
          `Int16Array(${value}) is past a ${byteLength}-byte waveform ` +
            `(construction ${constructions}, max samples ${maxSamples})`
        );
      }
      return new OriginalInt16Array(value);
    }

    const view = new OriginalInt16Array(value as ArrayBuffer);
    return new Proxy(view, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && Number.isInteger(Number(prop))) {
          const index = Number(prop);
          if (index >= target.length) {
            throw new WaveformBoundsProbe(
              `read sample ${index} past a ${target.length}-sample waveform`
            );
          }
        }
        const got = Reflect.get(target, prop, receiver);
        return typeof got === 'function' ? got.bind(target) : got;
      },
    });
  }

  ProbeInt16Array.prototype = OriginalInt16Array.prototype;
  ProbeInt16Array.BYTES_PER_ELEMENT = OriginalInt16Array.BYTES_PER_ELEMENT;

  const previous = globalThis.Int16Array;
  globalThis.Int16Array = ProbeInt16Array as unknown as Int16ArrayConstructor;

  try {
    return await run();
  } finally {
    globalThis.Int16Array = previous;
  }
}

async function expectBoundedWaveform(
  byteLength: number,
  run: () => Promise<Int16Array[]> | Int16Array[]
): Promise<void> {
  let channels: Int16Array[];
  try {
    channels = await withWaveformBoundsProbe(byteLength, run);
  } catch (error) {
    expect(error).not.toBeInstanceOf(WaveformBoundsProbe);
    return;
  }

  const decodedBytes = channels.reduce((sum, channel) => sum + channel.byteLength, 0);
  expect(decodedBytes).toBeLessThanOrEqual(byteLength);
}

function inlineWaveform(channels: number, samples: number, payload: Uint8Array) {
  let binary = '';
  for (let i = 0; i < payload.length; i++) {
    binary += String.fromCharCode(payload[i]);
  }
  return buildEcgModule({
    WaveformSequence: [
      {
        NumberOfWaveformChannels: channels,
        NumberOfWaveformSamples: samples,
        WaveformData: { InlineBinary: btoa(binary) },
      },
    ],
  });
}

function bulkWaveform(channels: number, samples: number, payload: ArrayBuffer) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    arrayBuffer: () => Promise.resolve(payload),
  });
  return buildEcgModule({
    WaveformSequence: [
      {
        NumberOfWaveformChannels: channels,
        NumberOfWaveformSamples: samples,
        WaveformData: { BulkDataURI: 'https://archive.example/waveform' },
      },
    ],
  });
}

describe('ECG waveform bounds', () => {
  jest.setTimeout(1000);

  const payload = new Uint8Array([0x01, 0x00]).buffer;
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('decodes a waveform whose declared size is the loaded buffer', async () => {
    const samples = new Int16Array([10, 20, 30, 40, 50, 60]);
    const module = inlineWaveform(2, 3, new Uint8Array(samples.buffer));

    const channels = await withWaveformBoundsProbe(samples.byteLength, () =>
      module!.waveformData.retrieveBulkData()
    );

    expect(channels).toHaveLength(2);
    expect(Array.from(channels[0])).toEqual([10, 30, 50]);
    expect(Array.from(channels[1])).toEqual([20, 40, 60]);
    expect(
      module!.numberOfWaveformChannels * module!.numberOfWaveformSamples * BYTES_PER_SAMPLE
    ).toBe(samples.byteLength);
  });

  it('does not allocate the declared sample count when it is larger than the buffer', async () => {
    await expectBoundedWaveform(payload.byteLength, () =>
      decodeInt16Multiplex(payload, 1, DECLARED_SAMPLES)
    );
  });

  it('does not allocate one sample array per declared channel past the buffer', async () => {
    await expectBoundedWaveform(payload.byteLength, () =>
      decodeInt16Multiplex(payload, DECLARED_CHANNELS, DECLARED_SAMPLES)
    );
  });

  it('does not walk a declared channel count when the sample count is zero', async () => {
    await expectBoundedWaveform(payload.byteLength, () =>
      decodeInt16Multiplex(payload, DECLARED_CHANNELS, 0)
    );
  });

  it('does not turn an inline waveform with a declared size past the payload into sample arrays', async () => {
    const module = inlineWaveform(DECLARED_CHANNELS, DECLARED_SAMPLES, new Uint8Array(payload));
    const declaredBytes =
      module!.numberOfWaveformChannels * module!.numberOfWaveformSamples * BYTES_PER_SAMPLE;

    let channels: Int16Array[] | undefined;
    try {
      channels = await withWaveformBoundsProbe(payload.byteLength, () =>
        module!.waveformData.retrieveBulkData()
      );
    } catch (error) {
      expect(error).not.toBeInstanceOf(WaveformBoundsProbe);
      return;
    }

    expect(declaredBytes).toBeLessThanOrEqual(payload.byteLength);
    expect(channels.reduce((sum, channel) => sum + channel.byteLength, 0)).toBeLessThanOrEqual(
      payload.byteLength
    );
  });

  it('does not turn a bulk waveform with a declared size past the fetched bytes into sample arrays', async () => {
    const module = bulkWaveform(12, DECLARED_SAMPLES, payload);
    const declaredBytes =
      module!.numberOfWaveformChannels * module!.numberOfWaveformSamples * BYTES_PER_SAMPLE;

    let channels: Int16Array[] | undefined;
    try {
      channels = await withWaveformBoundsProbe(payload.byteLength, () =>
        module!.waveformData.retrieveBulkData()
      );
    } catch (error) {
      expect(error).not.toBeInstanceOf(WaveformBoundsProbe);
      return;
    }

    expect(declaredBytes).toBeLessThanOrEqual(payload.byteLength);
    expect(channels.reduce((sum, channel) => sum + channel.byteLength, 0)).toBeLessThanOrEqual(
      payload.byteLength
    );
  });
});
