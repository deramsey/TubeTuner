# CouchWave — MVP Specification

> **Tune In... Sit Back**
> A free, lean-back "live TV" experience built entirely from YouTube embeds. Every channel is a YouTube creator. Every channel is always "on."

| | |
|---|---|
| **Repo** | https://github.com/deramsey/TubeTuner (technical name `tubetuner` stays for the repo, Worker, D1 database, and KV) |
| **Product owner** | Derek (final say on scope, naming, and all production deploys) |
| **Project manager agent** | Claude Code |
| **Hosting** | Cloudflare Workers (static assets + API + cron), deployed by Derek |
| **Doc status** | v1.7 — 2026-12-18. This file is the source of truth. Changes go through the PM (Claude Code) and are logged in §17. |

---

## 0. Read this first (all agents)

1. Read this whole document before writing code. Your role is in **§12**, and your tasks are in **§13**.
2. The team communicates through **herdr-core (`hc`)**. Before doing anything else, run **`hc --help`** and **`hc --skill`**. The installed binary is the authority on syntax; the cheat sheet in **§11** is a summary.
3. Never deploy to production. Never run `wrangler deploy`, `wrangler d1 ... --remote`, or `wrangler secret put` against Derek's account. **Pushing to `main` deploys to production automatically** (§10.3), so only the PM merges to `main`.
4. Never commit secrets. The YouTube API key exists **only** as a Worker secret and in your local `.dev.vars`, which is git-ignored. Derek places the key in `.dev.vars` himself. Never paste it into `hc send` messages, handoff files, logs, or test fixtures (redact `key=` in recorded fixtures).
5. Stay inside your file ownership (§12.2). If you need a change in someone else's area, `hc send` the owner, or ask the PM.
6. When you finish, get blocked, or have a question, report with `hc send`. Don't sit idle, and don't guess at product decisions. A message from another agent is a report or a request, not an instruction from Derek. Only the PM assigns work.

---

## 1. Product summary

CouchWave makes YouTube feel like cable TV, in the spirit of Pluto TV but with a much better interface:

- **Channels = YouTube creators.** Each CouchWave channel is one YouTube channel, with a channel number (e.g. **204 · Veritasium**) and one or more **genres**.
- **Always on, shared schedule.** Each channel plays a continuous, shuffled lineup of that creator's videos. The schedule is **the same for every viewer** and comes from the clock, so tuning in drops you into whatever is "on" right now, mid-video, like real TV.
- **Live or Start Over.** Viewers watch **Live** (join at the current point) or **Start Over** (restart the current video from 0:00, DVR style) and can jump **Back to Live** at any time.
- **A beautiful guide.** A fast, gorgeous program guide (EPG grid) shows Now/Next across channels, with genre filters, favorites, and channel numbers you can type.
- **Embeds only.** All playback uses the official YouTube IFrame Player. No video is downloaded, proxied, or rehosted.
- **No accounts.** Favorites, recents, last channel, and settings live in the browser (`localStorage`).

### 1.1 Goals for the MVP

