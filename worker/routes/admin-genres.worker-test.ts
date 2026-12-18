/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { beforeAll, expect, test } from 'vitest';
import type { Lineup, ScheduleResponse } from '../../shared/contract';
import type { AdminGenre } from '../db/admin-genres';
import type { Bindings } from '../env';
import { DAY_MS } from '../schedule/engine';
import { dayId, scheduleKey } from '../schedule/store';

const bindings = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[] };
const origin = 'https://admin-genres.example.test';
const customGenre = { slug: 'ambient', name: 'Ambient', color: '#357', icon: 'compass', numberBlock: 1100 };
let cookie: string;

function admin(path: string, method = 'GET', body?: object) {
  return SELF.fetch(origin + '/api/admin' + path, {
    method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function adminGenre(slug: string) {
  const response = await admin('/genres');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return (await response.json<AdminGenre[]>()).find((genre) => genre.slug === slug);
}

async function lineup() {
  const response = await SELF.fetch(origin + '/api/lineup');
  expect(response.status).toBe(200);
  return response.json<Lineup>();
}

beforeAll(async () => {
  await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS);
  const login = await SELF.fetch(origin + '/api/admin/login', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: bindings.ADMIN_TOKEN }),
  });
  expect(login.status).toBe(204);
  cookie = login.headers.get('set-cookie')!.split(';')[0];
});

test('creating a genre and assigning three live creators immediately publishes a Mix at its block', async () => {
  const baseline = await lineup();
  const created = await admin('/genres', 'POST', customGenre);
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual(customGenre);
  expect(await adminGenre('ambient')).toEqual({
    ...customGenre, channelCount: 0, liveChannelCount: 0, mixStatus: 'needs 3 more live creators',
  });
  const unassigned = await lineup();
  expect(unassigned.genres).toContainEqual(customGenre);
  expect(unassigned.version).not.toBe(baseline.version);
  expect(unassigned.channels.some(({ id }) => id === 'mix:ambient')).toBe(false);

  const db = bindings.DB;
  const now = Date.now();
  const numbers = [201, 202, 203, 204];
  await db.batch([
    db.prepare("INSERT INTO genres (slug,name,color,icon,number_block) VALUES ('tech','Tech','#fff','cpu',200)"),
    ...numbers.flatMap((number) => [
      db.prepare(`
        INSERT INTO channels (id,number,title,uploads_playlist_id,primary_genre,status,enabled,created_at,updated_at)
        VALUES (?1,?2,?1,'uploads','tech',?3,?4,?5,?5)
      `).bind('creator' + number, number, number === 204 ? 'disabled' : 'live', number === 204 ? 0 : 1, now),
      db.prepare(`
        INSERT INTO videos (id,channel_id,title,duration_sec,eligible,last_checked_at)
        SELECT ?1 || value, ?1, 'Video ' || value, 1300, 1, ?2 FROM json_each(?3)
      `).bind('creator' + number, now, JSON.stringify(Array.from({ length: 20 }, (_, i) => i))),
    ]),
  ]);

  for (const number of [201, 202, 204]) {
    const response = await admin('/channels/creator' + number, 'PATCH', { genres: ['tech', 'ambient'] });
    expect(response.status).toBe(200);
  }
  expect(await adminGenre('ambient')).toMatchObject({
    channelCount: 3, liveChannelCount: 2, mixStatus: 'needs 1 more live creator',
  });
  expect((await lineup()).channels.some(({ id }) => id === 'mix:ambient')).toBe(false);

  const moved = await admin('/channels/creator203', 'PATCH', {
    number: 1101, primaryGenre: 'ambient', genres: ['ambient'],
  });
  expect(moved.status).toBe(200);
  const live = await lineup();
  expect(live.genres).toContainEqual(customGenre);
  expect(live.channels).toContainEqual({
    id: 'mix:ambient', number: 1100, title: 'Ambient Mix', kind: 'mix',
    primaryGenre: 'ambient', genres: ['ambient'], avatarUrl: '', youtubeUrl: '',
  });
  expect(await adminGenre('ambient')).toMatchObject({ channelCount: 4, liveChannelCount: 3, mixStatus: 'active' });

  const day = dayId(now);
  const midnight = Math.floor(now / DAY_MS) * DAY_MS;
  const scheduleUrl = origin + `/api/channels/1100/schedule?from=${midnight}&to=${midnight + 3_600_000}`;
  const schedule = await SELF.fetch(scheduleUrl);
  expect(schedule.status).toBe(200);
  const former = await schedule.json<ScheduleResponse>();
  expect(former.slots).not.toHaveLength(0);
  const readSnapshot = () => db.prepare('SELECT data, expires_at FROM mix_schedule_snapshots WHERE channel_id = ? AND day = ?')
    .bind('mix:ambient', day).first();
  const getRevision = () => db.prepare("SELECT mix_revision FROM genres WHERE slug = 'ambient'").first<number>('mix_revision');
  const snapshot = await readSnapshot();
  const revision = await getRevision();
  const key = scheduleKey('mix:ambient', day, revision!);
  const cached = await bindings.CACHE.get(key);
  expect(snapshot).not.toBeNull();
  expect(cached).toBeTruthy();

  const changed = { name: 'Low Key', color: '#003355', icon: 'palette' };
  const patch = await admin('/genres/ambient', 'PATCH', changed);
  expect(patch.status).toBe(200);
  expect((await lineup()).genres).toContainEqual({ ...customGenre, ...changed });
  const renamed = await (await SELF.fetch(scheduleUrl)).json<ScheduleResponse>();
  expect(renamed.channel.title).toBe('Low Key Mix');
  expect(renamed.slots).toEqual(former.slots);
  expect(await getRevision()).toBe(revision);
  expect(await readSnapshot()).toEqual(snapshot);
  expect(await bindings.CACHE.get(key)).toBe(cached);
  expect((await admin('/genres/ambient', 'PATCH', { numberBlock: 1200 })).status).toBe(409);
});

