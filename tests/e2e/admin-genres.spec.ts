import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('categories can be created, edited and used for channels', async ({ page }) => {
  const genres = [
    { slug: 'science', name: 'Science', color: '#123456', icon: 'atom', numberBlock: 100, channelCount: 1, liveChannelCount: 1, mixStatus: 'needs 2 more live creators' },
    { slug: 'tech', name: 'Technology', color: '#abcdef', icon: 'chip', numberBlock: 200, channelCount: 0, liveChannelCount: 0, mixStatus: 'disabled' },
  ];
  const channels = [{ id: 'one', number: 101, title: 'Creator', handle: '@creator', avatarUrl: '', primaryGenre: 'science', genres: ['science'], status: 'live', eligibleCount: 50, lastIngestedAt: null, enabled: true }];
  await page.route('**/api/admin/genres**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: genres });
    const input = request.postDataJSON() as { slug?: string; name: string; color: string; icon: string; numberBlock: number };
    if (input.slug === 'all') return route.fulfill({ status: 422, json: { error: { message: 'The slugs all and favorites are reserved' } } });
    if (input.slug && genres.some((genre) => genre.slug === input.slug)) return route.fulfill({ status: 409, json: { error: { message: 'A genre with this slug already exists' } } });
    if (request.method() === 'POST') {
      genres.push({ ...input, slug: input.slug!, channelCount: 0, liveChannelCount: 0, mixStatus: 'needs 3 more live creators' });
      return route.fulfill({ status: 201, json: input });
    }
    const slug = request.url().split('/').pop();
    const genre = genres.find((item) => item.slug === slug)!;
    Object.assign(genre, input);
    return route.fulfill({ json: genre });
  });
  await page.route('**/api/admin/channels', (route) => route.fulfill({ json: channels }));
  await page.route('**/api/admin/channels/resolve', (route) => route.fulfill({ json: { id: 'new', title: 'New Creator', handle: '@new', avatarUrl: '', uploadsPlaylistId: 'uploads', madeForKids: false } }));
  await page.route('**/api/admin/ingest', (route) => route.fulfill({ json: { log: [], quota: { day: 'today', used: 0, limit: 10000 }, flaggedVideos: [] } }));
  await page.route('**/api/admin/picks', (route) => route.fulfill({ json: [] }));
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Categories' })).toBeVisible();
  const science = page.locator('.admin-genre-item').filter({ has: page.getByRole('heading', { name: 'Science', exact: true }) });
  await expect(science).toContainText('1 channels · 1 live');
  await expect(science).toContainText('Mix needs 2 more live creators');
  await science.getByRole('button', { name: 'Edit Science' }).click();
  await expect(science.getByLabel('Number block')).toBeDisabled();
  await science.getByLabel('Name', { exact: true }).fill('Science Updated');
  await science.getByLabel('Icon').selectOption('laugh');
  await science.getByRole('button', { name: 'Save category' }).click();
  await expect(page.getByText('Category updated.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Science Updated' })).toBeVisible();

  const add = page.getByRole('region', { name: 'Categories' }).locator('.admin-genre-add');
  await expect(add.getByLabel('Number block')).toHaveValue('300');
  await add.getByLabel('Name', { exact: true }).fill('All');
  await expect(add.getByLabel('Slug')).toHaveValue('all');
  await add.getByRole('button', { name: 'Add category' }).click();
  await expect(add.getByRole('alert')).toContainText('reserved');
  await add.getByLabel('Slug').fill('science');
  await add.getByRole('button', { name: 'Add category' }).click();
  await expect(add.getByRole('alert')).toContainText('already exists');
  await add.getByLabel('Name', { exact: true }).fill('Relaxing Music');
  await add.getByLabel('Slug').fill('relaxing-music');
  await add.getByLabel('Color (hex)').fill('#357');
  await add.getByLabel('Icon').selectOption('utensils');
  await add.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByText('Category created.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Relaxing Music' })).toBeVisible();
  await expect(add.getByLabel('Number block')).toHaveValue('400');
  await add.getByLabel('Name', { exact: true }).fill('Fresh Ideas');
  await expect(add.getByLabel('Slug')).toHaveValue('fresh-ideas');

  await page.getByLabel('Channel URL, @handle, or ID').fill('@new');
  await page.getByRole('button', { name: 'Preview channel' }).click();
  await expect(page.locator('#new-primary-genre').locator('option[value="relaxing-music"]')).toHaveText('Relaxing Music');
  await expect(page.locator('.admin-inline-fields select').first().locator('option[value="relaxing-music"]')).toHaveCount(1);
  const violations = await new AxeBuilder({ page }).analyze();
  expect(violations.violations).toEqual([]);
});
