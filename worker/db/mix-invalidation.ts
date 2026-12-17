import { DAY_MS } from '../schedule/engine';
import { dayId } from '../schedule/store';

export function invalidateChannelMixes(db: D1Database, id: string, now: number, nextGenres: string[] = []) {
  // Run these before changing or deleting the channel so the database can still read old memberships.
  const affected = `
    SELECT primary_genre FROM channels WHERE id = ?1
    UNION SELECT genre_slug FROM channel_genres WHERE channel_id = ?1
    UNION SELECT value FROM json_each(?2)
  `;
  const genres = JSON.stringify(nextGenres);
  return [
    db.prepare(`UPDATE genres SET mix_revision = mix_revision + 1 WHERE slug IN (${affected})`)
      .bind(id, genres),
    db.prepare(`DELETE FROM mix_schedule_snapshots WHERE day IN (?3, ?4)
      AND channel_id IN (SELECT 'mix:' || primary_genre FROM (${affected}))`)
      .bind(id, genres, dayId(now), dayId(now + DAY_MS)),
  ];
}
