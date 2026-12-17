import { describe, expect, test } from 'vitest';
import { DAY_MS } from './engine';
import { buildMixDay } from './mix';

const day = '2026-12-18';
const midnight = Date.parse(day);
const make = (id: string, count: number, durationSec: number) => ({
  creator: { channelId: id, channelNumber: id.charCodeAt(0), title: 'Creator ' + id },
  videos: Array.from({ length: count }, (_, index) => ({ id: id + index, durationSec })),
});

describe('creator-first mix schedule', () => {
  test('gives a 500-video creator the same slots per round as two 30-video creators', () => {
    const large = make('a', 500, 181);
    const small = make('b', 30, 181);
    const secondary = make('c', 30, 181);
    const result = buildMixDay('mix:science', day, 'salt', [large, small, secondary]);
    expect(result.slots.length).toBeGreaterThan(90);
    const counts = [large, small, secondary].map(({ creator }) =>
      result.slots.filter((slot) => slot.creator.channelId === creator.channelId).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(new Set(result.slots.filter(({ creator }) => creator.channelId === 'a').map(({ videoId }) => videoId)).size)
      .toBe(counts[0]);
    const creators = result.slots.map((slot) => slot.creator.channelId);
    expect(creators.every((creator, index) => creator !== creators[index - 1])).toBe(true);
    for (let index = 0; index + 3 <= creators.length; index += 3) {
      expect(new Set(creators.slice(index, index + 3)).size).toBe(3);
    }
  });

  test('locks the seeded order and ignores input ordering', () => {
    const library = [make('c', 3, 7000), make('b', 4, 7000), make('a', 5, 7000)];
    const result = buildMixDay('mix:science', day, 'salt', library);
    expect(result.slots.slice(0, 6).map(({ videoId }) => videoId)).toEqual(['c1', 'a2', 'b1', 'c0', 'b2', 'a3']);
    expect(buildMixDay('mix:science', day, 'salt', [...library].reverse()
      .map((entry) => ({ ...entry, videos: [...entry.videos].reverse() })))).toEqual(result);
    expect(result.slots[0].creator).toEqual(library.find(({ creator }) => creator.channelId === result.slots[0].creator.channelId)?.creator);
  });

  test('continues spill-over and changes creators when the new day would start with the same creator', () => {
    const library = [make('a', 4, 7000), make('b', 4, 7000), make('c', 4, 7000)];
    const initial = buildMixDay('mix:science', day, 'salt', library).slots[0];
    const last = { ...initial, start: midnight - 2000, end: midnight + 5000 };
    const result = buildMixDay('mix:science', day, 'salt', library, [last]);
    expect(result.startAt).toBe(last.end);
    expect(result.slots[0].start).toBe(last.end);
    expect(result.slots[0].creator.channelId).not.toBe(last.creator.channelId);
    expect(result.slots.at(-1)!.start).toBeLessThan(midnight + DAY_MS);
    expect(result.slots.at(-1)!.end).toBeGreaterThanOrEqual(midnight + DAY_MS);
  });

  test('prefers unaired videos for every creator if the mix has over two days of airtime', () => {
    const library = ['a', 'b', 'c'].map((creator) => make(creator, 12, 7200));
    const previous = library.flatMap(({ creator, videos }) => videos.slice(0, 2)
      .map(({ id }) => ({ creator, videoId: id, end: midnight })));
    const result = buildMixDay('mix:science', day, 'salt', library, previous);
    expect(result.slots.some(({ videoId }) => previous.some((slot) => slot.videoId === videoId))).toBe(false);
  });

  test('handles empty or tiny catalogs and avoids repeating the last video across shuffles', () => {
    expect(buildMixDay('mix:science', day, 'salt', [make('z', 1, 0), make('a', 0, 2)]).slots).toEqual([]);
    const onlyVideo = make('z', 1, 7200);
    const only = buildMixDay('mix:science', day, 'salt', [onlyVideo], [{ videoId: 'z0', end: midnight - 1 }]);
    expect(only.slots).toHaveLength(12);
    expect(new Set(only.slots.map((slot) => slot.videoId))).toEqual(new Set(['z0']));
    const two = make('z', 2, 7200);
    const first = buildMixDay('mix:science', day, 'salt', [two]).slots[0];
    const result = buildMixDay('mix:science', day, 'salt', [two], [{ ...first, end: midnight }]);
    expect(result.slots[0].videoId).not.toBe(first.videoId);
    expect(result.slots.every((slot, index) => slot.videoId !== result.slots[index - 1]?.videoId)).toBe(true);
  });
});
