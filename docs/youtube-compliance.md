# YouTube Compliance Review — CouchWave (TT-G6 Draft)

> **Status:** Draft v1.0 (2026-12-17) — prepared by Gemini (§12.3) for early PM review and Phase 3 sign-off.
> **Disclaimer:** Engineering policy review against published YouTube API Services Terms of Service, Developer Policies, Required Minimum Functionality (RMF), and Branding Guidelines. Not formal legal advice.

---

## 1. Executive Summary & Early Risk Flags (for PM / Derek)

CouchWave uses **only** the official YouTube Data API v3 (server-side) and the official YouTube IFrame Player API (client-side). It never downloads, proxies, re-streams, transcodes, or separates audio from video.

### Key Risks Flagged Early

| ID | Severity | Topic | Summary & Recommended Action |
|---|---|---|---|
| **R2a** | **Medium–High** | **Concept fit: linear TV / FAST positioning** | YouTube's Developer Policies prohibit replacing/replicating YouTube without *independent value*, and audit teams scrutinize "linear TV" wrappers if monetized or requesting a quota extension (>10k units/day). **Action:** Keep MVP 100% free, no CouchWave ads, no paywall, no user-facing YouTube search clone. Emphasize the unique independent value (shared-clock EPG, cross-creator genre guide, lean-back 10-foot UI) and clear attribution/links back to YouTube on every screen. |
| **R2b** | **Medium** | **Unattended / off-screen autoplay & view integrity** | RMF requires **>50% of the player to be visible** to autoplay. MVP.md §7.5 currently says to pause only after a tab is hidden for **30 minutes**. Auto-advancing into a new video on `ENDED` while hidden or <50% visible risks violating RMF/autoplay rules. **Action:** Pause immediately (or refuse to start the next video) when `document.hidden` is true or player visibility is ≤50% via `IntersectionObserver`; rejoin live on resume/visibility. *(Implemented conservatively in TT-G4, configurable.)* |
| **R2c** | **Medium** | **YouTube Embed Error 153 (client identity / `Referer`)** | YouTube actively enforces HTTP `Referer` validation on embedded players and returns error `153` ("Video player configuration error") when the referrer is stripped. **Action:** Send `Referrer-Policy: strict-origin-when-cross-origin` on all Worker responses, set `referrerpolicy="strict-origin-when-cross-origin"` on the `<iframe>` itself, pass `playerVars.origin = window.location.origin`, and do **not** treat error `153` as a per-video skip loop in the player engine. |
| **R1-note** | **Low** | **Public `workers.dev` subdomain (`tubetuner`)** | Product name **CouchWave** is clean (R1 resolved). However, the launch subdomain `tubetuner.<subdomain>.workers.dev` contains "tube". Acceptable for private/internal staging, but before wide public launch or any YouTube API audit, move to a `couchwave.*` domain (and avoid "Tube" in any user-facing copy, metadata, or `<title>`). |
| **R2d** | **Low** | **Creator opt-out & age/kids edge cases** | Excluding `madeForKids` videos and channels (D12) keeps CouchWave outside COPPA/child-directed API client obligations (Developer Policies §III.J). Include a contact mechanism on `/about` for creators to request immediate removal if they prefer not to be scheduled, even when embeds are enabled. |

---

## 2. Domain Decision: `youtube.com` vs `youtube-nocookie.com`

**Recommendation: Use `https://www.youtube.com` as the default IFrame player host** (keep `host` configurable in `src/player/engine.ts`).

| Factor | `https://www.youtube.com` (Recommended) | `https://www.youtube-nocookie.com` |
|---|---|---|
| IFrame API script URL | Must always be `https://www.youtube.com/iframe_api` | `iframe_api` returns 404 on nocookie domain |
| Pre-play privacy | CouchWave's **Tune In** splash does not mount the iframe until the user clicks, so zero YouTube requests fire before intent | Defers tracking cookies until play is triggered; once playback starts, functional/session cookies may still be used |
| Viewer experience | Preserves existing YouTube session where browser allows (e.g., caption prefs, watch history, YouTube Premium ad-free status on embeds) | Strips/isolates third-party session cookies; logged-in Premium viewers typically still see creator-enabled ads |
| Error 153 / ad-blocker compatibility | Standard; still requires `Referer` + `origin` | Does **not** bypass Error 153; occasionally blocked or broken by aggressive privacy extensions |
| When to revisit | — | If Derek adds a strict EU ePrivacy/GDPR cookie-less mode or mounts embeds on a landing page before a click |

