# TT-G14a — Typography Upgrade & Font Pairing Comparison

**Branch:** `gemini/fonts` (from `main`)  
**Skill:** `typography-expert`  
**Selected Pairing:** **Pairing 2 — Editorial Network** (`Schibsted Grotesk` + `IBM Plex Sans` + `IBM Plex Mono`)

---

## 1. Register & Why We Replaced the Old Stack

CouchWave's previous stack (`Space Grotesk` + `Inter` + `JetBrains Mono`) relied on two overused defaults retired by the `typography-expert` skill (`Inter` and `Space Grotesk`). It also shipped **49** `woff2` files in `public/fonts/` totaling **1,124.8 KB** (9 referenced files = **315.6 KB**, plus **40 completely unused files** = **809.2 KB**).

**Target register:** *Contemporary lean-back broadcast television* — dark-room ambient UI (`#0a0c11` / `#121621`), warm and human (not cold SaaS or generic startup deck), legible from 10 feet without dark-mode halation, with crisp tabular numerals for channel badges (`100`–`808`) and EPG timestamps, and compatible with existing tight hero tracking (`-0.07em` on `.tune-splash h1`, `-0.04em` on `.cw-wordmark`) without editing `src/index.css`.

---

## 2. Candidate Pairings (All SIL OFL 1.1, Latin WOFF2 Only)

| Option | Display (`--font-display`) | UI / Body (`--font-ui`) | Mono (`--font-mono`) | Files | Total KB | Trade-offs |
| --- | --- | --- | --- | ---: | ---: | --- |
| **1 — Warm Broadcast** | **Bricolage Grotesque** (var `opsz,wght`, 76.0 KB) | **Hanken Grotesk** (var `wght`, 33.9 KB) | **IBM Plex Mono** (400–700, 58.6 KB) | 6 | 168.5 KB | Expressive, warm indie-TV personality; however, at `-0.07em` tracking on Splash the `...` dots touch and `In` is slightly cramped without touching `index.css`. |
| **2 — Editorial Network** *(Selected)* | **Schibsted Grotesk** (var `wght`, 45.7 KB) | **IBM Plex Sans** (var `wght`, 44.6 KB) | **IBM Plex Mono** (400–700, 58.6 KB) | 6 | **148.9 KB** | Engineered by Bakken & Bæck specifically for a Scandinavian media/broadcast group. Cleanest glyph separation at `-0.07em` on Splash (`...` never merges). `IBM Plex Sans` + `IBM Plex Mono` share one skeleton, open counters resist dark-mode halation at 10 feet, and `IBM Plex Mono` fits inside the `30px` channel badges with comfortable padding. |
| **3 — Crisp Lean-Back** | **Mona Sans** (var `wght`, 38.9 KB) | **Instrument Sans** (var `wght`, 29.4 KB) | **Martian Mono** (var `wght`, 23.0 KB) | 3 | 91.3 KB | Lightest footprint (under 100 KB). Slightly more industrial/developer-tool voice; `...` kisses slightly at `-0.07em`, and `Martian Mono`'s wide glyphs sit tight against the `30px` channel badge borders. |

---

## 3. Weight & Asset Summary

| Metric | Before | After | Delta |
| --- | ---: | ---: | ---: |
| Files in `public/fonts/` | 49 | **6** | −43 files |
| Total `public/fonts/` size | 1,124.8 KB | **148.9 KB** | **−975.9 KB (−86.8%)** |
| Referenced CSS `woff2` size | 315.6 KB (9 files) | **148.9 KB** (6 files) | **−166.7 KB (−52.8%)** |
| Preloaded critical files (`index.html`) | 0 | **2** (`90.3 KB`) | `schibsted-grotesk-latin.woff2` + `ibm-plex-sans-latin.woff2` |
| External font requests | 0 | **0** | Strict `font-src 'self'` compliant |

**Shipped files (`public/fonts/`):**
- `schibsted-grotesk-latin.woff2` — 46,752 bytes (45.7 KB) · variable `wght 400 700` *(preloaded)*
- `ibm-plex-sans-latin.woff2` — 45,712 bytes (44.6 KB) · variable `wght 400 700` *(preloaded)*
- `ibm-plex-mono-latin-400.woff2` — 14,648 bytes (14.3 KB) · static `400`
- `ibm-plex-mono-latin-500.woff2` — 14,904 bytes (14.6 KB) · static `500`
- `ibm-plex-mono-latin-600.woff2` — 15,588 bytes (15.2 KB) · static `600`
- `ibm-plex-mono-latin-700.woff2` — 14,884 bytes (14.5 KB) · static `700`

All 6 files are Latin-only subsets (`U+0000-00FF` + standard punctuation/currency), declared with `font-display: swap` and explicit `unicode-range` in `src/design/tokens.css`. Metric-adjusted fallback `@font-face` rules (`Schibsted Fallback`, `IBM Plex Sans Fallback` via `local("Arial")` + `size-adjust` / `ascent-override` / `descent-override`) are included to minimize swap CLS.

