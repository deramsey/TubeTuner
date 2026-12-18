import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

interface FakeVideo {
  videoId: string; position: number; title: string; durationSec: number; thumbnailUrl: null;
  creatorChannelId: string; creatorTitle: string; embeddable: boolean; checkedAt: number; reason: null;
}
interface FakeChannel {
  id: string; number: number; name: string; color: string; icon: string; enabled: boolean;
  starts_on: string | null; ends_on: string | null; active: boolean; videos: FakeVideo[];
  loop_epoch: number; created_at: number; updated_at: number;
}

test('create Picks, validate links, reorder and manage a seasonal loop', async ({ page }) => {
  let channels: FakeChannel[] = [];
  let lastInputs: string[] = [];
  const video = (videoId: string): FakeVideo => ({
    videoId, position: 1, title: `Title ${videoId}`, durationSec: 90, thumbnailUrl: null,
    creatorChannelId: 'creator', creatorTitle: 'Creator', embeddable: true, checkedAt: Date.now(), reason: null,
  });
  await page.route('**/api/admin/picks**', async (route) => {
    const request = route.request();
    const method = request.method();
    if (method === 'GET') return route.fulfill({ json: channels });
    if (method === 'POST') {
      const body = request.postDataJSON();
      const created: FakeChannel = {
        id: 'picks:one', number: body.number ?? 9001, name: body.name, color: body.color, icon: body.icon,
        enabled: body.enabled, starts_on: body.starts_on, ends_on: body.ends_on, active: false, videos: [],
        loop_epoch: 0, created_at: 0, updated_at: 0,
      };
      channels.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (method === 'DELETE') {
      channels = [];
      return route.fulfill({ status: 204 });
    }
    const current = channels[0]!;
    if (method === 'PATCH') {
      const updated = { ...current, ...request.postDataJSON() };
      channels = [updated];
      return route.fulfill({ json: updated });
    }
    lastInputs = request.postDataJSON().videos as string[];
    if (lastInputs.includes('quota')) return route.fulfill({ status: 429, json: { error: { message: 'YouTube quota is exhausted.' } } });
    const results = lastInputs.map((input) => input === 'bad'
      ? { input, ok: false, reason: 'not_embeddable' }
      : { input, videoId: input, ok: true });
    const accepted = results.filter((result) => result.ok);
    const applied = lastInputs.length === 0 || accepted.length > 0;
    const updated = applied ? { ...current, videos: accepted.map((result, index) => ({ ...video(result.input), position: index + 1 })) } : current;
    channels = [updated];
    return route.fulfill({ json: { channel: updated, applied, results } });
  });
  await page.route('**/api/admin/genres', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/admin/channels', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/admin/ingest', (route) => route.fulfill({ json: { log: [], quota: { day: 'today', used: 0, limit: 10000 }, flaggedVideos: [] } }));
  await page.goto('/admin');
  const picks = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Picks channels' }) }).last();
  const create = picks.locator('.admin-genre-add');
  await create.getByLabel('Name', { exact: true }).fill('Winter Picks');
  await create.getByLabel('Channel number').fill('9002');
  await create.getByLabel('Icon').selectOption('palette');
  await create.getByLabel('Start date (UTC)').fill('2099-01-01');
  await create.getByLabel('End date (UTC)').fill('2099-12-31');
  await create.getByLabel('Enabled', { exact: true }).check();
  await create.getByRole('button', { name: 'Create Picks channel' }).click();
  const channel = picks.locator('.admin-genre-item').filter({ has: page.getByRole('heading', { name: 'Winter Picks' }) });
  await expect(channel).toContainText('Scheduled');
  await expect(channel).toContainText('2099-01-01');
  await channel.getByText('Manage loop (0 videos)').click();
  const links = channel.getByLabel('YouTube links, one per line');
  await links.fill('one\ntwo\nbad');
  await channel.getByRole('button', { name: 'Validate and save loop' }).click();
  await expect(channel.getByRole('status')).toContainText('Loop saved');
  await expect(channel.getByRole('list', { name: 'Validation results' })).toContainText('bad: Not embeddable');
  await expect(channel).toContainText('Total loop length: 0h 3m 0s');
  const targets = await channel.locator('.admin-picks-video-list button').evaluateAll((buttons) =>
    buttons.map((button) => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })));
  expect(targets.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);
  await links.fill('quota');
  await channel.getByRole('button', { name: 'Validate and save loop' }).click();
  await expect(channel.getByRole('alert')).toContainText('YouTube quota is exhausted');
  await expect(links).toHaveValue('quota');
  expect(channels[0]!.videos).toHaveLength(2);
  await links.fill('');
  await channel.getByRole('button', { name: 'Move Title two up' }).click();
  await channel.getByRole('button', { name: 'Validate and save loop' }).click();
  expect(lastInputs).toEqual(['two', 'one']);
  await channel.getByRole('button', { name: 'Remove Title one' }).click();
  await channel.getByRole('button', { name: 'Validate and save loop' }).click();
  expect(lastInputs).toEqual(['two']);
  await channel.getByRole('button', { name: 'Remove Title two' }).click();
  await links.fill('bad');
  await channel.getByRole('button', { name: 'Validate and save loop' }).click();
  await expect(channel.getByRole('status')).toContainText('existing loop was not changed');
  expect(channels[0]!.videos).toHaveLength(1);
  await channel.getByRole('button', { name: 'Edit Winter Picks' }).click();
  await channel.getByLabel('Enabled', { exact: true }).uncheck();
  await channel.getByRole('button', { name: 'Save channel' }).click();
  await expect(channel).toContainText('Disabled');
  const violations = await new AxeBuilder({ page }).analyze();
  expect(violations.violations).toEqual([]);
  page.once('dialog', (dialog) => dialog.accept());
  await channel.getByRole('button', { name: 'Delete Winter Picks' }).click();
  await expect(channel).toHaveCount(0);
});