**Implementation detail:** Always load `https://www.youtube.com/iframe_api`, pass `host: 'https://www.youtube.com'` (configurable), pass `playerVars.origin = location.origin`, and set `referrerpolicy="strict-origin-when-cross-origin"` on the created `<iframe>`.

---

## 3. Compliance Checklist (Clause → CouchWave Implementation)

Status key: `PASS` (verified in code/spec) · `PENDING` (designed in spec; verify at integration/Phase 4) · `ACTION` (requires adjustment or decision).

### 3.1 Terms of Service & Privacy Notices (Developer Policies §III.A)

| Clause | Requirement | CouchWave Implementation | Owner | Status |
|---|---|---|---|---|
| **III.A.3.a** | Terms of Use state that by using the client, users agree to be bound by the YouTube Terms of Service (`https://www.youtube.com/t/terms`). | `/terms` page + footer link visible on every screen. Exact copy in §4 below. | Copilot | `PENDING` |
| **III.A.3.b** | Prominent link to YouTube ToS and Google Privacy Policy (`https://www.google.com/policies/privacy`). | `/terms`, `/privacy`, `/about`, and footer. | Copilot | `PENDING` |
| **III.A.2.a–d** | Privacy policy explains what data is accessed, collected, stored, and used, and states the client uses YouTube API Services. | `/privacy` page in §4 below. Note: CouchWave has no Google OAuth / Authorized Data, only server-side public API metadata and client-side `localStorage`. | Copilot | `PENDING` |
| **III.A.2.h** | Disclose storing/accessing info on user devices (cookies, `localStorage`, and third-party YouTube embed cookies). | `/privacy` explicitly discloses `tt:*` `localStorage` keys and YouTube embedded player cookies/storage. | Copilot | `PENDING` |
| **III.A.2.e / Contact** | Provide contact info for privacy inquiries and data/content removal. | Contact email placeholder in §4 (Derek supplies before launch). | Derek / Copilot | `ACTION` |

### 3.2 Prohibited Uses, Value & Integrity (Developer Policies §III.D, §III.E)

| Clause | Requirement | CouchWave Implementation | Owner | Status |
|---|---|---|---|---|
| **Independent value** | Do not replicate/replace YouTube without adding substantial independent value. | Shared deterministic broadcast clock, EPG grid, genre-block numbering, and lean-back 10-foot UI. No general YouTube search/browse clone. | All | `PENDING` |
| **No downloading / copying / re-streaming** | All playback via official YouTube player; do not separate audio and video. | `src/player/engine.ts` wraps official IFrame Player API only. No media proxy or download endpoints. | Gemini | `PASS` |
| **No `search.list` abuse / quota** | Stay within assigned quota; never use multiple projects to evade limits. | Single GCP project `couchwave`. `worker/youtube/` never calls `search.list`. D1 `quota_ledger` enforces 8,000/day hard stop (Pacific time). | Gemini | `PASS` |
| **No selling/monetizing API data or replacing ads** | Do not sell API data, gate playback behind a paywall, or overlay ads on the player. | Completely free, no accounts, no ads, no paywall (MVP.md §1.2). | All | `PASS` |
| **No API key exposure** | Keep credentials confidential and server-side. | `YOUTUBE_API_KEY` stored only in Worker secrets / gitignored `.dev.vars`. `worker/youtube/errors.ts` redacts `key=` from all errors. Browser never calls Data API. | Gemini / Codex | `PASS` |

### 3.3 Data Storage & 30-Day Rule (Developer Policies §III.E.4)

| Clause | Requirement | CouchWave Implementation | Owner | Status |
|---|---|---|---|---|
| **III.E.4.a–b** | Non-authorized API data (titles, descriptions, thumbnails URLs, durations, channel metadata) may be stored/cached at most **30 calendar days** without refresh or deletion. | D1 stores `videos.last_checked_at` and `channels.last_refreshed_at`. Daily cron `refreshTick()` revalidates rows >25 days old and **deletes** any row not reconfirmed by day 30, or removed/private/non-embeddable. | Gemini (TT-G3) | `PENDING` |
| **III.E.4 / Derived caches** | Caches must not outlive the 30-day rule. | KV frozen schedules (`sched:v1:*`) have a **48-hour TTL**. Edge Cache API for lineup/guide has 30s–5m TTLs. | Codex (TT-C2) | `PENDING` |
| **III.E.4.g / Refresh on report** | Promptly remove or stop displaying videos whose status changed. | `POST /api/report` increments `report_count` on player errors (100/101/150); `refreshTick` / admin recheck prioritizes flagged videos. | Codex / Gemini | `PENDING` |
| **No scraping / combining** | Only obtain YouTube data via official API Services. | No scraping; strictly `channels.list`, `playlistItems.list`, `videos.list`. | Gemini | `PASS` |

