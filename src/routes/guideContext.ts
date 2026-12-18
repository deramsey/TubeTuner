import type { Channel, Lineup, Slot } from '../../shared/contract';

export interface GuideSelection {
  channel: Channel;
  slot: Slot | null;
}

export interface GuideContext {
  selection: GuideSelection | null;
  select: (selection: GuideSelection) => void;
  tune: (channelNumber: number) => void;
  serverTime: { now: number; error: Error | null; synced: boolean; retry: () => void };
  lineupResult: { data: Lineup | null; error: Error | null; loading: boolean; refresh: () => void };
  playingChannelNumber?: number;
  playingVideoId?: string;
  favorites: number[];
}
