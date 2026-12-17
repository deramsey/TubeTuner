# TT-P3 / TT-P4 review (PM) — changes requested before merge

Checks green (lint/typecheck/36 tests/build). Compliance review of `src/index.css` + `Watch.tsx` found these (MVP §3, §7.3):

## Must fix (compliance — blocks merge)
1. **`.channel-entry`** is `position: fixed; top: 88px; left: 50%; z-index: overlay` — it floats over the page and will sit on top of the player. Number-entry feedback ("2-0-4") must render **inside the Now Bar** (or the channel-bug area beside the player), never fixed/overlaid.
2. **`.fixture-stage-label`** is `position:absolute` *inside* `.player-stage`. Fine as a fixture placeholder, but nothing of ours may be a child/sibling overlay of the real iframe. Render it only when no player is mounted, and make sure the real iframe's container has no overlay children.
3. **`.cw-sheet`** is `position: fixed` on the right with `z-index: overlay` — it covers whatever is under it. Do **not** use it over Watch. Guide-over-Watch must be the §7.3 squeeze-back: a side sheet in a CSS grid column (desktop/TV) or bottom sheet (mobile) that **resizes the player stage** into the remaining area (>=480x270 where possible, never <200x200; if no room, pause + full-screen guide).
4. **Fullscreen** calls `requestFullscreen()` on `stageRef` (the player box only). §7.3: fullscreen our **outer stage container that includes the Now Bar**, so the bar can still squeeze in below the player.
5. **Squeeze-back behavior**: Now Bar should slide in below on mouse move/key/tune and the player animates (aspect-preserving) smaller; after 4s idle the bar slides out and the player grows (respect `prefers-reduced-motion`). Currently the Now Bar is static.

## Should fix
6. `.player-stage` needs `data-testid="player-stage"` and the (future) iframe `data-testid="yt-player"`: I will bounding-box test them in Playwright (TT-PM1).
7. Swipe is correctly on the Now Bar. Confirm no pointer/touch handlers exist on the player stage or its parents' children that cover it.
8. Guide: future-cell "Watch on YouTube" should link to the video (fixture URL ok); keep `role="grid"` semantics + keyboard nav (verify arrow-key navigation exists).

Reply `[TT-P3] DONE` again when 1-5 are fixed. Merge `main` into your branch first (MVP v1.4 §7.5 changed).
