// API contract (MVP.md §8). PM-owned: changes by PR through the PM. Times are epoch ms (server time).
export interface Genre { slug: string; name: string; color: string; icon: string; numberBlock: number; }
export interface Channel {
  id: string; // YouTube channel id (UC…)
  number: number; // CouchWave channel number
  title: string; handle?: string; avatarUrl: string;
  primaryGenre: string; genres: string[]; // genre slugs
  youtubeUrl: string; // https://www.youtube.com/channel/UC… ('' for mixes: UI must not render a YouTube link)
  color?: string;
  icon?: string;
  kind?: ChannelKind; // absent = 'creator'
}
export type ChannelKind = 'creator' | 'mix' | 'picks';
/** Source creator on Mix and Picks slots. Picks creators may be outside the lineup. */
export interface SlotCreator { channelId: string; channelNumber?: number; title: string; }
export interface Slot { videoId: string; title: string; thumbnailUrl: string; start: number; end: number; creator?: SlotCreator; }
export interface Lineup { genres: Genre[]; channels: Channel[]; version: string; }
export interface NowNext { channelNumber: number; now: Slot; next: Slot; }

export interface TimeResponse { now: number; }
export interface ScheduleResponse { channel: Channel; slots: Slot[]; }
export interface GuideRow { channelNumber: number; slots: Slot[]; }
export interface GuideResponse { rows: GuideRow[]; }
export interface ReportRequest { videoId: string; channelNumber: number; errorCode: number; }
export interface ApiError { error: { code: string; message: string } }

export type ChannelStatus = 'pending' | 'live' | 'insufficient' | 'error' | 'disabled';
export interface AdminChannel extends Channel {
  enabled: boolean; status: ChannelStatus; eligibleCount: number;
  lastIngestedAt: number | null; excludeSummary: Record<string, number>;
}

export type PicksVideoReason = 'invalid_url' | 'duplicate' | 'not_found' | 'not_embeddable' | 'live'
  | 'private' | 'duration_unknown' | 'metadata_expired';

export interface PicksVideo {
  position: number;
  videoId: string;
  title: string | null;
  durationSec: number | null;
  thumbnailUrl: string | null;
  creatorChannelId: string | null;
  creatorTitle: string | null;
  embeddable: boolean;
  checkedAt: number;
  reason: PicksVideoReason | null;
}

export interface PicksAdminChannel {
  id: string;
  number: number;
  name: string;
  color: string;
  icon: string;
  enabled: boolean;
  starts_on: string | null;
  ends_on: string | null;
  loop_epoch: number;
  created_at: number;
  updated_at: number;
  active: boolean;
  videos: PicksVideo[];
}

export interface PicksVideoResult {
  input: string;
  videoId?: string;
  ok: boolean;
  reason?: PicksVideoReason;
}

export interface ReplacePicksVideosResponse {
  channel: PicksAdminChannel;
  applied: boolean;
  results: PicksVideoResult[];
}
