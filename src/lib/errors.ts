import type { Platform } from '../domain/types.js';

export type ErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_REQUEST'
  | 'UNSUPPORTED_OPERATION'
  | 'RATE_LIMITED'
  | 'PLATFORM_AUTH_FAILED'
  | 'PLATFORM_ERROR'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL';

const STATUS: Record<ErrorCode, number> = {
  NOT_FOUND: 404,
  INVALID_REQUEST: 400,
  UNSUPPORTED_OPERATION: 422,
  RATE_LIMITED: 429,
  PLATFORM_AUTH_FAILED: 502,
  PLATFORM_ERROR: 502,
  NOT_IMPLEMENTED: 501,
  INTERNAL: 500,
};

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly platform: Platform | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    options: { platform?: Platform; retryAfterSeconds?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ApiError';
    this.code = code;
    this.statusCode = STATUS[code];
    this.platform = options.platform;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.platform ? { platform: this.platform } : {}),
        ...(this.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: this.retryAfterSeconds }
          : {}),
      },
    };
  }
}

/**
 * Provider errors all land here so callers get one shape instead of six.
 * 401/403 is a 502 on purpose: our caller's credentials are fine, the
 * connected account needs re-auth.
 */
export function mapPlatformError(
  platform: Platform,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): ApiError {
  const detail = typeof body === 'string' ? body : JSON.stringify(body);

  if (status === 401 || status === 403) {
    return new ApiError('PLATFORM_AUTH_FAILED', `${platform} rejected our credentials`, {
      platform,
      cause: detail,
    });
  }

  if (status === 429) {
    const retryAfter = Number(headers['retry-after']);
    return new ApiError('RATE_LIMITED', `${platform} rate limit reached`, {
      platform,
      ...(Number.isFinite(retryAfter) ? { retryAfterSeconds: retryAfter } : {}),
      cause: detail,
    });
  }

  if (status === 404) {
    return new ApiError('NOT_FOUND', `${platform} has no record of that resource`, {
      platform,
      cause: detail,
    });
  }

  return new ApiError('PLATFORM_ERROR', `${platform} returned ${status}`, {
    platform,
    cause: detail,
  });
}
