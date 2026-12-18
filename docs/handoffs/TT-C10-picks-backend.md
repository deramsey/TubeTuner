# TT-C10 Picks backend

Picks use standalone D1 tables and channel numbers 9001–9099. Number 9000 is reserved. The current UTC date, enabled state, and availability of at least one recently validated video determine public visibility. A list replacement restarts the shared loop at the time of the save. The existing nightly refresh revalidates Picks with the shared YouTube quota ledger.

## Admin API

All paths are relative to `/api/admin/picks`. Requests require an admin session. Mutations also require a same-origin request.

| Method and relative path | Body | Success |
| --- | --- | --- |
| GET `/` | | 200 with `PicksAdminChannel[]` sorted by channel number |
| POST `/` | `{name, color, icon, number?, enabled?, starts_on?, ends_on?}` | 201 with `PicksAdminChannel` |
| GET `/:id` | | 200 with `PicksAdminChannel` |
| PATCH `/:id` | Any subset of POST fields | 200 with `PicksAdminChannel` |
| DELETE `/:id` | | 204 |
| PUT `/:id/videos` | `{videos: string[] | string}` with at most 100 entries | 200 with `{channel, applied, results}` |

A `PicksAdminChannel` has `id`, `number`, `name`, `color`, `icon`, `enabled`, `starts_on`, `ends_on`, `loop_epoch`, `created_at`, `updated_at`, `active`, and `videos`. Dates are inclusive UTC calendar dates formatted as `YYYY-MM-DD`. Pass `null` to clear a date. Timestamp fields are epoch milliseconds. A missing number is assigned the lowest free number, and omitted `enabled` defaults to true.

Each stored video has `position`, `videoId`, `title`, `durationSec`, `thumbnailUrl`, `creatorChannelId`, `creatorTitle`, `embeddable`, `checkedAt`, and `reason`. Position starts at 1. `checkedAt` is epoch milliseconds. Metadata fields and `reason` can be null.

Replacement results preserve the input order. Each entry has `{input, videoId?, ok, reason?}`. Reasons include `invalid_url`, `duplicate`, `not_found`, `not_embeddable`, `live`, `private`, and `duration_unknown`. Stored metadata may also carry `metadata_expired`. An empty list intentionally clears the channel. If all supplied entries are rejected, the API returns `applied: false` and preserves the current loop. Mixed submissions apply the valid entries in their supplied order. A quota or upstream error preserves the loop. HTTP errors use `{error: {code, message}}`.

## Public API

Lineup returns `kind: 'picks'` with `color` and `icon`. Picks have no genre membership. Guide, schedule, and now use the existing slot shape, including `creator: {channelId, title}` for the video's source creator. The source creator may be outside the CouchWave lineup. Picks use the stored video durations and an epoch-anchored loop, with no schedule snapshots. The public cache changes on a lineup revision and at UTC midnight.
