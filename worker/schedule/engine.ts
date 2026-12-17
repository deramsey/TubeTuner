import type { Slot } from '../../shared/contract';

export const DAY_MS = 86_400_000;

export interface ScheduleVideo {
  id: string;
  durationSec: number;
  title: string;
  thumbnailUrl: string;
}

export interface ScheduleDay {
  startAt: number;
  slots: Slot[];
}

export function hash32(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}

export function shuffle<T>(values: readonly T[], seed: number): T[] {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let random = Math.imul(seed ^ (seed >>> 15), seed | 1);
    random ^= random + Math.imul(random ^ (random >>> 7), random | 61);
    const j = Math.floor((((random ^ (random >>> 14)) >>> 0) / 4294967296) * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function buildDay(
  channelId: string,
  day: string,
  salt: string,
  library: readonly ScheduleVideo[],
  previous?: ScheduleDay,
): ScheduleDay {
  const midnight = Date.parse(day + 'T00:00:00Z');
  const startAt = Math.max(midnight, previous?.slots.at(-1)?.end ?? midnight);
  const slots: Slot[] = [];
  const sorted = library.filter(({ durationSec }) => Number.isSafeInteger(durationSec) && durationSec > 0)
    .sort((left, right) => left.id < right.id ? -1 : Number(left.id > right.id));
  if (!sorted.length) return { startAt, slots };

  const seed = hash32(channelId + '|' + day + '|' + salt);
  const avoidYesterday = sorted.reduce((sum, video) => sum + video.durationSec, 0) * 1000 > 2 * DAY_MS;
  const aired = new Set(previous?.slots.map((slot) => slot.videoId));
  let lastVideo = previous?.slots.at(-1)?.videoId;
  let start = startAt;
  for (let cycle = 0; start < midnight + DAY_MS; cycle++) {
    let order = shuffle(sorted, cycle === 0 ? seed : hash32(seed + '|' + cycle));
    if (cycle === 0 && avoidYesterday) {
      order = [...order.filter((video) => !aired.has(video.id)), ...order.filter((video) => aired.has(video.id))];
    }
    if (order.length > 1 && order[0].id === lastVideo) {
      [order[0], order[1]] = [order[1], order[0]];
    }
    for (const video of order) {
      if (start >= midnight + DAY_MS) break;
      const end = start + video.durationSec * 1000;
      slots.push({ videoId: video.id, title: video.title, thumbnailUrl: video.thumbnailUrl, start, end });
      start = end;
      lastVideo = video.id;
    }
  }
  return { startAt, slots };
}

export function slotAt(day: ScheduleDay, time: number, previous?: ScheduleDay): Slot | undefined {
  const slots = time < day.startAt && previous ? previous.slots : day.slots;
  let low = 0;
  let high = slots.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const slot = slots[middle];
    if (time < slot.start) high = middle - 1;
    else if (time >= slot.end) low = middle + 1;
    else return slot;
  }
  return undefined;
}
