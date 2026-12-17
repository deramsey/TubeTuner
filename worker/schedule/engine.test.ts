import { describe, expect, test } from 'vitest';
import { buildDay, DAY_MS, hash32, shuffle, slotAt } from './engine';

const day = '2026-12-18';
const midnight = Date.parse(day);
const video = (id: string, durationSec = 7000) => ({ id, durationSec, title: id, thumbnailUrl: '' });

describe('deterministic scheduler', () => {
  test('locks the hash and shuffle to fixed seeds', () => {
    expect(hash32('channel|2026-12-18|salt')).toBe(1269957736);
    expect(shuffle([0, 1, 2, 3, 4], 42)).toEqual([0, 4, 2, 1, 3]);
    expect(shuffle([], 42)).toEqual([]);
  });

  test('sorts IDs, cycles through tiny libraries, and avoids consecutive plays', () => {
    const input = [video('b'), video('a'), video('c')];
    const result = buildDay('channel', day, 'salt', input);
    expect(result).toEqual(buildDay('channel', day, 'salt', [...input].reverse()));
    expect(result.slots.slice(0, 6).map((slot) => slot.videoId)).toEqual(['a', 'c', 'b', 'c', 'a', 'b']);
    expect(result.slots[0].start).toBe(midnight);
    for (let i = 1; i < result.slots.length; i++) {
      expect(result.slots[i].videoId).not.toBe(result.slots[i - 1].videoId);
      expect(result.slots[i].start).toBe(result.slots[i - 1].end);
    }
    expect(result.slots.at(-1)?.start).toBeLessThan(midnight + DAY_MS);
    expect(result.slots.at(-1)?.end).toBeGreaterThanOrEqual(midnight + DAY_MS);
  });

  test('supports a single video, missing data, and an empty previous schedule', () => {
    const previous = { startAt: midnight - DAY_MS, slots: [] };
    const single = buildDay('channel', day, 'salt', [video('v', 7200), video('x', 0), video('y', 3.1)], previous);
    expect(single.slots).toHaveLength(12);
    expect(single.slots.every((slot) => slot.videoId === 'v')).toBe(true);
    expect(single.slots.at(-1)?.end).toBe(midnight + DAY_MS);
    expect(buildDay('channel', day, 'salt', [])).toEqual({ startAt: midnight, slots: [] });
  });

  test('looks up spill-over and treats slot ends as exclusive', () => {
    const previous = buildDay('c', '2026-12-17', 'salt', [video('y')]);
    const today = buildDay('c', day, 'salt', [video('t')], previous);
    expect(today.startAt).toBe(previous.slots.at(-1)?.end);
    expect(today.startAt).toBeGreaterThan(midnight);
    expect(slotAt(today, midnight, previous)).toEqual(previous.slots.at(-1));
    expect(slotAt(today, midnight)).toBeUndefined();
    expect(slotAt(today, today.startAt, previous)).toEqual(today.slots[0]);
    expect(slotAt(today, today.slots[0].end)).toEqual(today.slots[1]);
    expect(slotAt(today, today.slots.at(-1)!.end)).toBeUndefined();
  });

  test('swaps the first two videos when the previous day ended on the first pick', () => {
    const library = [video('a'), video('b')];
    const dayWithoutSpill = buildDay('c', day, 'salt', library);
    const priorVideo = dayWithoutSpill.slots[0].videoId;
    const previous = buildDay('c', '2026-12-17', 'salt', [video(priorVideo)]);
    const today = buildDay('c', day, 'salt', library, previous);
    expect(today.slots[0].videoId).not.toBe(priorVideo);
  });

  test('prioritizes unaired videos with more than twice the daily airtime', () => {
    const previous = buildDay('c', '2026-12-17', 'salt', [video('y')]);
    const others = Array.from({ length: 25 }, (_, index) => video(String(index)));
    const today = buildDay('c', day, 'salt', [video('y'), ...others], previous);
    expect(today.slots.every((slot) => slot.videoId !== 'y')).toBe(true);
  });
});