### 3.4 Embedded Player & Required Minimum Functionality (RMF)

| Clause | Requirement | CouchWave Implementation | Owner | Status |
|---|---|---|---|---|
| **No overlays on player** | No UI, gradients, channel bugs, captions, gesture layers, or transitions obscuring any part of the player or controls. | **Squeeze-back layout** (MVP.md §7.3): Now Bar and Guide resize the player stage instead of overlapping it. Verified by Playwright bounding-box test in TT-PM1. | Copilot / PM | `PENDING` |
| **No mouseover / touch handlers on player** | Do not attach hover/touch/swipe actions over the player area to trigger actions. | Swipe-to-change-channel attached strictly to the Now Bar / rails, never the iframe or its container. | Copilot | `PENDING` |
| **Minimum size** | At least **200×200 CSS px** with controls fully visible (480×270+ recommended for 16:9). | Squeeze-back enforces ≥200×200 floor (≥480×270 when possible); on small phones when opening Guide, pause player and hide it behind full-screen guide, resuming on close. | Copilot / Gemini | `PENDING` |
| **Autoplay rules** | At most **one** autoplaying player per page; autoplay only when **>50% visible**; do not autoplay in hidden tabs. | Single `PlayerEngine` instance app-wide. `IntersectionObserver` checks >50% visibility and `document.visibilityState === 'visible'` before auto-advancing or starting playback. Muted fallback + "Tap for sound" button in Now Bar (never on player). | Gemini (TT-G4) | `ACTION` (confirm R2b) |
| **Client identification** | Do not suppress `Referer`; set `origin` parameter when `enablejsapi=1`. | `Referrer-Policy: strict-origin-when-cross-origin` HTTP header + `referrerpolicy` attribute on iframe + `playerVars.origin = location.origin`. | Codex / Gemini | `PENDING` |
| **Do not modify player / controls** | Use only documented IFrame API params; keep native controls and YouTube links accessible. | `controls` left at default (`1`), `playsinline=1`, `rel=0`, `enablejsapi=1`, `iv_load_policy=3`, `origin`. No `controls=0`, no CSS clipping/hiding of the iframe corners. | Gemini | `PASS` |
| **Fullscreen** | Must allow native fullscreen or use container fullscreen without blocking native controls. | Fullscreen API called on our stage container with squeeze-back Now Bar *below* (never over) the iframe. | Copilot | `PENDING` |

### 3.5 Branding Guidelines

| Rule | Requirement | CouchWave Implementation | Owner | Status |
|---|---|---|---|---|
| **App name** | Must not contain "YouTube", "YT", or confusingly similar variants (e.g., "Tube"). | **CouchWave** (MVP.md D7). See R1-note regarding `workers.dev` subdomain. | PM / Derek | `PASS` (see R1-note) |
| **Logo & colors** | Do not use YouTube red or the YouTube play-button triangle as our logo. | Signal gradient `#7C5CFF → #22D3EE`, live accent `#2EE59D`, custom couch/tuner + broadcast wave mark. | Copilot | `PENDING` |
| **Attribution** | Use only official YouTube / "Developed with YouTube" / "Watch on YouTube" marks (no alterations), and link any YouTube logo back to YouTube. | Official YouTube icon on "Open on YouTube" (links to video) and Channel Detail (links to channel page). Clear "not affiliated with YouTube" disclaimer. | Copilot | `PENDING` |
| **Official asset download** | Do not hand-draw or alter the YouTube icon. | Download official SVG/PNG from `https://developers.google.com/youtube/branding/guidelines` into `public/` and keep clear-space / color intact. | Copilot | `PENDING` |

### 3.6 Child-Directed Content (Developer Policies §III.J & Decision D12)