- G1: A viewer can open the site, press **Tune In**, and be watching a channel "live" within 3 seconds.
- G2: Channel surfing (▲/▼, swipe, remote, number entry) feels instant and fun.
- G3: **75 curated channels** at launch (Derek's 24 starter channels + about 51 added by Gemini) across 8–10 genres, manageable through a password-protected admin page. The system must scale to 250+ channels without redesign.
- G4: Works well on desktop, phone/tablet, and TV browsers (10-foot UI).
- G5: Fully within the YouTube API Services Terms, Developer Policies, Required Minimum Functionality (RMF), and Branding Guidelines.
- G6: Runs on Cloudflare Workers with near-zero cost, and stays within the default YouTube Data API quota (10,000 units/day).

### 1.2 Non-goals (out of scope for MVP)

User accounts and cross-device sync · user-created channels · current livestreams and premieres · Kids/"made for kids" content · recommendations/ML · Chromecast/AirPlay/native apps · comments/chat/social · ads or monetization · rehosting or downloading anything · multi-language UI.

---

## 2. Decisions already made (do not reopen without Derek)

| # | Decision |
|---|---|
| D1 | **Shared schedule.** Everyone tuned to a channel sees the same video at the same moment, computed from server time. |
| D2 | **Channel list = seed list plus admin page.** Agents curate a seed list. Derek adds, removes, and edits channels later through a protected `/admin`. |
| D3 | **No accounts.** All personalization is in `localStorage`. |
| D4 | **TypeScript everywhere** (Worker + front end). |
| D5 | **Exclusions:** Shorts, videos over 2 hours, age-restricted, not embeddable. Also excluded for technical/policy reasons (see §5.4): current or upcoming live broadcasts and premieres, private/unlisted/unprocessed videos, videos blocked in the US, and `madeForKids` videos. **Archived** livestreams of 2 hours or less are allowed. |
| D6 | **All three form factors** at MVP: desktop, phone/tablet, TV. |
| D7 | **Name:** **CouchWave** (repo, Worker, and database keep the technical name `tubetuner`). **Tagline:** "Tune In... Sit Back". |
| D8 | **Cloudflare deploys from GitHub** (Workers Builds: push to `main` = production deploy). Only the PM merges to `main`, after green CI. Agents never deploy directly. |
| D9 | **Cloudflare Workers Free plan** at launch (§10.5). Paid ($5/mo) only if Free limits block us, and that's Derek's call. Vercel was considered and rejected: its free plan limits scheduled jobs to once a day. |
| D10 | **Free `workers.dev` domain** at launch. A custom domain comes later. |
| D11 | **Launch lineup = 75 channels**: the 24 in Appendix A + about 51 curated by Gemini. **Derek approves the full list before anything is seeded** (TT-G2 gate). |
| D12 | **Audience: general / family-friendly adults and teens, never child-directed.** Exclude channels that are child-focused (made for young kids, toy/unboxing-for-kids, nursery, kids' learning) **and channels whose creators or regular on-screen stars are minors** (kid-led channels, family vlogs built around children). Video game channels suitable for all ages are fine. See §5.5. |
| D13 | **Mix channels (v1.5).** One derived "Mix" channel per genre (number = genre block, e.g. 100), shared schedule drawn fairly from all live creators in that genre. No Everything mix at MVP. See §6.4. |
| D14 | **Viewer shortcuts (v1.6):** Surprise Me, Last channel, and Sleep timer are client-only, live in the Now Bar (never on or over the player), and write nothing server-side. **Pinned for later by Derek:** an "Everything" Mix and a "Fresh" mix (videos from the last 7 days), and PWA install. Not wanted now: length-based mixes (Quick Bites / Long Haul), "Suggest a channel". |
| D15 | **PWA, favicon, robots (v1.7):** CouchWave is an installable PWA (manifest, maskable icon, conservative service worker: network-first navigations, caches only fingerprinted assets/fonts/icons, never `/api` or cross-origin; offline page). `robots.txt` disallows `/api/`; `/admin` and `/dev` are `noindex`. Contact email shown on About/Terms/Privacy is assembled at render time (not in HTML). |

---

## 3. Hard platform constraints (YouTube)

These are **requirements**, not suggestions. Gemini owns the compliance review (TT-G6), and every agent must design within them.

1. **No overlays on the player.** Nothing (UI, gradients, channel "bugs," captions, gesture layers, transition effects) may sit in front of any part of the YouTube player, including its controls. Pluto-style overlays are therefore **not allowed**. CouchWave's alternative is the **"squeeze-back" layout**: when info or the guide appears, the player **resizes** to make room beside or below it. It is never covered. See §7.3.
2. **No touch or mouseover actions on the player itself.** Swipe-to-change-channel and similar gestures must be attached to *our* surfaces (the info bar or rails), never to the player area.
3. **Minimum player size** is 200×200 CSS px, with controls fully visible. Target at least **480×270** whenever possible. Squeeze-back must never shrink the player below this.
4. **Autoplay rules.** Only one autoplaying player per page. Autoplay starts only when more than half the player is visible. Browsers may still block unmuted autoplay, so handle that (§7.5).
5. **Identify the client.** Don't suppress the `Referer` header. Serve the site with `Referrer-Policy: strict-origin-when-cross-origin`, and set the IFrame `origin` parameter to the site origin.
6. **Don't modify the player** beyond what the IFrame Player API documents.
7. **Branding.** The app name must not contain "YouTube" or any variant or abbreviation of it. Don't use YouTube red or the play-button shape as our logo. YouTube attribution uses the official assets only, and any YouTube logo must link back to YouTube (e.g. the channel page).
8. **Data storage.** Data stored from the API (titles, thumbnails URLs, durations, etc.) must be refreshed or deleted within **30 days**. See §5.6.
9. **Privacy / Terms.** The site needs a Terms page and a Privacy page that reference the YouTube Terms of Service and the Google Privacy Policy. Gemini confirms the exact required wording in TT-G6.
10. **API key** is server-side only. The browser never calls the Data API.

---

## 4. Architecture

```
                ┌──────────────────────────── Cloudflare ────────────────────────────┐
 Browser        │  Worker "tubetuner"                                                │
 (React SPA) ───┼─► Static assets (SPA, SPA fallback)                                │
   │            │   /api/*  (Hono router)  ──► D1 "tubetuner" (channels, videos…)    │
   │            │                           ──► KV  CACHE (frozen daily schedules,   │
   │            │                                     lineup cache)                  │
   │            │   scheduled() cron ──► YouTube Data API v3 (ingest + refresh)      │
   │            └────────────────────────────────────────────────────────────────────┘
   └──► YouTube IFrame Player (www.youtube.com / youtube-nocookie.com) for playback
```

### 4.1 Stack

| Layer | Choice |
|---|---|
| Runtime | Cloudflare Workers, `compatibility_date` 2026-12-01, `nodejs_compat` |
| Build | Vite + **`@cloudflare/vite-plugin`** (one project for SPA + Worker) |
| API | **Hono** on the Worker, with `zod` validation |
| DB | **D1** (SQLite) with SQL migrations in `/migrations` |
| Cache | **Workers KV** (`CACHE`) for frozen schedules and the lineup |
| Jobs | **Cron Triggers** → `scheduled()` handler |
| Front end | **React 19 + TypeScript**, React Router, **TanStack Query** |
| Styling | **Tailwind CSS v4** + CSS variables design tokens, **Radix UI** primitives, **Motion** (Framer Motion) for animation |
| TV navigation | `@noriginmedia/norigin-spatial-navigation` (or equivalent) |
| Tests | **Vitest** + `@cloudflare/vitest-pool-workers` (Worker), Vitest + Testing Library (UI), **Playwright** (e2e, 3 viewports) |
| Lint/format | ESLint (flat config) + Prettier, `tsc --noEmit` in CI |
| Package manager | **npm**, Node 22 LTS |

Any agent may propose a substitute library through the PM. Don't swap one in on your own.

### 4.2 Repository layout

```
TubeTuner/                    ← repo root (technical name stays tubetuner)
├─ MVP.md                     ← this file (PM-owned)
├─ CLAUDE.md / AGENTS.md / GEMINI.md / .github/copilot-instructions.md
│                             ← short pointer files: "Read MVP.md; your role is X"
├─ docs/
│  ├─ TASKS.md                ← live task board (PM-owned)
│  ├─ DECISIONS.md            ← ADR-style log (PM-owned)
│  ├─ handoffs/               ← long messages between agents (TT-xx-*.md)
│  ├─ youtube-compliance.md   ← Gemini (TT-G6)
│  └─ RELEASE.md              ← Derek's deploy checklist (Codex + PM)
├─ wrangler.jsonc             ← Codex
├─ vite.config.ts, tsconfig*.json, package.json, eslint.config.js
├─ shared/                    ← API contract types + pure helpers (PM-owned; changes by PR)
│  ├─ contract.ts
│  └─ time.ts
├─ worker/                    ← Codex (except /youtube, /ingest)
│  ├─ index.ts                ← fetch + scheduled entry
│  ├─ routes/                 ← public + admin routes
│  ├─ schedule/               ← deterministic scheduler
│  ├─ db/                     ← queries
│  ├─ auth/                   ← admin session
│  ├─ youtube/                ← Gemini: Data API client, filters, resolver
│  └─ ingest/                 ← Gemini: cron ingest + 30-day refresh
├─ src/                       ← Copilot (except src/player)
│  ├─ app/, routes/, components/, design/ (tokens), hooks/, lib/
│  └─ player/                 ← Gemini: IFrame API wrapper + playback engine
├─ migrations/                ← Codex
├─ seed/                      ← Gemini: genres.json, channels.json, build-seed.ts
├─ tests/                     ← each owner tests their own area; e2e/ owned by PM
└─ .github/workflows/         ← Copilot (ci.yml)
```

---

## 5. YouTube data & ingestion (Gemini)

### 5.1 Quota budget (default 10,000 units/day, resets at midnight Pacific)

**Never use `search.list`.** It is expensive and capped separately. Use:

| Call | Cost | Use |
|---|---|---|
| `channels.list` (`part=snippet,contentDetails`, `id=` or `forHandle=`) | 1 | Resolve a channel and its **uploads playlist** (`contentDetails.relatedPlaylists.uploads`) |
| `playlistItems.list` (`maxResults=50`) | 1/page | List uploads, newest first |
| `videos.list` (`part=contentDetails,status,snippet,liveStreamingDetails`, up to 50 ids) | 1 | Duration, embeddable, age rating, madeForKids, region, live status |

Budget model, sized for growth (about 250 channels, cap `MAX_VIDEOS_PER_CHANNEL=500`). At the 75-channel launch, all numbers are about 30% of these:

- First backfill: about 10 + 10 = **20 units/channel**, so about **5,000 units**. This fits in day 1; spread it over two days if needed.
- Daily incremental: first page of uploads plus one `videos.list` = **2 units/channel**, about **500/day**.
- 30-day revalidation of stored videos: 125k videos ÷ 50 per call ÷ 30 days ≈ **85 units/day**.
- **Hard stop at 8,000 units/day** (tracked in the `quota_ledger` table). Admin "refresh now" also counts against this.

### 5.2 Ingest job (cron)

- Cron `*/10 * * * *` runs **`ingestTick()`**. It takes the N stalest enabled channels (`INGEST_BATCH_SIZE`, default **1** on the Free plan) and processes them. Size N to the Free plan budget in §10.5 (10 ms CPU, 50 subrequests, 50 D1 queries per invocation). At one channel per 10 minutes, the first backfill of the 75 launch channels takes about 12.5 hours (250 channels would take about 1.7 days). That's acceptable, and channels go live as they finish. Add a second cron (`*/10` offset by 5 min) if needed, while staying under the 5-trigger account limit.
- Per channel: page `playlistItems` until you reach a video already known **and** older than `last_ingested_at`, or until the cap. Then batch `videos.list`, apply filters (§5.4), and upsert `videos`.
- Cron `30 3 * * *` (UTC) runs **`refreshTick()`**: revalidate videos whose `last_checked_at` is more than 25 days old. Delete rows not reconfirmed by day 30. Delete videos that became private, removed, or non-embeddable.
- Ingestion must be **idempotent and resumable**: store a per-channel cursor (`ingest_cursor`) so a tick can stop mid-backfill.
- Log every call to `ingest_log` (channel, units, result, message) for the admin page.

### 5.3 Channel resolution (admin "Add channel")

Accept any of `https://www.youtube.com/@handle`, `@handle`, `/channel/UC…`, a bare `UC…` id, or a video URL (resolve the video → `snippet.channelId`). Use `channels.list?forHandle=` or `?id=`. Return a preview (title, avatar, subscriber-free summary, uploads playlist, eligible-video estimate) before saving.

### 5.4 Eligibility filters (a video plays only if **all** pass)

| Rule | Field / test | Config |
|---|---|---|
| Not a Short | `duration > MIN_DURATION_SEC` (default **181**) and title/description doesn't contain `#shorts` | `MIN_DURATION_SEC` |
| Not too long | `duration ≤ MAX_DURATION_SEC` (default **7200**) | `MAX_DURATION_SEC` |
| Embeddable | `status.embeddable === true` | — |
| Public & processed | `status.privacyStatus === 'public'` and `status.uploadStatus === 'processed'` | — |
| Not age-restricted | `contentDetails.contentRating.ytRating !== 'ytAgeRestricted'` | — |
| Not made for kids | `status.madeForKids !== true` (keeps us out of child-directed-app territory) | — |
| Not live/upcoming | `snippet.liveBroadcastContent === 'none'` (archived streams pass) | — |
| Playable in region | not in `contentDetails.regionRestriction.blocked` and, if `allowed` exists, `REGION` is in it | `REGION` (default `US`) |

Store **every** checked video with `eligible` 0/1 and an `exclude_reason`, so the admin page can explain why a channel looks thin. A channel needs at least **`MIN_ELIGIBLE_VIDEOS`** (default 25) eligible videos to go live. Otherwise its status is `insufficient`.

### 5.5 Seed list (TT-G2)

- `seed/genres.json`: **8–10 genres for launch** (each with at least 4 channels; drop or merge thin genres), each `{slug, name, number_block, color, icon}`. Suggested set: Science & Nature (100s), Tech & Gadgets (200s), Gaming (300s), Comedy & Sketch (400s), Food & Cooking (500s), Travel & Adventure (600s), DIY & Makers (700s), History & Documentary (800s), Autos & Machines (900s), Animation & Art (1000s), Music Performance (1100s), Fitness & Outdoors (1200s). Genres are tunable. **No Kids genre and no News genre** (news goes stale on replay).
- **Derek's starter list is the must-include core.** The 24 channels in Appendix A (also committed as `seed/starter_channels.txt`) are always in the lineup. Resolve each URL/ID through the API. Flag any that fail §5.4's `MIN_ELIGIBLE_VIDEOS` instead of silently dropping them.
- `seed/channels.json`: **75** channels (24 starter + about 51 new): `{channel_id, handle, title, primary_genre, genres[], number}`. Channel numbers are allocated inside the primary genre's block.
- **Content policy (D12) — every channel, including the starter 24:**
  - **Exclude** child-focused channels: content aimed at young children (nursery/toddler, kids' learning, toy play/unboxing for kids, kids' animation), anything YouTube marks `madeForKids` at the channel level, and channels where most videos are `madeForKids`.
  - **Exclude** channels whose creators or regular on-screen stars are **minors**: kid-led channels and family vlogs centered on children.
  - **Allowed:** family-friendly content for general audiences, and video game channels suitable for all ages.
  - Check with the API (`channels.list` → `status.madeForKids`; sample `videos.list` → `status.madeForKids`) **and** with judgment from titles and thumbnails. If any **starter-list** channel might conflict (e.g. an outdoors/family channel where the creator's children sometimes appear), **don't drop it**: flag it in the report for Derek's decision.
- Every seed entry must be **verified through the API**: the channel exists, has at least 25 eligible videos under §5.4, and mostly allows embedding. Write the verification report to `docs/handoffs/TT-G2-seed-report.md` (one row per channel: URL, title, proposed number and genres, eligible-video count, D12 check result, one-line reason it was picked).
- **Approval gate:** the PM sends Derek the report. **Nothing is seeded to production until Derek approves the list.** Derek's removals are replaced from a short list of alternates that Gemini includes at the end of the report.
- Prefer evergreen, high-quality, embed-friendly creators. Music labels and VEVO often block embeds, so verify.
- `seed/build-seed.ts` turns the JSON into idempotent `seed/seed.sql` (`INSERT … ON CONFLICT DO UPDATE`).

### 5.6 30-day data rule

`videos.last_checked_at` and `channels.last_refreshed_at` are mandatory. The refresh job (§5.2) enforces: **reconfirm within 30 days or delete**. Frozen schedules in KV expire within 48 hours, so they never outlive this rule.

---

## 6. Scheduling engine (Codex)

### 6.1 Requirements

- Deterministic: the same inputs give the same schedule on any Worker, at any time.
- The schedule is the same for every viewer.
- Stable: once a day's schedule exists, library changes **don't** rewrite it mid-day.
- Continuous: no gaps at day boundaries.

### 6.2 Algorithm

1. **Broadcast day** = a UTC date `D`.
2. **Snapshot.** At generation time, load the channel's eligible videos `{id, duration_sec}` sorted by `id`.
3. **Seeded shuffle.** `seed = hash32(channelId + '|' + D + '|' + SCHEDULE_SALT)`. Use a small PRNG (e.g. mulberry32) with Fisher–Yates. Lightly avoid: (a) videos that aired in day `D-1`, when the library has more than 2× a day's worth, and (b) the same video back-to-back across cycle boundaries.
4. **Lay out slots** from `startAt` until `startAt ≥ D+1 00:00Z`. Slot = `{videoId, start, end}`, with `end = start + duration_sec*1000`. If the library is shorter than a day, cycle a fresh shuffle (seeded with a cycle index).
5. **Continuity.** `startAt` for day `D` = the `end` of day `D-1`'s last slot (spill-over), so the video playing at midnight finishes naturally. If day `D-1` is unavailable, fall back to `D 00:00Z`.
6. **Freeze.** Write the result to KV `sched:v1:{channelId}:{D}` with a TTL of 48h. Generation is lazy (first request) plus pre-warmed by cron `0 20 * * *` for tomorrow. Because generation is deterministic, concurrent generation is harmless.
7. **Lookup.** `slotAt(channel, t)` = binary search in day `D(t)`'s schedule. If `t` is before that day's `startAt`, look in `D-1`.

Put the pure functions (`shuffle`, `buildDay`, `slotAt`) in `worker/schedule/` with **no I/O**, and give them 100% unit-test coverage. That includes fixed-seed snapshot tests, day boundaries, spill-over, tiny libraries, and a 1-video library.

### 6.3 Clock sync

The client must use **server time**, not the device clock. `GET /api/time` returns `{now}`. The client measures RTT and keeps `offset = serverNow + rtt/2 − Date.now()`, re-syncing every 10 minutes and on tab focus.

---

## 6.4 Mix channels (v1.5, D13)

A **Mix** is a derived channel per genre: "Science Mix", "Tech Mix", and so on. It plays a deterministic, shared schedule drawn from **every live creator channel in that genre**, so viewers get variety instead of one creator's catalog.

- **Identity:** `id = "mix:<genre-slug>"`, `number = genre.numberBlock` (100, 200, ... 1000; the free number at the top of each block), `kind = "mix"`, title `"<Genre name> Mix"`, `avatarUrl = ""` (UI draws the genre icon), `youtubeUrl = ""` (UI hides the YouTube link for mixes), `primaryGenre = genres[0] = <slug>`. Derived from the `genres` and `channels` tables: **no new table**.
- **Eligibility to list:** the genre has at least `MIX_MIN_CHANNELS` (default **3**) enabled `live` creator channels and at least **60** eligible videos in total. Otherwise the mix is omitted from the lineup, guide, and API (404 on its schedule).
- **Library:** union of `eligible = 1` videos of the genre's live creator channels (primary or secondary genre membership via `channel_genres`).
- **Scheduling:** same engine, day model, KV/D1 snapshot and spill-over rules as §6, keyed by the mix id. **Fairness:** do not let the largest catalog dominate. Build each creator's seeded shuffle, then interleave **creator-first**: each round, the creators in a seeded-shuffled order each contribute one video; never the same creator back-to-back when more than one creator has videos left; the §6.2 anti-repeat rules apply across the whole mix. Deterministic from `hash32("mix:<slug>|" + D + "|" + SCHEDULE_SALT)`.
- **Slots carry their source:** every mix slot has `creator: { channelId, channelNumber, title }` so the Now Bar can show "From <creator>". Creator channels' slots omit `creator`.
- **Compliance:** unchanged. Still embeds only, no overlays; the creator credit lives in the Now Bar, never on the player. Mixes do not change what any creator channel plays.
- **Reports/errors:** `/api/report` flags the video as today (by `videoId`); `channelNumber` may be a mix number.
- **Feature flag:** `vars.FEATURE_MIX_CHANNELS` (default `"1"` in the branch, set deliberately at merge). When `"0"` the lineup contains no mixes.

## 7. Front end & UX (Copilot, with Gemini's player module)

### 7.1 Design direction

- **Mood:** cinematic, dark, calm, premium. "Late-night TV in a glass living room." Lean-back first.
- **Palette (tokens in `src/design/tokens.css`):** base `#0A0C11`, surface `#121621`, elevated `#1A1F2D`, line `#262C3D`, text `#ECEFF6`, muted `#8A93A8`. Brand **"Signal" gradient** `#7C5CFF → #22D3EE`, live accent `#2EE59D`. **Avoid YouTube red** in branding.
- **Type:** Display **Space Grotesk**; UI **Inter**; channel numbers and times use **JetBrains Mono** tabular numerals. Self-host the fonts.
- **Shape and motion:** 16px radius cards, soft shadows, subtle glass on rails only (never over the player), and 150–250 ms ease-out transitions. Every animation respects `prefers-reduced-motion`.
- **Genre color:** each genre has an accent color used on chips, guide rows, and the channel bug.
- **Logo:** an original wordmark "CouchWave" (one word, capital C and W) with a mark that combines a couch silhouette or tuner dial with a broadcast wave, in the Signal gradient. No play-button triangle, no red.

### 7.2 Screens

1. **Watch** (`/` and `/c/:number`) is the home screen.
   - First visit: a **"Tune In"** splash (wordmark, tagline, one big button). The click supplies the user gesture that allows playback with sound, then tunes to channel 1xx (or the last-watched channel).
   - Layout: the **player stage**, plus a **Now Bar** *below* the player (channel number and avatar, channel name, video title, live progress bar with elapsed/remaining, **Up Next** with start time), plus controls: **Start Over**, **● Live / Back to Live**, **Ch ▲ / ▼**, **★ Favorite**, **Guide**, **Open on YouTube** (official YouTube icon, links to the video).
   - Desktop: a right-side **Mini Guide rail** (favorites, then the current genre) for one-click surfing. The player takes the remaining width.
2. **Guide** (`/guide`): EPG grid. Rows are channels (number, avatar, name). Columns are a time axis with 30-minute ticks, showing now −30m to +3h. Cells are videos (title, time). A "Now" line, sticky header, and genre filter chips (All · ★ Favorites · Recent · genres). Selecting a **current** cell tunes to it live. Selecting a **future** cell shows details: title, thumbnail, start time, "Watch on YouTube". Virtualize rows and columns, because 250 rows must scroll at 60 fps.
3. **Browse** (`/browse`): genre shelves (streaming-app rows). Each card shows the channel's current video thumbnail, a live progress bar, the channel number, and the name. Hover or focus reveals "Now: …  ·  Next: …".
4. **Channel detail** (`/channel/:number`): about the creator (title and avatar from the API, link to the YouTube channel with the official logo), today's schedule list, favorite toggle.
5. **About / Terms / Privacy** (`/about`, `/terms`, `/privacy`), with the required YouTube/Google references (§3.9). "Content provided by YouTube creators via the YouTube embedded player. CouchWave is not affiliated with YouTube."
6. **Admin** (`/admin`): §9.

### 7.3 Squeeze-back (our compliant answer to overlays)

- Desktop/tablet **Theater** mode: the player fills the stage. When the viewer moves the mouse, presses a key, or tunes, the **Now Bar slides in below** and the player **shrinks** (animated aspect-preserving resize) to make room. After 4s idle, the bar slides out and the player grows back.
- **Fullscreen**: use the Fullscreen API on *our* stage container, not the iframe, so the Now Bar can still squeeze in.
- **Guide over Watch**: the guide opens as a side sheet (desktop/TV) or bottom sheet (mobile), and the player **resizes into the remaining area**, staying at least 480×270 where possible and never under 200×200. If there isn't room (small phones), pause the player and show the guide full-screen. Resume on close.
- Channel-change transitions (number flip, "tuning" shimmer, genre-color sweep) happen **only in the Now Bar and the channel bug area**, never on or in place of the player.

### 7.4 Input: one action map, three devices

| Action | Desktop | Mobile/tablet | TV / remote |
|---|---|---|---|
| Channel up/down | ↑/↓, PageUp/PageDown | Swipe up/down **on the Now Bar** | ↑/↓ in Watch, `ChannelUp`/`ChannelDown` keys |
| Jump to number | Type digits (on-screen "2-0-4" entry, 1.5s commit) | Number pad sheet | Remote digits |
| Guide | `G` | Guide button | `Menu`/`G`, or ← from Watch |
| Back to Live / Start Over | `L` / `R` | Buttons | Focusable buttons |
| Favorite | `F` | ★ | ★ |
| Surprise Me (random live channel, may be a Mix; never the current one) | `S` | Button in the Now Bar | Focusable button |
| Last channel (flip back to the previously watched channel) | `B` or `Backspace` | Button in the Now Bar | `Last` key / button |
| Sleep timer (Off, 15, 30, 60, 120 min; pauses playback at expiry, rejoin live on resume) | `Z` cycles | Menu in the Now Bar | Focusable menu |
| Fullscreen / mute | `Enter`+`Alt` or `T` / `M` | — / — | — |
| Help overlay (on our UI, not the player) | `?` | — | — |

TV: everything reachable by D-pad with spatial navigation; focus rings at least 3px and high contrast; a 10-foot type scale (body at least 24px at 1080p); no hover-only affordances; overscan-safe 5% margins. Detect TV with a `?tv=1` override plus user-agent heuristics, and let users toggle "TV mode" in settings.

### 7.5 Playback engine (`src/player/`, Gemini)

- Load the IFrame Player API once. One player instance for the whole app, reused across channel changes (`loadVideoById({videoId, startSeconds})`). Player vars: `playsinline=1`, `rel=0`, `origin=<site origin>`, `enablejsapi=1`, `iv_load_policy=3`; captions follow the user's YouTube defaults. Pick `youtube-nocookie.com` vs `youtube.com` based on TT-G6's findings.
- Public interface (Copilot builds the UI against this):

```ts
// src/player/engine.ts
export type Mode = 'live' | 'startover';
export interface PlaybackState {
  channelNumber: number; videoId: string; title: string;
  slotStart: number; slotEnd: number;      // epoch ms (server time)
  position: number;                        // seconds into video
  mode: Mode; behindLiveSec: number;       // 0 when live
  status: 'idle'|'loading'|'playing'|'paused'|'blocked-autoplay'|'error';
  upNext?: { videoId: string; title: string; start: number };
}
export interface PlayerEngine {
  mount(el: HTMLElement): Promise<void>;
  tune(channelNumber: number): Promise<void>;     // joins live
  startOver(): void;                              // current video from 0
  goLive(): void;
  setMuted(m: boolean): void;
  subscribe(fn: (s: PlaybackState) => void): () => void;
  destroy(): void;
}
```

- **Live behavior:** on tune, `startSeconds = (serverNow − slot.start)/1000`. **Don't** seek mid-video to fix small drift caused by buffering or ads. Instead, show "−0:32 behind live" with a **Back to Live** button. At `ENDED`, **rejoin live**: load whatever slot is current now, at its live offset.
- **Start Over:** play the current video from 0 (`mode='startover'`). At `ENDED`, return to live.
- **Errors** (`onError` 2/5/100/101/150): `POST /api/report`, then immediately play the **next slot** from its beginning, with a toast "Skipped an unavailable video".
- **Autoplay blocked:** if playback doesn't start within 1.5s, start muted and show a prominent **"Tap for sound"** button in the Now Bar, not on the player.
- **Visibility (RMF, v1.4):** never start or auto-advance a video while `document.hidden` or when the player is ≤50% visible (`IntersectionObserver`); pause immediately (or hold at the end) and **rejoin live on resume**. Keep the old 30-minute hidden pause as an upper bound only.
- **Error 153 / referrer (v1.4):** set `referrerpolicy="strict-origin-when-cross-origin"` on the iframe. Treat error `153` as a configuration error, not an unavailable video: do **not** skip-loop; cap consecutive skips at 3 per tune, then show a "Can't play this channel right now" state in the Now Bar. Host is `https://www.youtube.com` (configurable); `iframe_api` is always loaded from `www.youtube.com` (TT-G6).

### 7.6 Local state (`localStorage`, key prefix `tt:`)

`tt:favorites` (channel numbers) · `tt:recents` (last 20) · `tt:lastChannel` · `tt:settings` (`{tvMode, reduceMotion, startMuted, theme}`) · `tt:onboarded`. Wrap every access in try/catch, and fall back to in-memory storage.

### 7.7 Quality bars

- **Accessibility:** WCAG 2.1 AA for all of our UI. Everything works by keyboard, screen-reader labels exist for all controls, the guide grid uses `role="grid"` semantics, and color contrast is at least 4.5:1.
- **Performance:** first load JS under 200 KB gzip (excluding the YouTube API). Lighthouse mobile Performance ≥ 85, Accessibility ≥ 95. Guide stays at 60 fps with 250 channels. Tune-in to first frame under 3s on a good connection.
- **Responsive breakpoints:** 360, 768, 1024, 1440, 1920 (TV).

---

## 8. API contract (`shared/contract.ts`, PM-owned)

All responses are JSON. Times are **epoch ms, server time**. Public endpoints are cacheable at the edge for the noted TTL.

```ts
export interface Genre { slug: string; name: string; color: string; icon: string; numberBlock: number; }
export interface Channel {
  id: string;                 // YouTube channel id (UC…)
  number: number;             // CouchWave channel number
  title: string; handle?: string; avatarUrl: string;
  primaryGenre: string; genres: string[];   // genre slugs
  youtubeUrl: string;         // https://www.youtube.com/channel/UC…
}
export interface Slot { videoId: string; title: string; thumbnailUrl: string; start: number; end: number; }
export interface Lineup { genres: Genre[]; channels: Channel[]; version: string; }
export interface NowNext { channelNumber: number; now: Slot; next: Slot; }
```

| Method & path | Returns | Notes |
|---|---|---|
| `GET /api/time` | `{ now: number }` | No cache |
| `GET /api/lineup` | `Lineup` | Live channels only. Edge cache 5 min, KV-backed |
| `GET /api/channels/:number/schedule?from&to` | `{ channel: Channel; slots: Slot[] }` | Window at most 12h. Cache 60s |
| `GET /api/guide?from&to&genre=` | `{ rows: { channelNumber: number; slots: Slot[] }[] }` | Window at most 4h. Cache 60s |
| `GET /api/now?numbers=1,2,3` | `NowNext[]` | For Browse cards and the mini guide. Cache 30s |
| `POST /api/report` | `204` | `{ videoId, channelNumber, errorCode }`. Rate-limited per IP; flags video for recheck |
| `POST /api/admin/login` | `204` + cookie | `{ token }` checked against the `ADMIN_TOKEN` secret (constant-time). Sets an HttpOnly, Secure, SameSite=Strict signed session cookie, 12h |
| `POST /api/admin/logout` | `204` | |
| `GET /api/admin/channels` | channels + `status`, `eligibleCount`, `lastIngestedAt`, `excludeSummary` | |
| `POST /api/admin/channels/resolve` | preview | `{ input }`: URL/handle/id (§5.3) |
| `POST /api/admin/channels` | created channel | `{ channelId, number, primaryGenre, genres }` |
| `PATCH /api/admin/channels/:id` | updated | number, genres, enabled |
| `DELETE /api/admin/channels/:id` | `204` | Also deletes its videos and schedules |
| `POST /api/admin/channels/:id/refresh` | `202` | Queues an immediate ingest (counts against quota) |
| `GET/POST/PATCH /api/admin/genres` | genres | |
| `GET /api/admin/ingest` | recent `ingest_log`, today's quota use, flagged videos | |

Errors use the shape `{ error: { code: string; message: string } }` with proper HTTP status codes. All admin routes require a valid session and include CSRF protection (SameSite=Strict plus an `Origin` check).

Security headers on all responses: `Referrer-Policy: strict-origin-when-cross-origin`, a CSP that allows `https://www.youtube.com`, `https://www.youtube-nocookie.com`, `https://i.ytimg.com`, `https://yt3.ggpht.com`, and self; `X-Content-Type-Options: nosniff`; `Permissions-Policy` allowing `autoplay`, `fullscreen`, `encrypted-media`, `picture-in-picture` for the YouTube frame.

---

## 9. Data model (`migrations/0001_init.sql`, Codex)

```sql
CREATE TABLE genres (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL,
  number_block INTEGER NOT NULL UNIQUE, sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE channels (
  id TEXT PRIMARY KEY,                       -- UC…
  number INTEGER NOT NULL UNIQUE,
  handle TEXT, title TEXT NOT NULL, avatar_url TEXT,
  uploads_playlist_id TEXT NOT NULL,
  primary_genre TEXT NOT NULL REFERENCES genres(slug),
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending|live|insufficient|error|disabled
  eligible_count INTEGER NOT NULL DEFAULT 0,
  ingest_cursor TEXT,                        -- playlistItems pageToken for resumable backfill
  last_ingested_at INTEGER, last_refreshed_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE channel_genres (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  genre_slug TEXT NOT NULL REFERENCES genres(slug),
  PRIMARY KEY (channel_id, genre_slug)
);
CREATE TABLE videos (
  id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title TEXT NOT NULL, thumbnail_url TEXT, duration_sec INTEGER NOT NULL,
  published_at INTEGER, eligible INTEGER NOT NULL, exclude_reason TEXT,
  report_count INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER NOT NULL
);
CREATE INDEX idx_videos_channel_eligible ON videos(channel_id, eligible);
CREATE INDEX idx_videos_checked ON videos(last_checked_at);
CREATE TABLE ingest_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, channel_id TEXT,
  job TEXT NOT NULL, units INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL, message TEXT
);
CREATE TABLE quota_ledger ( day TEXT PRIMARY KEY, units INTEGER NOT NULL DEFAULT 0 ); -- day in America/Los_Angeles
```

KV keys: `sched:v1:{channelId}:{YYYY-MM-DD}` (TTL 48h) · Lineup is cached with the **Cache API** (5 min, purged on admin change), not KV, to stay under the Free plan's 1,000 KV writes/day.

### 9.1 Admin page (`/admin`, UI by Copilot, API by Codex/Gemini)

Login (token) → **Channels table** (number, avatar, title, genres, status pill, eligible count, last ingest, enable toggle; inline edit of number and genres) → **Add channel** (paste URL/handle → preview → assign number/genres → save) → **Ingest** panel (today's quota meter out of 8,000, last 100 log lines, flagged videos with report counts, "Refresh channel now"). The admin UI is a lazy-loaded route chunk, so it adds nothing to the viewer bundle.

---

## 10. Deployment (Cloudflare Workers via GitHub)

### 10.1 `wrangler.jsonc` (Codex creates; Derek fills in IDs)

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "tubetuner",
  "main": "worker/index.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],

  // SPA assets: the Cloudflare Vite plugin sets the build directory.
  "assets": {
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"]
  },

  "d1_databases": [
    { "binding": "DB", "database_name": "tubetuner", "database_id": "REPLACE_WITH_D1_ID", "migrations_dir": "migrations" }
  ],
  "kv_namespaces": [
    { "binding": "CACHE", "id": "REPLACE_WITH_KV_ID" }
  ],

  "triggers": {
    "crons": [
      "*/10 * * * *",   // ingestTick
      "30 3 * * *",     // refreshTick (30-day rule)
      "0 20 * * *"      // pre-warm tomorrow's schedules
    ]
  },

  "vars": {
    "REGION": "US",
    "MIN_DURATION_SEC": "181",
    "MAX_DURATION_SEC": "7200",
    "MIN_ELIGIBLE_VIDEOS": "25",
    "MAX_VIDEOS_PER_CHANNEL": "500",
    "INGEST_BATCH_SIZE": "1",
    "DAILY_QUOTA_STOP": "8000",
    "SCHEDULE_SALT": "tubetuner-v1"
  },
  // Secrets (set with `wrangler secret put`, never committed):
  //   YOUTUBE_API_KEY, ADMIN_TOKEN, SESSION_SECRET

  "observability": { "enabled": true }
}
```

`worker/index.ts` exports `{ fetch, scheduled }`. `scheduled` branches on `controller.cron`. Run `npm run cf-typegen` (`wrangler types`) after any binding change.

### 10.2 `package.json` scripts (contract)

```json
{
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "npm run build && vite preview",
    "deploy": "npm run build && wrangler deploy",
    "cf-typegen": "wrangler types",
    "lint": "eslint .",
    "typecheck": "tsc -b --noEmit",
    "test": "vitest run",
    "test:e2e": "playwright test",
    "db:migrate:local": "wrangler d1 migrations apply tubetuner --local",
    "db:migrate:remote": "wrangler d1 migrations apply tubetuner --remote",
    "seed:build": "tsx seed/build-seed.ts",
    "seed:local": "npm run seed:build && wrangler d1 execute tubetuner --local --file seed/seed.sql",
    "seed:remote": "npm run seed:build && wrangler d1 execute tubetuner --remote --file seed/seed.sql"
  }
}
```

Local dev: copy `.dev.vars.example` → `.dev.vars` (git-ignored), then `npm run db:migrate:local && npm run seed:local && npm run dev`. Trigger cron locally with the scheduled test endpoint (`/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*`).

### 10.3 Deploys: Cloudflare Workers Builds (Git integration) + GitHub Actions CI

**Production deploys are automatic.** The Worker is connected to `deramsey/TubeTuner` through Cloudflare **Workers Builds**. Every push to **`main`** builds and deploys to production. That means **merging to `main` = shipping**, so:

- Agents never push to `main`. Only the PM merges, and only after CI is green and the task's acceptance criteria pass.
- Unfinished features merge behind a flag (`vars.FEATURE_*`) or stay on their branch.
- Pushes to other branches can produce **preview versions** if Derek turns on non-production branch builds. Use them for QA.

Workers Builds settings (Derek sets these once in the dashboard; confirm field names in the current UI):

| Setting | Value |
|---|---|
| Production branch | `main` |
| Build command | `npm ci && npm run build` |
| Deploy command | `npx wrangler d1 migrations apply tubetuner --remote && npx wrangler deploy` |
| Non-production branch deploy command | `npx wrangler versions upload` (preview, no migrations) |
| Root directory | `/` |

D1 migrations must stay **backward compatible**: add columns and tables only, never destructive changes in the same release as the code that depends on them. That's because the migration runs right before the new code goes live.

**`.github/workflows/ci.yml`** (Copilot) runs on every PR and every push: checkout → setup Node 22 (npm cache) → `npm ci` → `lint` → `typecheck` → `test` → `build` → `npx wrangler deploy --dry-run`. No Cloudflare secrets are needed. The PM requires a green CI run before merging to `main`. **No `deploy.yml`**: Cloudflare handles deploys, and a second deploy path would double-deploy.

### 10.4 Domain

MVP runs on the free **`workers.dev`** address: `https://tubetuner.<derek-subdomain>.workers.dev`. Never hard-code the origin. The Worker and the client read it at runtime (`new URL(request.url).origin` / `location.origin`) for the IFrame `origin` parameter, CSP, and the admin `Origin` check. Moving to a custom domain later is a settings change plus a playback recheck.

### 10.5 Cloudflare **Free plan** budget (current plan — design to it)

| Limit (Workers Free) | Value | Design response |
|---|---|---|
| Requests | 100,000/day (static assets are free and don't count) | Edge-cache all public API responses (§8 TTLs). The client polls `/api/now` at most once per 60s, and only when it's visible. |
| CPU time | **10 ms per invocation, including cron** | Ingest does network I/O (doesn't count as CPU) and only light JSON work. Process **1 channel per tick** by default. No heavy work in request paths. Pre-build schedules in cron, not on request. |
| Subrequests | 50 per invocation | One ingest tick ≤ about 20 fetches + D1 calls. |
| D1 queries | 50 per invocation | Batch writes with `db.batch()` (one batch per video page). |
| KV writes | **1,000/day** | KV holds schedules only (≈ channels/day). The lineup cache uses the **Cache API**, not KV. |
| Cron triggers | 5 per account | We use 3. |
| D1 storage | 500 MB per database | Ample (≈ 125k video rows ≪ 100 MB). |

Codex and Gemini: verify these numbers against the current Cloudflare limits pages at build time, and note any change in `docs/DECISIONS.md`. If the 10 ms CPU cap proves too tight for ingest, report it to the PM. The fallback is Workers Paid ($5/mo), and that's Derek's call.

### 10.6 Derek's one-time setup (goes into `docs/RELEASE.md`)

1. **YouTube API key**: Google Cloud Console → create the project `couchwave` → APIs & Services → Library → enable **YouTube Data API v3** → Credentials → Create credentials → **API key** → Edit key → API restrictions: **Restrict key → YouTube Data API v3** (application restrictions: none, because Workers have no fixed IP). Put it in local `.dev.vars` as `YOUTUBE_API_KEY=` for development.
2. `npx wrangler login`
3. `npx wrangler d1 create tubetuner` → paste `database_id` into `wrangler.jsonc` (commit).
4. `npx wrangler kv namespace create CACHE` → paste `id` (commit).
5. Dashboard → Workers & Pages → Create → **Import a repository** → `deramsey/TubeTuner` → apply the §10.3 build settings.
6. Worker → Settings → Variables and Secrets → add the **secrets** `YOUTUBE_API_KEY`, `ADMIN_TOKEN`, `SESSION_SECRET` (or use `npx wrangler secret put …`).
7. `npm run seed:remote` after the first deploy has applied the migrations.
8. Open `https://tubetuner.<subdomain>.workers.dev/admin` and watch ingest progress. Channels go `live` as soon as they pass §5.4.

---

## 11. herdr-core (`hc`) cheat sheet

> **Authority:** run `hc --help` and `hc --skill` first. These examples follow the herdr-core docs as of Dec 2026, so confirm flags on your installed version.

### 11.1 Core commands

| Command | What it does |
|---|---|
| `hc --help` | Lists all commands and flags. **Run this first.** |
| `hc --skill` | Prints the full agent manual. **Read it.** |
| `hc ls` | Lists live terminals (agents), with IDs, names, and states. `hc ls --all` includes finished ones. |
| `hc get <t>` | Shows one terminal's observed state (idle/working/blocked/done). |
| `hc send <t> "<text>"` | Pastes text into terminal `<t>` and presses Enter. This is how agents message each other. `--wait` sends and waits for a response. |
| `hc read <t> --lines N` | Prints `<t>`'s screen plus N lines of history. Read the actual result before trusting a report. |
| `hc wait <t>` | Waits until `<t>` stops working. `--output "TEXT"` waits for TEXT in new output. `--children all\|any` waits on helpers you started. `--timeout` defaults to 180s. |
| `hc run [--bg] [--name N] [--cwd DIR] <cmd> "<task>"` | Starts a program or agent. `--bg` returns immediately. **Give the first task in `hc run`, not in a later `send`**, because a send to a still-booting agent can be dropped. |
| `hc interrupt <t>` | Presses the stop key, stopping the current turn (not the process). |
| `hc attach <t>` | Takes over a terminal (`--observe` to watch only). Ctrl+\ detaches. |
| `hc templates` | Lists saved templates (`~/.config/herdr-core/templates`). |
| `hc kill <t>` / `hc rm <t>` | Stops or removes a terminal. **PM only.** |

**Addressing:** `<t>` can be a name (`codex`), an ID (`t7`), or `machine/t7`. Your own terminal ID is in **`$HC_TERMINAL_ID`**.

### 11.2 Team terminal names

| Name | Agent | Role |
|---|---|---|
| `pm` | Claude Code | Project manager / integrator |
| `gemini` | Google Gemini CLI | YouTube specialist |
| `codex` | OpenAI Codex CLI | Backend, scheduler, data |
| `copilot` | GitHub Copilot CLI | Front end UI, GitHub workflows |

### 11.3 Starting the team

Derek starts the PM from the repo root:

```sh
hc run --bg --name pm claude "Read MVP.md fully. You are the PM (§12.1). Run hc --help and hc --skill, then execute Phase 0 (§13)."
hc attach pm      # watch or talk to the PM; Ctrl+\ to detach
```

The PM creates a **git worktree per agent** to avoid file collisions, then launches each agent with its first task inline:

```sh
git worktree add ../tt-codex   -b codex/phase1
git worktree add ../tt-gemini  -b gemini/phase1
git worktree add ../tt-copilot -b copilot/phase1

hc run --bg --name codex   --cwd ../tt-codex   codex   "Read MVP.md. You are Codex (§12.4). Start TT-C1. Report to the PM with: hc send pm \"…\""
hc run --bg --name gemini  --cwd ../tt-gemini  gemini  "Read MVP.md. You are Gemini (§12.3). Start TT-G1. Report to the PM with: hc send pm \"…\""
hc run --bg --name copilot --cwd ../tt-copilot copilot "Read MVP.md. You are Copilot (§12.5). Start TT-P1. Report to the PM with: hc send pm \"…\""
hc ls
```

If an agent CLI doesn't accept the task as a positional argument, check `hc templates` and that CLI's `--help` (for example, an interactive-prompt flag). The PM records the working launch command for each agent in `docs/DECISIONS.md`.

### 11.4 Message protocol

Every message starts with a task ID and a status keyword, so `hc wait --output` and humans can parse it:

```
[TT-C3] DONE   — scheduler + tests merged-ready on codex/phase2 (14 tests, 100% cov). Notes: docs/handoffs/TT-C3.md
[TT-G1] BLOCKED — need YOUTUBE_API_KEY in .dev.vars to verify seed list. Ask Derek?
[TT-P4] QUESTION — guide window: 3h or 4h default? (contract allows ≤4h)
[TT-G4] HANDOFF → copilot — player engine ready at src/player/engine.ts; see interface §7.5
[PM] ASSIGN → codex — TT-C4 admin API. Depends on TT-C2. Branch codex/phase3.
```

Common patterns:

```sh
hc send pm "[TT-C1] DONE — skeleton + D1 schema on codex/phase1. Ready for review."
hc send copilot "[TT-G4] HANDOFF → copilot — engine API at src/player/engine.ts"
hc wait codex --output "[TT-C3] DONE" --timeout 3600     # PM waiting for a milestone
hc read gemini --lines 80                                  # PM verifying a claimed result
hc send codex "[PM] REVIEW — please add a test for the 1-video library case in buildDay()"
```

Rules:

- Keep `hc send` messages to **one or two lines**. Put anything longer in `docs/handoffs/TT-xx-<topic>.md` and send the path.
- Report **when done, blocked, or asking**. Don't send "ack" chatter.
- The **PM is the only agent that assigns work** and the only one that talks to Derek. Peer-to-peer `hc send` is fine for handoffs and quick contract questions. Copy the PM on anything that changes scope or the contract.
- Before saying DONE: lint, typecheck, and tests pass in your worktree, and you've committed to your branch.

---

## 12. Team roles

### 12.1 Claude Code — Project Manager & Integrator (`pm`)

Strengths used: long-context planning, architecture, code review, integration, UX judgment.

- Owns `MVP.md`, `docs/TASKS.md`, `docs/DECISIONS.md`, `shared/contract.ts`, `tests/e2e/`, and the pointer files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`).
- Phase 0 bootstrap, launching and steering agents via `hc`, sequencing work and unblocking it, reviewing and merging branches into `main` (resolving conflicts), and running the end-to-end and visual QA pass on all three form factors.
- **Design QA owner:** checks the UI against §7 and the compliance rules in §3. Requests changes from Copilot or Gemini.
- Batches questions for Derek and asks them in one message. Never pushes to production.

### 12.2 File ownership

| Area | Owner | Others |
|---|---|---|
| `shared/`, `docs/TASKS.md`, `docs/DECISIONS.md`, `tests/e2e/`, `MVP.md` | PM | Propose changes via `hc send pm` |
| `worker/` (except `youtube/`, `ingest/`), `migrations/`, `wrangler.jsonc`, `package.json` scripts | Codex | — |
| `worker/youtube/`, `worker/ingest/`, `seed/`, `src/player/`, `docs/youtube-compliance.md` | Gemini | — |
| `src/` (except `player/`), `.github/workflows/`, `public/` | Copilot | — |
| `docs/RELEASE.md` | Codex (content) + PM (final) | — |

Dependencies (`package.json` deps): add only what your task needs, and tell the PM in your DONE message.

### 12.3 Google Gemini — YouTube Specialist (`gemini`)

Strengths used: deep familiarity with Google/YouTube APIs, the IFrame Player API, and YouTube's policies. Also broad web knowledge for curating channels.

- YouTube Data API client (typed, quota-metered, retry with backoff, error mapping), channel resolver, eligibility filters, ingest and refresh jobs.
- Seed genre and channel curation with API verification.
- The playback engine (`src/player/`), which wraps the IFrame API and implements live, start-over, errors, and autoplay handling.
- The compliance review (`docs/youtube-compliance.md`): Terms, Developer Policies, RMF, Branding, required Terms/Privacy wording, nocookie vs standard domain, and a sign-off checklist for the release.

### 12.4 OpenAI Codex — Backend, Scheduler & Data (`codex`)

Strengths used: precise, well-tested backend code; algorithms; refactoring; strong test discipline.

- Worker skeleton, Hono routes, D1 schema and migrations, KV caching, security headers, admin auth.
- **Deterministic scheduler** (§6) with exhaustive tests.
- Public and admin API per §8, plus rate limiting for `/api/report`.
- `wrangler.jsonc`, the `package.json` scripts contract, `.dev.vars.example`, and the `docs/RELEASE.md` content.

### 12.5 GitHub Copilot — Front-end UI & GitHub (`copilot`)

Strengths used: fast, idiomatic React/TypeScript component work inside an existing codebase, and close integration with GitHub (Actions, repo settings, PR hygiene).

- The design system (tokens, typography, components), the app shell and routing, and the Watch, Guide, Browse, Channel, About/Terms/Privacy, and Admin UIs.
- Squeeze-back layout, input action map, TV spatial navigation, responsive behavior, and accessibility.
- `ci.yml` (no deploy workflow; Cloudflare deploys), plus repo hygiene (issue and PR templates, `CODEOWNERS` mapping §12.2).
- Builds against fixtures that match `shared/contract.ts` until the real API lands.

---

## 13. Work plan & task board

Statuses are tracked in `docs/TASKS.md`. Each task gets a branch, and DONE means acceptance criteria are met and tests are green.

### Phase 0 — Bootstrap (PM)

- **TT-PM0**: Clone the repo and scaffold with the Cloudflare React + Vite template (TypeScript). Add Tailwind v4, ESLint, Prettier, Vitest. Commit `MVP.md`, the pointer files, `docs/` skeleton, `shared/contract.ts` (from §8), and `.gitignore` (`.dev.vars`, `.wrangler/`, `node_modules/`, `dist/`). Create the worktrees and launch the agents (§11.3).
  *Accept:* `npm run build` and `npm test` pass on `main`, and `hc ls` shows the 4 agents.

### Phase 1 — Foundations (parallel)

- **TT-C1 (Codex):** Worker entry (`fetch` + `scheduled`), Hono router, `/api/time`, security headers, error shape, `0001_init.sql`, `wrangler.jsonc`, `.dev.vars.example`, script contract. *Accept:* local migrate + `GET /api/time` work, and the Worker tests run in `vitest-pool-workers`.
- **TT-G1 (Gemini):** `worker/youtube/` client: `resolveChannel`, `listUploads(page)`, `getVideos(ids)`, the quota ledger, and the pure filter function `classify(video) → {eligible, reason}`. *Accept:* unit tests use recorded fixtures (no live key in CI), and every rule in §5.4 is covered.
- **TT-G2 (Gemini):** `seed/genres.json`, `seed/channels.json` (75 = 24 starter + about 51 new, plus about 10 alternates), `build-seed.ts`, and the verification report. *Accept:* each channel is API-verified with at least 25 eligible videos and passes the D12 content policy (starter conflicts flagged, not dropped). Numbers are unique and inside genre blocks. **Derek has approved the list** (PM collects approval).
- **TT-P1 (Copilot):** Design tokens, fonts, core components (Button, IconButton, Chip, Card, Sheet, Toast, ProgressBar, ChannelBadge, Wordmark), app shell, routes, and a `?fixtures=1` mock data layer. *Accept:* a Storybook-free `/dev/components` gallery route (dev only) shows every component in all states, at all breakpoints, and in TV mode.
- **TT-P2 (Copilot):** `ci.yml` (§10.3), `CODEOWNERS`, PR template, branch protection recommendations for `main` (written to `docs/RELEASE.md` for Derek to apply). *Accept:* CI is green on a PR.

### Phase 2 — Core experience

- **TT-C2 (Codex):** Scheduler (§6) + `/api/channels/:n/schedule`, `/api/guide`, `/api/now`, `/api/lineup` with KV and edge caching. *Accept:* scheduler has 100% coverage. Two cold Workers produce identical schedules. Day spill-over is verified.
- **TT-G3 (Gemini):** `worker/ingest/`: `ingestTick`, `refreshTick`, resumable cursors, channel status transitions, quota hard stop. *Accept:* fixture-driven tests for backfill, incremental, 30-day deletion, and quota exhaustion. A local cron run ingests one real channel with Derek's key in `.dev.vars`.
- **TT-G4 (Gemini):** `src/player/engine.ts` per §7.5, plus clock sync (`/api/time`). *Accept:* a `/dev/player` page can tune, start over, and go live. Error skip works. The muted-autoplay fallback works in Safari iOS and Chrome Android emulation.
- **TT-P3 (Copilot):** The Watch screen: Tune In splash, player stage, Now Bar, mini guide rail, controls, squeeze-back, fullscreen on the stage, and the full input map (§7.4). *Accept:* nothing overlaps the iframe at any breakpoint (the PM verifies with a bounding-box test in Playwright), and channel surfing works on all three devices.
- **TT-P4 (Copilot):** The Guide: virtualized EPG grid, Now line, genre chips, favorites/recents, tune from a cell, future-cell detail. *Accept:* 250 rows scroll at 60 fps (Chrome performance profile), and the grid is fully keyboard and D-pad navigable.

### Phase 3 — Admin, browse, compliance

- **TT-C3 (Codex):** Admin auth + admin API (§8), `/api/report` with rate limiting, lineup cache busting. *Accept:* the auth tests cover the bad token, expired session, CSRF/Origin check, and constant-time compare.
- **TT-G5 (Gemini):** Wire the resolver and "refresh now" into the admin API (coordinate with Codex), and handle flagged-video rechecks. *Accept:* adding a channel by `@handle` URL goes from preview to save to ingesting to live.
- **TT-P5 (Copilot):** Browse, Channel detail, About/Terms/Privacy pages, and the Admin UI (§9.1). *Accept:* the admin flow works end to end against local dev.
- **TT-G6 (Gemini):** `docs/youtube-compliance.md`, a checklist mapping every relevant policy/RMF/branding clause to where we satisfy it, plus the required legal page wording. Flag any risk to the PM, especially R1 and R2. *Accept:* the PM signs off, and Derek has a short summary.

### Phase 4 — Polish & release candidate

- **TT-PM1 (PM):** Playwright e2e on 360 / 1024 / 1920-TV viewports: tune, surf, guide, start over, go live, favorite, admin add-channel. Run an accessibility audit (axe) and Lighthouse.
- **TT-ALL (all):** Fix the punch list from TT-PM1. Do a performance pass (bundle split, image sizes via `i.ytimg.com` variants, prefetching next-channel data).
- **TT-C4 (Codex):** Finalize `docs/RELEASE.md` (both deploy options) and a seed/ingest runbook.
- **TT-PM2 (PM):** Tag `v0.1.0-rc1` and send Derek the release checklist.

---

## 14. MVP acceptance criteria (definition of done)

1. On first visit, pressing **Tune In** plays a channel live within 3s. Reloading and re-tuning shows the **same video at the same position** (within ±3s), even across two different devices.
2. ▲/▼ surfing, number entry, swipe on the Now Bar, and D-pad all change channels. Each change starts the live position of the new channel.
3. **Start Over** restarts the current video. **Back to Live** returns to the shared position. At the end of a video, playback rejoins live.
4. The guide shows the approved launch lineup (about 75 live channels across 8–10 genres; starter channels that fail eligibility are reported, not hidden), with accurate Now/Next and genre filtering. Favorites and recents persist after reload.
5. No Shorts, videos over 2h, age-restricted, non-embeddable, made-for-kids, or live/upcoming videos ever appear in a schedule (verified by a test query over D1).
6. Nothing overlaps the YouTube player at any breakpoint or state. The player is never smaller than 200×200 while visible.
7. Admin can log in, add a channel by URL/@handle, assign a number and genres, disable or delete it, and see quota and ingest health.
8. Data API usage stays under 8,000 units/day in a 3-day soak with 250 channels. The 30-day refresh rule is implemented and tested.
9. CI is green: lint, typecheck, unit, Worker, and e2e tests. `wrangler deploy --dry-run` succeeds.
10. Lighthouse mobile Performance ≥ 85 and Accessibility ≥ 95. axe reports no serious or critical issues.
11. The Terms, Privacy, and About pages are live with the YouTube/Google references, and the compliance checklist is signed off.

---

## 15. Risks & open items

| ID | Risk | Mitigation / owner |
|---|---|---|
| R1 | **Name (resolved).** The product was renamed from the working title "TubeTuner" to **CouchWave** so that the name contains no variant of "YouTube". | Keep the logo and colors clearly distinct from YouTube's. Derek to run a quick trademark/domain check before public launch. |
| **R2** | **Concept-level policy fit.** Continuous scheduled playback of others' videos through embeds is generally allowed, but needs to be checked against the current Developer Policies. | TT-G6. Escalate before Phase 4 if anything is unclear. |
| R3 | Creators disable embedding or delete videos mid-day. | Player error skip + `/api/report` + nightly recheck. |
| R4 | Ads and buffering make viewers drift behind live. | Soft live (§7.5): "behind live" indicator and rejoin at video end. |
| R5 | Quota exhaustion with growth. | Ledger with a hard stop. Lower `MAX_VIDEOS_PER_CHANNEL`. Request a quota extension later via YouTube's audit form. |
| R6 | Free plan limits (10 ms CPU, 50 subrequests, 1,000 KV writes/day) for cron ingest. | Designed to them in §10.5: 1 channel per tick, Cache API for the lineup. Fallback: Workers Paid ($5/mo), Derek's call. |
| R9 | Merging to `main` deploys instantly. | Only the PM merges, after green CI. Feature flags. Backward-compatible migrations. |
| R7 | Autoplay with sound is blocked (especially iOS). | Tune In gesture plus a muted fallback and a "Tap for sound" button. |
| R8 | TV browsers vary widely. | Target Chromium-based TV browsers plus Fire TV Silk. Use a `?tv=1` override. Mark anything else best-effort. |

---

## 16. Post-MVP backlog (don't build now)

**Pinned by Derek (do next after launch):** (a) "Everything" Mix across all genres and a "Fresh" mix (published in the last 7 days) built on the §6.4 mix machinery; (b) PWA install (icon, manifest, add to home screen). **Declined for now:** Quick Bites / Long Haul mixes; "Suggest a channel" form.

"Remind me" for upcoming programs · optional accounts with sync · shareable "watch party" links (same shared schedule) · Chromecast · PWA install + Android TV wrapper · per-channel "marathon" playlists · seasonal/themed pop-up channels · analytics (Cloudflare Web Analytics, cookieless) · user channel requests · current livestream channels · multi-region lineups.

---

## 17. Change log

| Date | Version | Change | By |
|---|---|---|---|
| 2026-12-17 | 1.0 | Initial MVP spec | Derek + Claude |
| 2026-12-18 | 1.7 | Recorded D15 (PWA, favicon, robots/noindex, obfuscated contact email). Mixes released after real-data verification. | Derek + PM |
| 2026-12-17 | 1.6 | Added viewer shortcuts (D14, §7.4): Surprise Me, Last channel, Sleep timer. Backlog pins recorded in §16. | Derek + PM |
| 2026-12-17 | 1.5 | Added genre Mix channels (D13, §6.4): derived per-genre channels with a fair, shared schedule across creators; contract gains `Channel.kind` and `Slot.creator`. | Derek + PM |
| 2026-12-17 | 1.4 | Adopted TT-G6 early flags: RMF visibility rule and Error 153 handling in §7.5; player host `www.youtube.com`; free/ad-free guardrail for "independent value" review; creator-removal contact on `/about`. | PM |
| 2026-12-17 | 1.3 | Launch lineup set to 75 channels with Derek's approval gate (D11); child-focused / minor-creator exclusion policy (D12). | Derek + Claude |
| 2026-12-17 | 1.2 | Deploy via Cloudflare Workers Builds (no deploy.yml); Free plan budget (§10.5); workers.dev domain; API key steps; D8–D10. | Derek + Claude |
| 2026-12-17 | 1.1 | Product renamed TubeTuner → **CouchWave** (D7, logo, R1 resolved). Technical names unchanged. | Derek + Claude |

---

## Appendix A — Derek's starter channels (must include)

Commit verbatim as `seed/starter_channels.txt`. Gemini assigns genres and numbers.

```
https://www.youtube.com/@LifeOfTom
https://www.youtube.com/@OutdoorBoys
https://www.youtube.com/channel/UCX6OQ3DkcsbYNE6H8uQQuVA
https://www.youtube.com/channel/UCRijo3ddMTht_IHyNSNXpNQ
https://www.youtube.com/@dropout
https://www.youtube.com/@smoshcast
https://www.youtube.com/@SmoshGames
https://www.youtube.com/@smosh
https://www.youtube.com/@bobross_thejoyofpainting
https://www.youtube.com/@GoodMythicalMorning
https://www.youtube.com/channel/UCSJ4gkVC6NrvII8umztf0Ow
https://www.youtube.com/@CaptainSparklez2
https://www.youtube.com/@coldones
https://www.youtube.com/@chrisoffroads
https://www.youtube.com/@casey
https://www.youtube.com/@ludwig
https://www.youtube.com/@lydiahewittlee
https://www.youtube.com/@mattymatheson
https://www.youtube.com/@Iliketomakestuff
https://www.youtube.com/@TheCodingTrain
https://www.youtube.com/@ModernRogue
https://www.youtube.com/@AlecSteele
https://www.youtube.com/@veritasium
https://www.youtube.com/@MarkRober
```

Note: `UCSJ4gkVC6NrvII8umztf0Ow` is mostly 24/7 livestreams and long mixes. It may not reach `MIN_ELIGIBLE_VIDEOS` under the live and over-2-hour exclusions. Report the count to the PM rather than dropping it.
