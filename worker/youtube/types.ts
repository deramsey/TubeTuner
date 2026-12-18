export type ExcludeReason =
  | 'invalid_duration'
  | 'short_duration'
  | 'short_hashtag'
  | 'too_long'
  | 'not_embeddable'
  | 'not_public'
  | 'not_processed'
  | 'age_restricted'
  | 'made_for_kids'
  | 'live_or_upcoming'
  | 'region_blocked';

export interface ClassifyConfig {
  minDurationSec: number;
  maxDurationSec: number;
  region: string;
}

export interface ClassifyResult {
  eligible: boolean;
  reason: ExcludeReason | null;
}

export interface RawThumbnail {
  url: string;
  width?: number;
  height?: number;
}

export interface RawThumbnails {
  default?: RawThumbnail;
  medium?: RawThumbnail;
  high?: RawThumbnail;
  standard?: RawThumbnail;
  maxres?: RawThumbnail;
}

export interface RawChannelItem {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    customUrl?: string;
    publishedAt?: string;
    thumbnails?: RawThumbnails;
  };
  contentDetails?: {
    relatedPlaylists?: {
      uploads?: string;
    };
  };
  status?: {
    madeForKids?: boolean;
    selfDeclaredMadeForKids?: boolean;
    privacyStatus?: string;
    isLinked?: boolean;
  };
}

export interface RawChannelListResponse {
  items?: RawChannelItem[];
  pageInfo?: { totalResults?: number; resultsPerPage?: number };
}

export interface RawPlaylistItem {
  id: string;
  snippet?: {
    publishedAt?: string;
    title?: string;
    description?: string;
    channelId?: string;
    position?: number;
    resourceId?: {
      kind?: string;
      videoId?: string;
    };
    thumbnails?: RawThumbnails;
  };
  contentDetails?: {
    videoId?: string;
    videoPublishedAt?: string;
  };
}

export interface RawPlaylistItemsResponse {
  nextPageToken?: string;
  prevPageToken?: string;
  items?: RawPlaylistItem[];
  pageInfo?: { totalResults?: number; resultsPerPage?: number };
}

export interface RawVideoItem {
  id: string;
  snippet?: {
    publishedAt?: string;
    channelId?: string;
    title?: string;
    description?: string;
    thumbnails?: RawThumbnails;
    channelTitle?: string;
    liveBroadcastContent?: 'none' | 'upcoming' | 'live' | string;
  };
  contentDetails?: {
    duration?: string;
    regionRestriction?: {
      allowed?: string[];
      blocked?: string[];
    };
    contentRating?: {
      ytRating?: string;
    };
  };
  status?: {
    uploadStatus?: string;
    privacyStatus?: string;
    embeddable?: boolean;
    madeForKids?: boolean;
    selfDeclaredMadeForKids?: boolean;
  };
  liveStreamingDetails?: {
    actualStartTime?: string;
    actualEndTime?: string;
    scheduledStartTime?: string;
  };
}

export interface RawVideoListResponse {
  items?: RawVideoItem[];
  pageInfo?: { totalResults?: number; resultsPerPage?: number };
}

export interface YouTubeChannel {
  id: string;
  handle: string | null;
  title: string;
  description: string;
  avatarUrl: string;
  uploadsPlaylistId: string;
  madeForKids: boolean;
  youtubeUrl: string;
  publishedAt: number | null;
}

export interface YouTubeUploadItem {
  videoId: string;
  publishedAt: number | null;
  title: string;
}

export interface UploadsPage {
  items: YouTubeUploadItem[];
  nextPageToken: string | null;
  totalResults: number | null;
}

export interface YouTubeVideo {
  id: string;
  channelId: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  durationSec: number | null;
  publishedAt: number | null;
  embeddable: boolean;
  privacyStatus: string;
  uploadStatus: string;
  ageRestricted: boolean;
  madeForKids: boolean;
  liveBroadcastContent: string;
  regionAllowed: string[] | null;
  regionBlocked: string[] | null;
  channelTitle?: string;
  isArchivedLivestream: boolean;
}

export interface ChannelPreview extends YouTubeChannel {
  sampleChecked: number;
  sampleEligible: number;
  sampleMadeForKids: number;
  estimatedEligibleRatio: number;
  excludeSummary: Partial<Record<ExcludeReason, number>>;
}

export type ParsedChannelInput =
  | { kind: 'handle'; handle: string }
  | { kind: 'channelId'; channelId: string }
  | { kind: 'videoId'; videoId: string };