| Rule | Requirement | CouchWave Implementation | Owner | Status |
|---|---|---|---|---|
| **Not a child-directed client** | Do not target young children or include `madeForKids` content without COPPA-compliant child-directed controls. | `classify()` rejects `status.madeForKids === true` (and `ytAgeRestricted`). `YouTubeClient` fetches `channels.list` `status.madeForKids`. TT-G2 manually excludes child-focused channels and channels starring/led by minors (D12). | Gemini | `PASS` (code) / `PENDING` (seed) |

### 3.7 Audits & Monitoring (Developer Policies §III.H)

| Rule | Requirement | CouchWave Implementation | Owner | Status |
|---|---|---|---|---|
| **Audit readiness** | Cooperate if YouTube audits the client; do not obscure API usage. | Public site is accessible without login; single GCP project; clean `Referer` + `origin`; accurate legal pages. | Derek / PM | `PENDING` |

---

## 4. Required Legal Page Copy (for Copilot — TT-P5)

> Replace `couchwave@deramcreative.com` with Derek's chosen email address before launch. Review with counsel if CouchWave ever adds monetization or user accounts.

### 4.1 `/about` — Attribution & Disclaimer

> **CouchWave** (*"Tune In... Sit Back"*) is a free, lean-back guide for watching curated YouTube creator channels on a shared schedule.
>
> All videos are streamed directly from YouTube through the official YouTube embedded player. CouchWave does not host, download, modify, or re-stream any video content, and does not place ads over or alongside playback. Every channel and video belongs to its respective creator.
>
> **CouchWave is not affiliated with, endorsed by, or sponsored by YouTube or Google LLC.**
>
> Are you a creator who would like your channel added, updated, or removed from the CouchWave guide? Contact us at **couchwave@deramcreative.com** and we will update or remove your listing promptly.

### 4.2 `/terms` — Terms of Service (Required YouTube Clauses)