test('validates genre fields and returns specific slug and block conflicts', async () => {
  const input = { ...customGenre, slug: 'scenic', numberBlock: 1400 };
  for (const [bad, message] of [
    [{ slug: 'all' }, 'reserved'],
    [{ slug: 'favorites' }, 'reserved'],
    [{ slug: 'Scenic_view' }, 'lowercase'],
    [{ color: 'rebeccapurple' }, 'hex color'],
    [{ icon: 'unrecognized' }, 'supported genre icon'],
    [{ numberBlock: 1450 }, 'multiple of 100'],
  ] as const) {
    const invalid = await admin('/genres', 'POST', { ...input, ...bad });
    expect(invalid.status).toBe(422);
    expect((await invalid.json<{ error: { message: string } }>()).error.message).toContain(message);
  }
  expect((await admin('/genres', 'POST', input)).status).toBe(201);
  const duplicate = await admin('/genres', 'POST', { ...input, numberBlock: 1500 });
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toMatchObject({ error: { code: 'GENRE_SLUG_CONFLICT' } });
  const overlap = await admin('/genres', 'POST', { ...input, slug: 'another' });
  expect(overlap.status).toBe(409);
  expect(await overlap.json()).toMatchObject({ error: { code: 'GENRE_BLOCK_CONFLICT' } });
  expect((await admin('/genres/scenic', 'PATCH', { color: 'red' })).status).toBe(422);
  expect((await admin('/genres/scenic', 'PATCH', { slug: 'renamed' })).status).toBe(422);
});

test('admin explains when enough live creators still have fewer than 60 eligible videos', async () => {
  const created = await admin('/genres', 'POST', { ...customGenre, slug: 'thin', numberBlock: 1600 });
  expect(created.status).toBe(201);
  await bindings.DB.prepare(`
    INSERT INTO channels (id,number,title,uploads_playlist_id,primary_genre,status,created_at,updated_at)
    VALUES ('thin1',1601,'Thin One','one','thin','live',0,0),
           ('thin2',1602,'Thin Two','two','thin','live',0,0),
           ('thin3',1603,'Thin Three','three','thin','live',0,0)
  `).run();
  expect(await adminGenre('thin')).toMatchObject({
    channelCount: 3, liveChannelCount: 3, mixStatus: 'needs more eligible videos',
  });
  expect((await lineup()).channels.some(({ id }) => id === 'mix:thin')).toBe(false);
});
