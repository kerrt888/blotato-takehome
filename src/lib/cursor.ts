import { ApiError } from './errors.js';
import type { Platform } from '../domain/types.js';

/**
 * Every platform pages differently (X: pagination_token, LinkedIn: start/count,
 * YouTube: page tokens). We hand callers one opaque string instead, so offset
 * paging never becomes part of our contract.
 */
interface CursorPayload {
  p: Platform;
  n: string;
}

export function encodeCursor(platform: Platform, nativeCursor: string | null): string | null {
  if (nativeCursor === null) return null;
  const payload: CursorPayload = { p: platform, n: nativeCursor };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(platform: Platform, cursor: string | null): string | null {
  if (cursor === null || cursor === '') return null;

  let payload: CursorPayload;
  try {
    payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as CursorPayload;
  } catch (cause) {
    throw new ApiError('INVALID_REQUEST', 'Malformed cursor', { cause });
  }

  if (typeof payload?.n !== 'string' || typeof payload?.p !== 'string') {
    throw new ApiError('INVALID_REQUEST', 'Malformed cursor');
  }

  // Otherwise a mismatched cursor just returns an empty page and looks like a bug.
  if (payload.p !== platform) {
    throw new ApiError(
      'INVALID_REQUEST',
      `Cursor was issued for ${payload.p} but used against ${platform}`,
    );
  }

  return payload.n;
}
