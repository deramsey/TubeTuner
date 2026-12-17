# TT-G11 — D1 Row-Write Reduction Report

> Measured against Miniflare/workerd D1 `meta.rows_written` via `worker/ingest/d1-writes.worker-test.ts` (all 5 migrations applied).
> **D1 Free plan limit:** 100,000 rows written / day · 5,000,000 rows read / day.

---

## 1. Root Cause

The `videos` table maintains 4 B-tree structures per row (`videos` table + `sqlite_autoindex_videos_1` PK + `idx_videos_channel_eligible` + `idx_videos_checked`). Previously:

- `upsertVideos()` used an unconditional `ON CONFLICT(id) DO UPDATE SET ..., last_checked_at = excluded.last_checked_at`. Every re-seen video paid **3 row writes** even when no metadata changed (1 table row + index rewrite on `idx_videos_checked`).
- Incremental ticks only broke on `isKnown && publishedAt <= last_ingested_at`; already-known videos with `publishedAt > last_ingested_at` (or `NULL`) were still re-fetched and re-upserted.
- `recomputeChannelStatus()` ran `UPDATE channels` unconditionally even when `eligible_count` and `status` were unchanged.
- In production, the initial `786` videos measured `4,960` writes (~6.3/video) because retries/overlapping backfills combined initial `INSERT`s (`4/video`) with unconditional `UPDATE`s (`3/video`).

---

## 2. Changes Made

1. **Conditional `upsertVideos()` (`worker/ingest/db.ts`):** Added a `WHERE` guard on `ON CONFLICT(id) DO UPDATE` using `IS NOT` comparisons across `title`, `thumbnail_url`, `duration_sec`, `published_at`, `eligible`, `exclude_reason`, `last_checked_at` (gated), and `report_count` (when resetting reports). Unchanged rows produce **0** D1 row writes.
2. **7-day `last_checked_at` refresh gate (`worker/ingest/config.ts`, `db.ts`):** Configurable via `VIDEO_TOUCH_MIN_AGE_DAYS` (default `7`). Normal ingest only updates `last_checked_at` when an existing row is at least 7 days old (preserving plenty of margin before the 25-day revalidate / 30-day delete rule). `refreshTick()` and `manual_refresh` flagged-video rechecks pass `forceTouchCheckedAt: true` so revalidated rows always stamp `now`.
3. **Incremental ticks write only NEW videos (`worker/ingest/ingest.ts`):** Skips all `isKnown` video IDs before calling `videos.list` or `upsertVideos()`, saving both YouTube quota units and D1 writes.
4. **Skip redundant channel updates (`worker/ingest/db.ts`):** `recomputeChannelStatus()` returns early without `UPDATE` when `eligible_count` and `status` are unchanged.
5. **Quota & ingest_log:** `D1QuotaLedger` remains atomic (1 write/call on the single daily row), and `ingest_log` writes 1 row per channel tick (2 index+table writes, ~288/day) to keep admin observability intact.

---

## 3. Measured `meta.rows_written` (Before vs After)

| Scenario (50-video page = 1 batch) | Before | After | Reduction |
|---|---:|---:|---:|
| Initial insert of 50 new videos | 200 (4.0/vid) | 200 (4.0/vid) | — (new rows) |
| Re-ingest 50 unchanged videos (within 7d) | 150 (3.0/vid) | **0** | **−100%** |
| Re-ingest 50 videos, 1 title edited (within 7d) | 150 | **3** | **−98%** |
| Re-ingest 50 unchanged videos (9d later, >7d) | 150 | 150 | refreshes `last_checked_at` |
| Full 5-page backfill re-run (250 unchanged, <7d) | ~750 | **~0** video writes | **−100%** |
| Incremental tick — 0 new videos (all tables) | ~155+ | **5** (`videos: 0`, `quota_ledger: 1`, `channels: 2`, `ingest_log: 2`) | **−97%** |
| Incremental tick — 2 new + 48 known (all tables) | ~165+ | **16** (`videos: 8`, `quota_ledger: 4`, `channels: 2`, `ingest_log: 2`) | **−90%** |

---

## 4. Daily D1 Free-Plan Budget Projection (100,000 writes/day)

| Phase | 75 channels (launch) | 250 channels (scale target) |
|---|---:|---:|
| **Steady-state incremental** (~1 new video/ch/day, 144 ticks/day) | `~1,020` writes/day (1.0%) | `~1,720` writes/day (1.7%) |
| **Steady-state 30-day refresh** (`3` writes/revalidated video) | `37.5k / 30 × 3 ≈ 3,750` writes/day (3.8%) | `125k / 30 × 3 ≈ 12,500` writes/day (12.5%) |
| **Total steady state** | **~4,800 writes/day (4.8%)** | **~14,200 writes/day (14.2%)** |
| **One-time initial backfill** (500 videos/ch × 4 writes/vid) | `150,000` total | `500,000` total |

> **Day-1 backfill note:** At default `INGEST_MAX_PAGES_PER_TICK=5` (250 new videos/tick × 4 writes = 1,000 video writes/tick), 144 ticks/day can write up to `~144,000` rows/day on day 1 before every channel finishes backfilling. Setting `INGEST_MAX_PAGES_PER_TICK=3` (150 new videos/tick) during initial backfill caps day-1 writes at **`~86,400` writes/day** (safely under 100k/day), finishing 75 channels in ~41 hours (or keeping `5` and spreading day-1 across 2 UTC days).

---

## 5. `idx_videos_checked` Index Analysis

- `idx_videos_checked ON videos(last_checked_at)` is defined in `migrations/0001_init.sql`.
- **Cost:** `+1` row write per new video `INSERT` (25% of insert writes), and `+2` row writes when `last_checked_at` changes. With the 7-day gate + conditional `WHERE`, unchanged videos now pay **0** index writes.
- **Decision (additive-only migrations):** Because `DROP INDEX` is non-additive, we did **not** drop `idx_videos_checked` in this change. If a future massive backfill (e.g. 250 channels) needs to shave 25% off initial-insert writes (`4 → 3` writes/video), `DROP INDEX idx_videos_checked` is a safe one-line follow-up: `refreshTick()` runs only once per day (`03:30 UTC`), and scanning 125k rows once/day uses just 2.5% of D1 Free's 5,000,000 reads/day allowance.
