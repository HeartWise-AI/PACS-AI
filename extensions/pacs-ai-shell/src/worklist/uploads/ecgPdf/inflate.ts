import { EcgPdfError } from './errors';

/** Inflate zlib-wrapped FlateDecode stream bytes (PDF FlateDecode). */
export async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new EcgPdfError('FlateDecode is not supported in this environment');
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
