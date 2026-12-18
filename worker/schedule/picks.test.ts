import { expect, test } from 'vitest';
import { picksWindow } from './picks';

const videos = [
  { videoId: 'first', durationSec: 2, title: 'First', thumbnailUrl: '', creatorChannelId: 'one', creatorTitle: 'One' },
  { videoId: 'second', durationSec: 3, title: 'Second', thumbnailUrl: '', creatorChannelId: 'two', creatorTitle: 'Two' },
];

test('uses the same loop phases before and after the anchor and across several cycles', () => {
  const epoch = 30_000;
  const slots = picksWindow(videos, epoch, 28_900, 42_000);
  expect(slots.map(({ videoId, start, end }) => [videoId, start, end])).toEqual([
    ['second', 27000, 30000], ['first', 30000, 32000], ['second', 32000, 35000],
    ['first', 35000, 37000], ['second', 37000, 40000], ['first', 40000, 42000],
  ]);
  expect(picksWindow(videos, epoch, 37_000, 40_000)).toEqual([slots[4]]);
  expect(picksWindow(videos, epoch, 39_000, 40_000, 2)).toEqual(slots.slice(4));
  expect(picksWindow([], epoch, 39_000, 40_000)).toEqual([]);
  expect(picksWindow(videos, epoch, 40_000, 40_000)).toEqual([]);
});

test('loops one video and returns its next slot even if the video exceeds the requested window', () => {
  const video = { ...videos[0], durationSec: 36000 };
  const slots = picksWindow([video], 1000, 36_002_000, 36_003_000, 2);
  expect(slots.map(({ start, end }) => [start, end])).toEqual([[36_001_000, 72_001_000], [72_001_000, 108_001_000]]);
  expect(slots.every(({ videoId }) => videoId === video.videoId)).toBe(true);
  expect(picksWindow([{ ...video, durationSec: 0 }], 1000, 2000, 3000)).toEqual([]);
});