**Implementation changes:**
- `public/fonts/` — removed all 49 legacy `font-*.woff2`, added the 6 winning Latin WOFF2 files.
- `src/design/tokens.css` — updated `@font-face` rules, fallback metric faces, and `--font-display`, `--font-ui`, `--font-mono`.
- `index.html` — added `<link rel="preload" as="font" type="font/woff2" crossorigin>` for the 2 critical files.
- `public/sw.js` — bumped `CACHE` from `couchwave-static-v1` to `couchwave-static-v2` (per file comment) so returning visitors purge stale cached `font-*.woff2`.
- `src/index.css` — **untouched** (Copilot mid-flight).

---

## 4. Licensing

All three shipped families are licensed under the **SIL Open Font License 1.1** (free for commercial web use, self-hosting, subsetting, and redistribution):
- **Schibsted Grotesk** — Bakken & Bæck / Schibsted Media Group (SIL OFL 1.1)
- **IBM Plex Sans** — Bold Monday / IBM Corp. (SIL OFL 1.1)
- **IBM Plex Mono** — Bold Monday / IBM Corp. (SIL OFL 1.1)

---

## 5. Rendered Comparisons

*(Captured against the local `vite preview` build of `main` with `/api` proxied to `couchwave.us`, `/api/report` stubbed to `204`, and a mock YouTube IFrame API script on Watch so live slot titles render cleanly.)*

### Splash (`1440×900`) — Tight `-0.07em` Tracking Check

| Option 1 — Bricolage + Hanken | Option 2 — Schibsted + IBM Plex *(Winner)* | Option 3 — Mona + Instrument |
| --- | --- | --- |
| ![P1 Splash 1440](TT-G14-screenshots/p1-splash-1440.png) | ![P2 Splash 1440](TT-G14-screenshots/p2-splash-1440.png) | ![P3 Splash 1440](TT-G14-screenshots/p3-splash-1440.png) |

### Watch (`1440×900`)

| Option 1 — Bricolage + Hanken | Option 2 — Schibsted + IBM Plex *(Winner)* | Option 3 — Mona + Instrument |
| --- | --- | --- |
| ![P1 Watch 1440](TT-G14-screenshots/p1-watch-1440.png) | ![P2 Watch 1440](TT-G14-screenshots/p2-watch-1440.png) | ![P3 Watch 1440](TT-G14-screenshots/p3-watch-1440.png) |

### Watch (`390×844`)

| Option 1 — Bricolage + Hanken | Option 2 — Schibsted + IBM Plex *(Winner)* | Option 3 — Mona + Instrument |
| --- | --- | --- |
| ![P1 Watch 390](TT-G14-screenshots/p1-watch-390.png) | ![P2 Watch 390](TT-G14-screenshots/p2-watch-390.png) | ![P3 Watch 390](TT-G14-screenshots/p3-watch-390.png) |

### Guide (`1440×900`)

| Option 1 — Bricolage + Hanken | Option 2 — Schibsted + IBM Plex *(Winner)* | Option 3 — Mona + Instrument |
| --- | --- | --- |
| ![P1 Guide 1440](TT-G14-screenshots/p1-guide-1440.png) | ![P2 Guide 1440](TT-G14-screenshots/p2-guide-1440.png) | ![P3 Guide 1440](TT-G14-screenshots/p3-guide-1440.png) |

### Guide (`390×844`)

| Option 1 — Bricolage + Hanken | Option 2 — Schibsted + IBM Plex *(Winner)* | Option 3 — Mona + Instrument |
| --- | --- | --- |
| ![P1 Guide 390](TT-G14-screenshots/p1-guide-390.png) | ![P2 Guide 390](TT-G14-screenshots/p2-guide-390.png) | ![P3 Guide 390](TT-G14-screenshots/p3-guide-390.png) |

### Browse (`1440×900`)

| Option 1 — Bricolage + Hanken | Option 2 — Schibsted + IBM Plex *(Winner)* | Option 3 — Mona + Instrument |
| --- | --- | --- |
| ![P1 Browse 1440](TT-G14-screenshots/p1-browse-1440.png) | ![P2 Browse 1440](TT-G14-screenshots/p2-browse-1440.png) | ![P3 Browse 1440](TT-G14-screenshots/p3-browse-1440.png) |

### Browse (`390×844`)

| Option 1 — Bricolage + Hanken | Option 2 — Schibsted + IBM Plex *(Winner)* | Option 3 — Mona + Instrument |
| --- | --- | --- |
| ![P1 Browse 390](TT-G14-screenshots/p1-browse-390.png) | ![P2 Browse 390](TT-G14-screenshots/p2-browse-390.png) | ![P3 Browse 390](TT-G14-screenshots/p3-browse-390.png) |

---

## 6. Side Notes (Non-Font, Left Untouched)

While inspecting the Guide screenshots on `main`, two minor layout items in `src/index.css` were visible (left untouched per instruction):
- The green vertical `.guide-now-line` draws over program titles in the `Now` column (`z-index: 2` without clipping behind text).
- Channel `100`'s number pill clips slightly along the bottom edge of row `100`.
