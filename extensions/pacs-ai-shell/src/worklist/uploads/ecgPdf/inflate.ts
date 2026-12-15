import { MAX_PDF_CONTENT_BYTES } from './constants';
import { EcgPdfError } from './errors';

/** Inflate zlib-wrapped FlateDecode stream bytes (PDF FlateDecode). */
export async function inflateZlib(
  data: Uint8Array,
  maxOutputBytes: number = MAX_PDF_CONTENT_BYTES
): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new EcgPdfError('FlateDecode is not supported in this environment');
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (!value?.byteLength) {
      continue;
    }
    total += value.byteLength;
    if (total > maxOutputBytes) {
      await reader.cancel();
      throw new EcgPdfError(
        `FlateDecode output exceeds ${maxOutputBytes} bytes (possible compression bomb)`
      );
    }
    chunks.push(value);
  }
  if (chunks.length === 1) {
    return chunks[0];
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
