import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildSeedSql, deriveUploadsPlaylistId, validateSeed, type SeedChannel, type SeedGenre } from './build-seed';

const here = dirname(fileURLToPath(import.meta.url));

const SAMPLE_GENRES: SeedGenre[] = [
  { slug: 'science', name: 'Science & Nature', number_block: 100, color: '#22D3EE', icon: 'atom', sort_order: 1 },
  { slug: 'makers', name: 'DIY & Makers', number_block: 700, color: '#EAB308', icon: 'hammer', sort_order: 2 },
];

const SAMPLE_CHANNELS: SeedChannel[] = [
  {
    channel_id: 'UCHnyfMqiRRG1u-2MsSQLbXA',
    handle: '@veritasium',
    title: 'Veritasium',
    primary_genre: 'science',
    genres: ['science'],
    number: 101,
  },
  {
    channel_id: 'UCjgpFI5dU-D1-kh9H1muoxQ',
    handle: '@Iliketomakestuff',
    title: "Bob's Makers",
    primary_genre: 'makers',
    genres: ['makers', 'science'],
    number: 701,
  },
];

describe('seed/genres.json', () => {
  it('defines 8-10 valid launch genres with no kids or news genre', () => {
    const genres = JSON.parse(readFileSync(resolve(here, 'genres.json'), 'utf8')) as SeedGenre[];
    expect(genres.length).toBeGreaterThanOrEqual(8);
    expect(genres.length).toBeLessThanOrEqual(10);
    expect(genres.some((g) => g.slug.includes('kid') || g.slug.includes('news'))).toBe(false);
    expect(() => validateSeed(genres, [])).not.toThrow();
  });
});

