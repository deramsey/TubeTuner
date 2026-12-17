import type { Slot, SlotCreator } from '../../shared/contract';
import { DAY_MS, hash32, shuffle } from './engine';
import type { ScheduleVideo } from './engine';

interface MixCreator {
  creator: SlotCreator;
  videos: readonly Pick<ScheduleVideo, 'id' | 'durationSec'>[];
}

type MixSlot = Pick<Slot, 'videoId' | 'start' | 'end'> & { creator: SlotCreator };
type PreviousSlot = Pick<Slot, 'videoId' | 'end' | 'creator'>;

function byId(left: string, right: string) {
  return left < right ? -1 : Number(left > right);
}

export function buildMixDay(
  mixId: string,
  day: string,
  salt: string,
  library: readonly MixCreator[],
  previous: readonly PreviousSlot[] = [],
) {
  const midnight = Date.parse(day + 'T00:00:00Z');
  const last = previous.at(-1);
  const startAt = Math.max(midnight, last?.end ?? midnight);
  const slots: MixSlot[] = [];
  const seed = hash32(mixId + '|' + day + '|' + salt);
  const queues = [...library].sort((a, b) => byId(a.creator.channelId, b.creator.channelId))
    .map(({ creator, videos }) => {
      const sorted = videos.filter(({ durationSec }) => Number.isSafeInteger(durationSec) && durationSec > 0)
        .sort((a, b) => byId(a.id, b.id));
      return { creator, sorted, order: sorted, cursor: sorted.length, cycle: 0 };
    }).filter(({ sorted }) => sorted.length > 0);
  if (!queues.length) return { startAt, slots };

  const totalSeconds = queues.reduce((total, { sorted }) =>
    sorted.reduce((sum, video) => sum + video.durationSec, total), 0);
  const aired = new Set(previous.map((slot) => slot.videoId));
  const preferUnaired = totalSeconds * 1000 > 2 * DAY_MS;
  let lastCreator = last?.creator?.channelId;
  let lastVideo = last?.videoId;
  let start = startAt;

  for (let round = 0; start < midnight + DAY_MS; round++) {
    const order = shuffle(queues, hash32(seed + '|round|' + round));
    if (order.length > 1 && order[0].creator.channelId === lastCreator) {
      [order[0], order[1]] = [order[1], order[0]];
    }

    for (const queue of order) {
      if (start >= midnight + DAY_MS) break;
      if (queue.cursor === queue.order.length) {
        const shuffled = shuffle(queue.sorted, hash32(seed + '|' + queue.creator.channelId + '|' + queue.cycle));
        queue.order = queue.cycle === 0 && preferUnaired
          ? [...shuffled.filter((video) => !aired.has(video.id)), ...shuffled.filter((video) => aired.has(video.id))]
          : shuffled;
        if (queue.order.length > 1 && queue.order[0].id === lastVideo) {
          [queue.order[0], queue.order[1]] = [queue.order[1], queue.order[0]];
        }
        queue.cycle++;
        queue.cursor = 0;
      }
      const video = queue.order[queue.cursor++];
      const end = start + video.durationSec * 1000;
      slots.push({ videoId: video.id, creator: queue.creator, start, end });
      start = end;
      lastCreator = queue.creator.channelId;
      lastVideo = video.id;
    }
  }
  return { startAt, slots };
}
