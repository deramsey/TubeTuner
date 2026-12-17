import { describe, expect, it } from 'vitest';
import { QuotaExceededError } from './errors';
import { D1QuotaLedger, MemoryQuotaLedger, pacificDateString } from './quota';

describe('pacificDateString', () => {
  it('formats dates in America/Los_Angeles across UTC midnight', () => {
    // 2026-12-17T07:59:59Z is 2026-12-16 23:59:59 PST (UTC-8)
    expect(pacificDateString(new Date('2026-12-17T07:59:59Z'))).toBe('2026-12-16');
    // 2026-12-17T08:00:00Z is 2026-12-17 00:00:00 PST
    expect(pacificDateString(new Date('2026-12-17T08:00:00Z'))).toBe('2026-12-17');
    // 2026-07-01T06:59:59Z is 2026-06-30 23:59:59 PDT (UTC-7)
    expect(pacificDateString(new Date('2026-07-01T06:59:59Z'))).toBe('2026-06-30');
    expect(pacificDateString(new Date('2026-07-01T07:00:00Z'))).toBe('2026-07-01');
  });
});

describe('MemoryQuotaLedger', () => {
  it('tracks usage per day and enforces the hard stop', async () => {
    const ledger = new MemoryQuotaLedger(10);
    expect(await ledger.getUsed('2026-12-17')).toBe(0);
    expect(await ledger.getRemaining('2026-12-17')).toBe(10);

    expect(await ledger.reserve(4, '2026-12-17')).toBe(4);
    expect(await ledger.reserve(6, '2026-12-17')).toBe(10);
    expect(await ledger.getRemaining('2026-12-17')).toBe(0);

    await expect(ledger.reserve(1, '2026-12-17')).rejects.toThrow(QuotaExceededError);
    expect(await ledger.getUsed('2026-12-17')).toBe(10);

    // Next day is independent
    expect(await ledger.reserve(5, '2026-12-18')).toBe(5);
  });

  it('rejects negative unit reservations', async () => {
    const ledger = new MemoryQuotaLedger(10);
    await expect(ledger.reserve(-1, '2026-12-17')).rejects.toThrow(RangeError);
  });
});

describe('D1QuotaLedger', () => {
  function createMockD1(initialUnits = 0): D1Database {
    const store = new Map<string, number>();
    if (initialUnits > 0) store.set('2026-12-17', initialUnits);

    const makeStmt = (sql: string, bound: unknown[] = []) => ({
      sql,
      bound,
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T>() {
        const day = String(bound[0]);
        const val = store.get(day);
        return (val === undefined ? null : { units: val }) as T | null;
      },
    });

    return {
      prepare(sql: string) {
        return makeStmt(sql);
      },
      async batch(stmts: Array<{ sql: string; bound: unknown[] }>) {
        const results = [];
        for (const stmt of stmts) {
          if (stmt.sql.startsWith('INSERT INTO quota_ledger')) {
            const day = String(stmt.bound[0]);
            if (!store.has(day)) store.set(day, 0);
            results.push({ success: true, results: [], meta: { changes: 0 } });
          } else if (stmt.sql.startsWith('UPDATE quota_ledger')) {
            const units = Number(stmt.bound[0]);
            const day = String(stmt.bound[1]);
            const limit = Number(stmt.bound[3]);
            const cur = store.get(day) ?? 0;
            if (cur + units <= limit) {
              store.set(day, cur + units);
              results.push({ success: true, results: [], meta: { changes: 1 } });
            } else {
              results.push({ success: true, results: [], meta: { changes: 0 } });
            }
          } else {
            const day = String(stmt.bound[0]);
            results.push({ success: true, results: [{ units: store.get(day) ?? 0 }], meta: { changes: 0 } });
          }
        }
        return results;
      },
    } as unknown as D1Database;
  }

  it('atomically reserves units and throws QuotaExceededError when over limit', async () => {
    const db = createMockD1(7_998);
    const ledger = new D1QuotaLedger(db, 8_000);

    expect(await ledger.getUsed('2026-12-17')).toBe(7_998);
    expect(await ledger.reserve(2, '2026-12-17')).toBe(8_000);
    await expect(ledger.reserve(1, '2026-12-17')).rejects.toThrow(QuotaExceededError);
    expect(await ledger.getUsed('2026-12-17')).toBe(8_000);
  });
});
