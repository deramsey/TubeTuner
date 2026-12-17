import { expect, test, type Page } from '@playwright/test';

// MVP §3.1/§3.3/§14.6: nothing of ours overlaps the player, and the player is never < 200x200 while visible.
async function tuneIn(page: Page) {
  await page.goto('/?fixtures=1');
  await page.getByRole('button', { name: /tune in/i }).click();
  await expect(page.getByTestId('player-stage')).toBeVisible();
}

async function assertNoOverlap(page: Page) {
  const stage = await page.getByTestId('player-stage').boundingBox();
  expect(stage).not.toBeNull();
  expect(stage!.width).toBeGreaterThanOrEqual(200);
  expect(stage!.height).toBeGreaterThanOrEqual(200);
  // Anything visible whose box intersects the stage must be the stage itself or inside it (no sibling overlays).
  const offenders = await page.evaluate(() => {
    const stageEl = document.querySelector('[data-testid="player-stage"]') as HTMLElement;
    const s = stageEl.getBoundingClientRect();
    const bad: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      if (el === stageEl || stageEl.contains(el) || el.contains(stageEl)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none' && cs.backgroundColor === 'rgba(0, 0, 0, 0)') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const overlaps = r.left < s.right - 1 && r.right > s.left + 1 && r.top < s.bottom - 1 && r.bottom > s.top + 1;
      if (overlaps && !el.matches('html, body, #root') && !el.contains(stageEl)) {
        // Layout ancestors/wrappers that merely contain the stage were skipped above; this is a true sibling-ish overlap.
        const ownPaint = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || el.childNodes.length > 0 && Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim());
        if (ownPaint) bad.push(`${el.tagName.toLowerCase()}.${el.className}`);
      }
    }
    return bad;
  });
  expect(offenders, `elements overlapping the player: ${offenders.join(', ')}`).toEqual([]);
}

test('watch: no overlap in default, bar-visible, and after number entry', async ({ page }) => {
  await tuneIn(page);
  await assertNoOverlap(page);
  await page.mouse.move(200, 200);
  await page.waitForTimeout(400);
  await assertNoOverlap(page);
  await page.keyboard.type('204');
  await page.waitForTimeout(300);
  await assertNoOverlap(page);
});

test('watch: guide panel squeezes the player instead of covering it', async ({ page }) => {
  await tuneIn(page);
  await page.keyboard.press('g');
  await page.waitForTimeout(500);
  if (page.url().includes('/guide')) return; // small-phone fallback: full-screen guide route (no player shown)
  await assertNoOverlap(page);
});
