export const YTPlayerState = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

export type YTPlayerStateValue = (typeof YTPlayerState)[keyof typeof YTPlayerState];

export interface YTPlayerVars {
  autoplay?: 0 | 1;
  controls?: 0 | 1;
  enablejsapi?: 0 | 1;
  iv_load_policy?: 1 | 3;
  origin?: string;
  playsinline?: 0 | 1;
  rel?: 0 | 1;
  start?: number;
}

export interface YTPlayerEvents {
  onReady?: (event: { target: YTPlayer }) => void;
  onStateChange?: (event: { target: YTPlayer; data: YTPlayerStateValue }) => void;
  onError?: (event: { target: YTPlayer; data: number }) => void;
}

export interface YTPlayerOptions {
  host?: string;
  width?: string | number;
  height?: string | number;
  videoId?: string;
  playerVars?: YTPlayerVars;
  events?: YTPlayerEvents;
}

export interface YTPlayer {
  loadVideoById(options: { videoId: string; startSeconds?: number; endSeconds?: number }): void;
  cueVideoById?(options: { videoId: string; startSeconds?: number; endSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getVolume?(): number;
  setVolume?(volume: number): void;
  getCurrentTime(): number;
  getPlayerState(): YTPlayerStateValue;
  getIframe?(): HTMLIFrameElement | null;
  destroy(): void;
}

export interface YTNamespace {
  Player: new (element: HTMLElement | string, options: YTPlayerOptions) => YTPlayer;
  PlayerState?: typeof YTPlayerState;
}
