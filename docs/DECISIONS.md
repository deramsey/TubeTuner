# Decisions log (PM-owned)

- 2026-12-17 — Repo is a fresh local `git init` (branch `master`, renamed to `main` at first commit). No origin yet; Derek adds it before first push.
- 2026-12-17 — Agents were pre-launched by Derek as herdr terminals: `t2y` codex, `t2z` copilot, `t30` gemini (Antigravity CLI `agy`). They work in git worktrees `../tt-<name>`.
- 2026-12-17 — Node 26 locally; `engines` requires >=22.
- 2026-12-17 — **Toolchain pin:** `@cloudflare/vite-plugin` v2 dropped `wrangler.jsonc` support (needs `cloudflare.config.ts` + `cf` CLI), and `@cloudflare/vitest-pool-workers` 0.23 needs vitest ^4.1. To stay on the spec's `wrangler.jsonc` model (and Derek's Workers Builds settings) we pin **vite ^7, @cloudflare/vite-plugin ^1, vitest ^4.1**. Revisit post-MVP. Do not upgrade these without the PM.
- 2026-12-17 — Build output: client in `dist/client`, worker in `dist/tubetuner`; `wrangler deploy --dry-run` passes on the skeleton.
- 2026-12-17 — Line endings: Windows host (CRLF warnings from git are harmless). Agents should not mass-reformat files.
- 2026-12-17 — Launch method: agents were already running (herdr terminals t2y/t2z/t30). PM sends each its task with `hc send`; each works in `D:\CouchWave-wt\<name>` (worktree, branch `<name>/phase1`).
- 2026-12-17 — **TT-G6 flags adopted (MVP v1.4):** (R2b) no autoplay/auto-advance while hidden or ≤50% visible; (R2c) iframe `referrerpolicy`, error 153 not a skip loop, max 3 consecutive skips; player host `www.youtube.com`. (R2a) product stays free, ad-free, no YouTube-search clone. Creator removal contact goes on `/about`.
- 2026-12-17 — **Open for Derek:** (a) privacy/creator contact email for `[CONTACT_EMAIL]`; (b) the `workers.dev` subdomain derives from the Worker `name` (`tubetuner`). Recommend naming the deployed Worker `couchwave` before the first deploy so the URL has no "tube" (wrangler `name` only; repo/D1/KV names can stay).
- 2026-12-17 — **Copilot out of quota** (Copilot Free monthly chat limit; resets Dec 31). Front-end work (TT-P3 fixes, then TT-P5 Browse/Channel/legal/Admin UI, API wiring) is temporarily reassigned by the PM to Claude subagents working in `D:\CouchWave-wt\copilot` on `copilot/phase1`. Ownership boundaries (§12.2) unchanged. Derek may restore Copilot by upgrading/switching model.
