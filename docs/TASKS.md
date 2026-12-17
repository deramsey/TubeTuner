# Task board (PM-owned)

| ID | Owner | Status | Branch | Notes |
|---|---|---|---|---|
| TT-PM0 | pm | in progress | master | scaffold |
| TT-C1 | codex | DONE (merged) | codex/phase1 | verified |
| TT-G1 | gemini | DONE (merged) | gemini/phase1 | verified: 36 tests |
| TT-G2 | gemini | todo | gemini/phase1 | needs Derek's approval of list |
| TT-P1 | copilot | DONE (merged) | copilot/phase1 | |
| TT-P2 | copilot | DONE (merged) | copilot/phase1 | |

_Updated 2026-12-17:_ TT-PM0 done on `main` (build/test/lint/typecheck/dry-run green). Gemini (t30) and Copilot (t2z) started Phase 1. **Codex (t2y) blocked**: its terminal shows a "Full Access" permission selection; Derek must confirm and submit the pasted TT-C1 task.
| TT-G6 | gemini | DRAFT merged (final sign-off Phase 3) | gemini/phase1 | flags adopted v1.4 |
| TT-P3/P4 | copilot | DONE (merged; e2e overlap test passes on 4 viewports) | copilot/phase1 | |
| TT-C2 | codex | DONE (merged; build red on admin.worker-test.ts, fix requested) | codex/phase1 | |
| TT-C3 | codex | DONE (merged) | codex/phase1 | admin API, reports, cache bust; build fixed |
| TT-G4 | gemini | DONE (merged) | gemini/phase1 | skip cap default should be 3 |
| TT-G3 | gemini | DONE (merged; live local cron run pending) | gemini/phase1 | 62 tests |
| TT-G2 | gemini | DONE — approved by Derek 2026-12-17 | gemini/phase1 | 75 channels, 16 alternates |
| TT-G5 | gemini | next | | resolver + refresh-now wiring |
| TT-P5 | copilot | in progress | copilot/phase1 | |
| TT-C4 | codex | next | codex/phase1 | RELEASE.md + runbook |

## Phase 4 status (2026-12-17)
- TT-PM1 (PM): e2e suite in `tests/e2e` — no-overlap (4 viewports), axe a11y (7 routes x 4 viewports), live real-data tune-in. 40 passing. Lighthouse a11y 100 (Copilot). **Not yet run:** Lighthouse mobile Performance, 3-day quota soak (#8, needs deployed Worker), TV D-pad manual pass.
- TT-P5, TT-G5, TT-C4: merged.
- TT-PM2: tagged `v0.1.0-rc1` locally (no remote yet).
- Lighthouse mobile (local prod build, slow-4G sim, 2026-12-17): / perf 86 a11y 100; /guide perf 89 a11y 100; /browse perf 92 a11y 100. Meets MVP #10. Watch is closest to the 85 bar (LCP 4.2s); consider font trimming/preload post-launch.

## Mix channels (D13) status 2026-12-17
- TT-C6 (Codex): DONE, verified on mix/integration (local Worker: fair 14/12/13/14 split from 400/40/40/40 libraries, 0 back-to-back, deterministic, continuous, ineligible mix 404). Migration 0006 (mix_schedule_snapshots).
- TT-P7 (Copilot): DONE, merged on mix/integration (52 e2e pass).
- TT-G12 (Gemini): player state creator field: in progress (gemini/mix).
- Remaining: merge gemini/mix, real-browser playback check of a mix after backfill, then merge mix/integration to main (Derek pushes).
