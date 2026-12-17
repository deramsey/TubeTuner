import { QuotaExceededError } from './errors';

export const DEFAULT_DAILY_QUOTA_STOP = 8_000;

/** YouTube Data API v3 unit costs (MVP.md §5.1). Never use search.list. */
export const QUOTA_COSTS = {
  channelsList: 1,
  playlistItemsList: 1,
  videosList: 1,
} as const;

const PACIFIC_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Returns YYYY-MM-DD in America/Los_Angeles (YouTube quota resets at midnight Pacific). */
export function pacificDateString(now: Date = new Date()): string {
  return PACIFIC_DATE_FORMATTER.format(now);
}

export interface QuotaLedger {
  readonly limit: number;
  getUsed(day?: string): Promise<number>;
  getRemaining(day?: string): Promise<number>;
  /**
   * Atomically reserves `units` for the given Pacific day.
   * Throws QuotaExceededError if `used + units > limit`.
   */
  reserve(units: number, day?: string): Promise<number>;
}

export class MemoryQuotaLedger implements QuotaLedger {
  readonly limit: number;
  private readonly usage = new Map<string, number>();

  constructor(limit: number = DEFAULT_DAILY_QUOTA_STOP, initial?: Record<string, number>) {
    this.limit = limit;
    if (initial) {
      for (const [day, units] of Object.entries(initial)) {
        this.usage.set(day, units);
      }
    }
  }

  async getUsed(day: string = pacificDateString()): Promise<number> {
    return this.usage.get(day) ?? 0;
  }

  async getRemaining(day: string = pacificDateString()): Promise<number> {
    const used = await this.getUsed(day);
    return Math.max(0, this.limit - used);
  }

  async reserve(units: number, day: string = pacificDateString()): Promise<number> {
    if (units < 0) throw new RangeError('Quota units cannot be negative');
    const used = await this.getUsed(day);
    if (units === 0) return used;
    if (used + units > this.limit) {
      throw new QuotaExceededError(
        `Daily quota hard stop reached for ${day}: ${used}/${this.limit} used, requested ${units}`,
        { source: 'ledger', used, limit: this.limit },
      );
    }
    const next = used + units;
    this.usage.set(day, next);
    return next;
  }
}

export class D1QuotaLedger implements QuotaLedger {
  readonly limit: number;
  private readonly db: D1Database;

  constructor(db: D1Database, limit: number = DEFAULT_DAILY_QUOTA_STOP) {
    this.db = db;
    this.limit = limit;
  }

  async getUsed(day: string = pacificDateString()): Promise<number> {
    const row = await this.db
      .prepare('SELECT units FROM quota_ledger WHERE day = ?')
      .bind(day)
      .first<{ units: number }>();
    return row?.units ?? 0;
  }

  async getRemaining(day: string = pacificDateString()): Promise<number> {
    const used = await this.getUsed(day);
    return Math.max(0, this.limit - used);
  }

  async reserve(units: number, day: string = pacificDateString()): Promise<number> {
    if (units < 0) throw new RangeError('Quota units cannot be negative');
    if (units === 0) return this.getUsed(day);

    // Single D1 batch ensures the row exists, conditionally increments only within limit, and reads the new total.
    const results = await this.db.batch<{ units: number }>([
      this.db
        .prepare('INSERT INTO quota_ledger (day, units) VALUES (?, 0) ON CONFLICT(day) DO NOTHING')
        .bind(day),
      this.db
        .prepare('UPDATE quota_ledger SET units = units + ? WHERE day = ? AND units + ? <= ?')
        .bind(units, day, units, this.limit),
      this.db.prepare('SELECT units FROM quota_ledger WHERE day = ?').bind(day),
    ]);

    const updateResult = results[1];
    const currentUnits = results[2]?.results?.[0]?.units ?? 0;

    if (!updateResult || updateResult.meta.changes !== 1) {
      throw new QuotaExceededError(
        `Daily quota hard stop reached for ${day}: ${currentUnits}/${this.limit} used, requested ${units}`,
        { source: 'ledger', used: currentUnits, limit: this.limit },
      );
    }

    return currentUnits;
  }
}
