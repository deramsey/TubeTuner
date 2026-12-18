import type { Context } from 'hono';
import type { ZodType } from 'zod';
import type { WorkerEnv } from '../env';
import { ApiException } from '../http';

export async function jsonBody<T>(c: Context<WorkerEnv>, schema: ZodType<T>, validationStatus: 400 | 422 = 400, maxBytes = 8192): Promise<T> {
  if (c.req.header('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiException(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send an application/json body');
  }
  const reader = c.req.raw.body?.getReader();
  const body = new Uint8Array(maxBytes);
  let bytes = 0;
  if (reader) {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (bytes + value.byteLength > maxBytes) {
          await reader.cancel();
          throw new ApiException(413, 'BODY_TOO_LARGE', `Request body exceeds ${maxBytes / 1024} KB`);
        }
        body.set(value, bytes);
        bytes += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(0, bytes)));
  } catch {
    throw new ApiException(400, 'INVALID_JSON', 'Send a valid JSON body');
  }
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiException(validationStatus, 'INVALID_BODY', result.error.issues[0].message);
  return result.data;
}
