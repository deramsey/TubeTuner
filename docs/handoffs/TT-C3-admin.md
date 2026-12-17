# TT-C3 admin and ingest handoff

The Codex branch serves the admin API and playback reports. Admin uses a signed 12-hour host-only cookie and verifies the request Origin on mutations. Resolve a channel before saving it. A successful preview is stored in D1 for 15 minutes. Preview calls use the Gemini YouTube client and its D1 quota ledger.

`GET /api/admin/channels` returns an `AdminChannel[]`. Genre endpoints return `Genre[]` for GET and a `Genre` for POST or PATCH. PATCH accepts the slug in the path or body. Channel create and patch return an `AdminChannel`. `GET /api/admin/ingest` returns `{ log, quota: { day, used, limit }, flaggedVideos }`, with `day` in Pacific time.

TT-G3 and TT-G5 own the ingest and recheck execution. `POST /api/admin/channels/:id/refresh` returns 202 after inserting a deduplicated row into `channel_refresh_requests(channel_id, requested_at)`. The consumer should prioritize the oldest queued enabled channel, apply the same YouTube quota ledger as scheduled ingestion, and remove the entry once the relevant work completes. Ingest can use `videos.report_count > 0` to find reports and reset counts after a successful recheck. The Worker entry still needs the ingest and refresh handlers connected to their two configured crons.

Admin data changes increment `lineup_revision` in the same D1 transaction. Public response cache keys use that value, so an admin edit takes effect on the next Worker request across cache locations. The 300/60/30-second edge TTLs remain in place. Ingest can use the same revision update when a change needs to appear ahead of the ordinary TTL.

Schedule prewarming uses the separate `0 20 * * *` trigger and loopback service calls to split catalog work. KV is the read-through schedule cache and D1's unique snapshot key resolves concurrent cold generation. Local integration tests exercise a wide guide through loopback RPC. Production Free-plan CPU under the full launch catalog still needs the project soak.

Cloudflare confirms the MVP limits of 10 ms CPU for each Free Worker invocation, 100,000 HTTP requests per day, five cron triggers, 1,000 KV writes per day, 50 D1 queries per invocation, and 500 MB per Free D1 database. The Workers limits also distinguish 50 external subrequests from 1,000 internal subrequests. The current D1 limits count each `db.batch()` call once against the invocation budget. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
