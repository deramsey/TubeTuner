/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { expect, test } from 'vitest';
import type { AdminChannel, Genre } from '../../shared/contract';
import type { Bindings } from '../env';

const bindings = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[]; TEST_INSERT_ONLY_SEED: string };
const origin = 'https://seed-preservation.example.test';

test('D1 seed reruns preserve admin genre names and added memberships', async () => {
  const db = bindings.DB;
  await applyD1Migrations(db, bindings.TEST_MIGRATIONS);
  const statements = bindings.TEST_INSERT_ONLY_SEED.split('\n').filter((line) => line.startsWith('INSERT INTO'));
  const seed = () => db.batch(statements.map((statement) => db.prepare(statement)));
  await seed();
  const login = await SELF.fetch(origin + '/api/admin/login', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: bindings.ADMIN_TOKEN }),
  });
  expect(login.status).toBe(204);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const admin = (path: string, method = 'GET', value?: object) => SELF.fetch(origin + '/api/admin' + path, {
    method, headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  expect((await admin('/genres/science', 'PATCH', { name: 'Admin Science' })).status).toBe(200);
  expect((await admin('/genres', 'POST', {
    slug: 'ambient', name: 'Ambient', numberBlock: 1100, color: '#356', icon: 'compass',
  })).status).toBe(201);
  const id = 'UCabcdefghijklmnopqrstuv';
  expect((await admin('/channels/' + id, 'PATCH', {
    genres: ['science', 'ambient'],
  })).status).toBe(200);
  await seed();
  await seed();
  const genres = await (await admin('/genres')).json<Genre[]>();
  expect(genres.find((genre) => genre.slug === 'science')?.name).toBe('Admin Science');
  expect(genres.find((genre) => genre.slug === 'ambient')?.name).toBe('Ambient');
  const channels = await (await admin('/channels')).json<AdminChannel[]>();
  expect(channels.find((channel) => channel.id === id)?.genres).toEqual(['science', 'ambient']);
});