describe('seed/candidates.json', () => {
  it('includes every starter_channels.txt URL verbatim and covers all 10 genres cleanly', () => {
    const genres = JSON.parse(readFileSync(resolve(here, 'genres.json'), 'utf8')) as SeedGenre[];
    const genreSlugs = new Set(genres.map((g) => g.slug));
    const starters = readFileSync(resolve(here, 'starter_channels.txt'), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const candidates = JSON.parse(readFileSync(resolve(here, 'candidates.json'), 'utf8')) as Array<{
      input: string;
      primary_genre: string;
      genres: string[];
      starter: boolean;
    }>;

    const candidateInputs = new Set(candidates.map((c) => c.input));
    expect(candidateInputs.size).toBe(candidates.length);
    for (const url of starters) {
      expect(candidateInputs.has(url), `Missing starter URL: ${url}`).toBe(true);
    }

    const counts = new Map<string, number>();
    for (const c of candidates) {
      expect(genreSlugs.has(c.primary_genre), `Unknown primary_genre: ${c.primary_genre}`).toBe(true);
      expect(c.genres).toContain(c.primary_genre);
      for (const g of c.genres) expect(genreSlugs.has(g), `Unknown genre: ${g}`).toBe(true);
      counts.set(c.primary_genre, (counts.get(c.primary_genre) ?? 0) + 1);
    }

    for (const g of genres) {
      expect(counts.get(g.slug) ?? 0, `Genre ${g.slug} needs >= 4 candidates`).toBeGreaterThanOrEqual(4);
    }
    expect(candidates.length).toBeGreaterThanOrEqual(85);
  });
});

describe('buildSeedSql', () => {
  it('derives uploads playlist ID from UC channel ID', () => {
    expect(deriveUploadsPlaylistId('UCHnyfMqiRRG1u-2MsSQLbXA')).toBe('UUHnyfMqiRRG1u-2MsSQLbXA');
  });

  it('produces idempotent SQL with escaped single quotes', () => {
    const sql = buildSeedSql(SAMPLE_GENRES, SAMPLE_CHANNELS, 1_700_000_000_000);
    expect(sql).not.toMatch(/^(BEGIN|COMMIT|SAVEPOINT|ROLLBACK)\b/im); // remote D1 rejects these
    expect(sql).toContain('ON CONFLICT(slug) DO NOTHING');
    expect(sql).toContain('ON CONFLICT(id) DO NOTHING');
    expect(sql).not.toMatch(/\b(?:UPDATE SET|DELETE FROM)\b/);
    expect(sql).toContain("'Bob''s Makers'");
    expect(sql).toContain('UUHnyfMqiRRG1u-2MsSQLbXA');
  });

  it('preserves existing genre names and every admin-selected assignment on an insert-only rerun', () => {
    const db = new DatabaseSync(':memory:');
    const migrations = resolve(here, '../migrations');
    try {
      for (const file of readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()) {
        db.exec(readFileSync(resolve(migrations, file), 'utf8'));
      }
      const timestamp = 1_700_000_000_000;
      const existing = SAMPLE_CHANNELS[0]!.channel_id;
      const custom = { slug: 'ambient', name: 'Seeded title', number_block: 1100, color: '#111', icon: 'compass' };
      db.exec(buildSeedSql(SAMPLE_GENRES, SAMPLE_CHANNELS.slice(0, 1), timestamp));
      db.exec(`
        INSERT INTO genres (slug, name, number_block, color, icon) VALUES ('ambient', 'My Ambient', 1100, '#345', 'palette');
        UPDATE genres SET name = 'My Science' WHERE slug = 'science';
      `);
      db.prepare("UPDATE channels SET number = 1101, primary_genre = 'ambient', title = 'My creator' WHERE id = ?").run(existing);
      db.prepare("DELETE FROM channel_genres WHERE channel_id = ? AND genre_slug = 'science'").run(existing);
      db.prepare("INSERT INTO channel_genres (channel_id,genre_slug) VALUES (?, 'ambient')").run(existing);
      const sql = buildSeedSql([...SAMPLE_GENRES, custom], SAMPLE_CHANNELS, timestamp);
      db.exec(sql);
      db.exec(sql);
      expect(db.prepare("SELECT name, color, icon FROM genres WHERE slug = 'ambient'").get())
        .toEqual({ name: 'My Ambient', color: '#345', icon: 'palette' });
      expect(db.prepare("SELECT name FROM genres WHERE slug = 'science'").get()).toEqual({ name: 'My Science' });
      expect(db.prepare('SELECT number, primary_genre, title FROM channels WHERE id = ?').get(existing))
        .toEqual({ number: 1101, primary_genre: 'ambient', title: 'My creator' });
      expect(db.prepare('SELECT genre_slug FROM channel_genres WHERE channel_id = ?').all(existing))
        .toEqual([{ genre_slug: 'ambient' }]);
      expect(db.prepare('SELECT genre_slug FROM channel_genres WHERE channel_id = ? ORDER BY genre_slug')
        .all(SAMPLE_CHANNELS[1]!.channel_id)).toEqual([{ genre_slug: 'makers' }, { genre_slug: 'science' }]);

      db.exec(buildSeedSql(SAMPLE_GENRES, SAMPLE_CHANNELS, timestamp, { reset: true }));
      expect(db.prepare("SELECT name FROM genres WHERE slug = 'science'").get()).toEqual({ name: 'Science & Nature' });
      expect(db.prepare("SELECT name FROM genres WHERE slug = 'ambient'").get()).toEqual({ name: 'My Ambient' });
      expect(db.prepare('SELECT genre_slug FROM channel_genres WHERE channel_id = ?').all(existing))
        .toEqual([{ genre_slug: 'science' }]);
    } finally {
      db.close();
    }
  });

  it('generates overwrite and membership cleanup statements only in reset mode', () => {
    const sql = buildSeedSql(SAMPLE_GENRES, SAMPLE_CHANNELS, 1_700_000_000_000, { reset: true });
    expect(sql).toContain('ON CONFLICT(slug) DO UPDATE SET');
    expect(sql).toContain('ON CONFLICT(id) DO UPDATE SET');
    expect(sql).toContain('DELETE FROM channel_genres');
  });

  it('rejects channel numbers outside their primary genre block', () => {
    expect(() =>
      validateSeed(SAMPLE_GENRES, [
        { ...SAMPLE_CHANNELS[0]!, number: 201 },
      ]),
    ).toThrow(/outside primary_genre/);
  });

  it('rejects duplicate channel numbers, duplicate IDs, and missing primary_genre in genres[]', () => {
    expect(() =>
      validateSeed(SAMPLE_GENRES, [
        SAMPLE_CHANNELS[0]!,
        { ...SAMPLE_CHANNELS[1]!, primary_genre: 'science', genres: ['science'], number: 101 },
      ]),
    ).toThrow(/Duplicate channel number/);

    expect(() =>
      validateSeed(SAMPLE_GENRES, [
        SAMPLE_CHANNELS[0]!,
        { ...SAMPLE_CHANNELS[0]!, number: 102 },
      ]),
    ).toThrow(/Duplicate channel_id/);

    expect(() =>
      validateSeed(SAMPLE_GENRES, [
        { ...SAMPLE_CHANNELS[1]!, genres: ['science'] },
      ]),
    ).toThrow(/must include primary_genre/);
  });
});
