const API_KEY_PATTERN = /([?&]key=)[^&\s"']+/gi;

export function redactApiKey(value: string): string {
  return value.replace(API_KEY_PATTERN, '$1REDACTED');
}

export class YouTubeApiError extends Error {
  readonly status: number;
  readonly reason: string | null;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: { status: number; reason?: string | null; retryable?: boolean; cause?: unknown },
  ) {
    super(redactApiKey(message), { cause: options.cause });
    this.name = 'YouTubeApiError';
    this.status = options.status;
    this.reason = options.reason ?? null;
    this.retryable = options.retryable ?? false;
  }
}

export class QuotaExceededError extends YouTubeApiError {
  readonly source: 'ledger' | 'api';
  readonly used?: number;
  readonly limit?: number;

  constructor(
    message: string,
    options: { source: 'ledger' | 'api'; used?: number; limit?: number; status?: number; reason?: string },
  ) {
    super(message, {
      status: options.status ?? 429,
      reason: options.reason ?? 'quotaExceeded',
      retryable: false,
    });
    this.name = 'QuotaExceededError';
    this.source = options.source;
    this.used = options.used;
    this.limit = options.limit;
  }
}

export class ChannelNotFoundError extends Error {
  readonly input: string;

  constructor(input: string, message?: string) {
    super(redactApiKey(message ?? `YouTube channel not found for input: ${input}`));
    this.name = 'ChannelNotFoundError';
    this.input = input;
  }
}

export class InvalidChannelInputError extends Error {
  readonly input: string;

  constructor(input: string, message?: string) {
    super(redactApiKey(message ?? `Unsupported YouTube channel input: ${input}`));
    this.name = 'InvalidChannelInputError';
    this.input = input;
  }
}
