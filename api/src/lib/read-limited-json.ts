import { apiError } from '../http-error';

async function readAtMost(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (received + value.byteLength > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
      received += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // cancel() may already have released the reader.
    }
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Reads a public request body without buffering more than `limit` bytes. Content-Length is not trusted. */
export async function readLimitedJson(
  request: Request,
  limit: number,
  messages: { tooLarge: string; notJson: string; empty: string },
): Promise<unknown> {
  const declared = request.headers.get('content-length');
  if (declared != null && declared.trim() !== '') {
    const length = Number(declared);
    if (Number.isFinite(length) && length > limit) throw apiError(400, 'VALIDATION_ERROR', messages.tooLarge);
  }
  const bytes = await readAtMost(request.body, limit);
  if (!bytes) throw apiError(400, 'VALIDATION_ERROR', messages.tooLarge);
  let raw: string;
  try {
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw apiError(400, 'VALIDATION_ERROR', messages.notJson);
  }
  if (!raw.trim()) throw apiError(400, 'VALIDATION_ERROR', messages.empty);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw apiError(400, 'VALIDATION_ERROR', messages.notJson);
  }
}
