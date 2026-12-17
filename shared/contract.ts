// API contract (MVP.md §8). PM-owned: changes by PR through the PM. Times are epoch ms (server time).
export interface Genre { slug: string; name: string; color: string; icon: string; numberBlock: number; }
export interface Channel {
  id: string; // YouTube channel id (UC…)
  number: number; // CouchWave channel number
  title: string; handle?: string; avatarUrl: string;
  primaryGenre: string; genres: string[]; // genre slugs
  youtubeUrl: string; // https://www.youtube.com/channel/UC…
}
export interface Slot { videoId: string; title: string; thumbnailUrl: string; start: number; end: number; }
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
