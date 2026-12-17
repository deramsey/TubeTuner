import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// MVP §14.10: axe reports no serious or critical issues on our UI.
for (const path of ['/', '/guide', '/browse', '/about', '/terms', '/privacy', '/channel/101']) {
  test(`axe: ${path}`, async ({ page }) => {
    await page.goto(path + (path === '/' || path.startsWith('/c') ? '?fixtures=1' : ''));
    if (path === '/') await page.getByRole('button', { name: /tune in/i }).click();
    await page.waitForTimeout(500);
    const res = await new AxeBuilder({ page }).exclude('iframe').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.nodes.length} node(s) e.g. ${v.nodes[0]?.target}`)).toEqual([]);
  });
}
