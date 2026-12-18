import type { Slot } from '../../shared/contract';

export interface PicksLoopVideo {
  videoId: string;
  durationSec: number;
  title: string;
  thumbnailUrl: string;
  creatorChannelId: string;
  creatorTitle: string;
}

export function picksWindow(videos: readonly PicksLoopVideo[], loopEpoch: number, from: number, to: number, minimumSlots = 0): Slot[] {
  if (!videos.length || to <= from) return [];
  const durations = videos.map(({ durationSec }) => durationSec * 1000);
  const period = durations.reduce((sum, duration) => sum + duration, 0);
  if (period <= 0) return [];
  // Floor division works for requests on either side of the epoch.
  let start = loopEpoch + Math.floor((from - loopEpoch) / period) * period;
  let index = 0;
  while (start + durations[index] <= from) start += durations[index++];
  const slots: Slot[] = [];
  while (start < to || slots.length < minimumSlots) {
    const video = videos[index];
    const end = start + durations[index];
    slots.push({
      videoId: video.videoId, title: video.title, thumbnailUrl: video.thumbnailUrl, start, end,
      creator: { channelId: video.creatorChannelId, title: video.creatorTitle },
    });
    start = end;
    index = (index + 1) % videos.length;
  }
  return slots;
}