> **YouTube API Services & Terms of Service**
>
> CouchWave uses YouTube API Services to display public channel and video metadata (such as titles, thumbnails, and durations) and plays videos via the official YouTube embedded player.
>
> **By using CouchWave, you are agreeing to be bound by the [YouTube Terms of Service](https://www.youtube.com/t/terms).**
>
> Please also review the [Google Privacy Policy](https://www.google.com/policies/privacy).
>
> **No Affiliation / Ownership**
>
> All video content remains the property of its respective creators and is subject to YouTube's terms and availability. CouchWave makes no guarantee that any particular channel or video will remain available.
>
> **Acceptable Use**
>
> CouchWave is provided "as is" for personal, non-commercial viewing, without warranties of any kind. Do not attempt to scrape, disrupt, or bypass the service or the embedded YouTube player.

### 4.3 `/privacy` — Privacy Policy (Required YouTube / Google Clauses)

> **Overview**
>
> CouchWave is designed to work with **no user accounts, no login, and no personal data collection** by CouchWave.
>
> **YouTube API Services & Google Privacy Policy**
>
> CouchWave uses YouTube API Services. For information on how Google and YouTube collect and process data when you watch embedded YouTube videos, please read the [Google Privacy Policy](https://www.google.com/policies/privacy). By using CouchWave, you also agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms).
>
> **What Data CouchWave Accesses & Stores**
>
> - **No Google user data:** CouchWave does not ask you to sign in with Google and does not access, collect, store, or share any private or authorized Google/YouTube account data.
> - **Public YouTube metadata (server-side):** Our server retrieves public channel and video metadata (titles, thumbnail URLs, durations, embeddability, and publish dates) from the YouTube Data API v3 to build the program guide. Cached metadata is refreshed or permanently deleted within 30 days.
> - **Playback error reports:** When an embedded video fails to load, your browser sends an anonymous report containing only the video ID, channel number, and YouTube error code so we can remove broken videos. Your IP address is used transiently for rate limiting and is not stored with reports.
>
> **Local Browser Storage & Third-Party Cookies**
>
> - **CouchWave `localStorage`:** To remember your preferences without an account, CouchWave stores your favorite channels, recent channels, last-watched channel, and UI settings strictly in your browser's `localStorage` (under keys starting with `tt:`). This data never leaves your device. You can clear it at any time through your browser's site-data settings.
> - **YouTube embedded player:** When you tune in to a channel, CouchWave embeds the official YouTube player (`youtube.com`). Third parties — specifically YouTube/Google — may place, access, or recognize cookies or similar technologies on your browser and collect usage or device information in accordance with the [Google Privacy Policy](https://www.google.com/policies/privacy), including serving creator-enabled ads where applicable.
>
> **Children's Privacy**
>
> CouchWave is intended for general audiences and is not directed to children under 13. We exclude YouTube channels and videos designated as "Made for Kids" as well as child-focused channels.
>
> **Contact**
>
> For privacy questions or requests, contact **couchwave@deramcreative.com**.

### 4.4 Footer (Every Screen)

> `Powered by YouTube embeds · Not affiliated with YouTube · About · Terms · Privacy · YouTube Terms of Service`
> *(Link "YouTube Terms of Service" to `https://www.youtube.com/t/terms` and "Privacy" to `/privacy`.)*

---

## 5. Mix Channels (v1.5 / D13)

Mix channels (e.g. `100 · Science & Nature Mix`) interleave videos from multiple live creator channels in the same genre on a single deterministic, shared schedule (`MVP.md` §6.4).

### Why Mixes Stay Within Policy

- **Embeds only:** Playback uses the same official YouTube IFrame Player API and single player instance. No video is downloaded, stitched, re-streamed, or transcoded.
- **Creator attribution outside the player:** Every mix slot carries `creator: { channelId, channelNumber, title }` and displays **"From \<creator\>"** strictly in the Now Bar below the player — never overlaid on the iframe. Native player controls (`controls=1`) and YouTube's built-in title/channel links remain unobstructed.
- **Accurate branding links:** Derived mixes have `youtubeUrl = ""` (no single YouTube channel represents a mix). The UI must **not** render a channel-level YouTube logo/link for a mix; individual video "Open on YouTube" links and per-creator links remain intact.
- **No change to data storage / 30-day rule:** Mixes are derived strictly from existing `genres`, `channels`, `channel_genres`, and `eligible = 1` `videos` rows with no new API calls and no new stored YouTube metadata. Mix schedule snapshots inherit the same 48-hour KV TTL and D1 expiration.
- **Same eligibility & D12 filters:** Only `eligible = 1` videos from enabled `live` creator channels appear in mixes (no `madeForKids`, `ageRestricted`, non-embeddable, Shorts, live/upcoming, or >2h videos).

### Mix-Specific Risks Flagged

| ID | Severity | Topic | Mitigation |
|---|---|---|---|
| **R2-mix-a** | **Low–Medium** | **Cross-creator FAST channel optics** | Interleaving multiple creators into one scheduled genre channel resembles a curated FAST/TV channel more closely than a single-creator catalog. Keep mixes 100% free, ad-free, and non-paywalled; never imply creators jointly endorse or sponsor a mix. |
| **R2-mix-b** | **Low** | **Creator opt-out / frozen mix snapshots** | Disabling or deleting a creator channel removes them from future mix schedules, but a frozen same-day mix snapshot (up to 48h TTL) could still reference their video until it expires unless mix snapshots for that creator's genres are also purged on delete/disable. *(Recommend confirming in `TT-C`/admin delete flow.)* |

---

## 6. Pre-Release Sign-Off Checklist (Phase 4)

- [ ] Playwright bounding-box check confirms **zero overlap** between any CouchWave UI element and the YouTube `<iframe>` across 360 / 768 / 1024 / 1440 / 1920 viewports, in Theater, Now Bar open, Guide open, and Fullscreen states.
- [ ] Player `<iframe>` never renders smaller than `200×200` CSS px while visible; Guide on 360px phone pauses and hides the player cleanly.
- [ ] `Referrer-Policy: strict-origin-when-cross-origin` verified on HTTP responses and `referrerpolicy` attribute verified on `<iframe>`.
- [ ] Autoplay does not start when tab is hidden or player is ≤50% visible; only one `<iframe>` player exists in the DOM.
- [ ] Official YouTube brand asset used (unmodified) and links back to YouTube.
- [ ] `/terms`, `/privacy`, `/about` live with `couchwave@deramcreative.com` populated and links to YouTube ToS + Google Privacy Policy verified.
- [ ] D1 query confirms zero eligible videos with `madeForKids`, `ageRestricted`, `embeddable=false`, `live/upcoming`, Shorts, or `>7200s`.
- [ ] `refreshTick` 30-day deletion test verified; KV schedule TTL ≤ 48h verified.
- [ ] `YOUTUBE_API_KEY` absent from repo, client bundle, logs, and fixtures.
- [ ] PM sign-off: `_____________` · Date: `_____________`
