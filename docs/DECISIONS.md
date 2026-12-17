# Decisions log (PM-owned)

- 2026-12-17 — Repo is a fresh local `git init` (branch `master`, renamed to `main` at first commit). No origin yet; Derek adds it before first push.
- 2026-12-17 — Agents were pre-launched by Derek as herdr terminals: `t2y` codex, `t2z` copilot, `t30` gemini (Antigravity CLI `agy`). They work in git worktrees `../tt-<name>`.
- 2026-12-17 — Node 26 locally; `engines` requires >=22.
- 2026-12-17 — **Toolchain pin:** `@cloudflare/vite-plugin` v2 dropped `wrangler.jsonc` support (needs `cloudflare.config.ts` + `cf` CLI), and `@cloudflare/vitest-pool-workers` 0.23 needs vitest ^4.1. To stay on the spec's `wrangler.jsonc` model (and Derek's Workers Builds settings) we pin **vite ^7, @cloudflare/vite-plugin ^1, vitest ^4.1**. Revisit post-MVP. Do not upgrade these without the PM.
- 2026-12-17 — Build output: client in `dist/client`, worker in `dist/tubetuner`; `wrangler deploy --dry-run` passes on the skeleton.
- 2026-12-17 — Line endings: Windows host (CRLF warnings from git are harmless). Agents should not mass-reformat files.
- 2026-12-17 — Launch method: agents were already running (herdr terminals t2y/t2z/t30). PM sends each its task with `hc send`; each works in `D:\CouchWave-wt\<name>` (worktree, branch `<name>/phase1`).
