import { classify, parseIsoDuration } from './classify';
import { ChannelNotFoundError, QuotaExceededError, YouTubeApiError } from './errors';
import { parseChannelInput } from './parse-input';
import { MemoryQuotaLedger, QUOTA_COSTS, type QuotaLedger } from './quota';
import type {
  ChannelPreview,
  ClassifyConfig,
  ExcludeReason,
  RawChannelItem,
  RawChannelListResponse,
  RawPlaylistItemsResponse,
  RawThumbnails,
  RawVideoItem,
  RawVideoListResponse,
  UploadsPage,
  YouTubeChannel,
  YouTubeVideo,
} from './types';

const DEFAULT_BASE_URL = 'https://www.googleapis.com/youtube/v3';
const MAX_VIDEO_IDS_PER_CALL = 50;
const MAX_PLAYLIST_RESULTS = 50;

const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded', 'dailyLimitExceededUnreg']);
const RETRYABLE_REASONS = new Set(['backendError', 'rateLimitExceeded', 'userRateLimitExceeded']);

export interface YouTubeClientOptions {
  apiKey: string;
  quota?: QuotaLedger;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onUnitsSpent?: (units: number, endpoint: string) => void;
}

interface RawGoogleErrorBody {
  error?: {
    code?: number;
    message?: string;
    errors?: Array<{ reason?: string; message?: string; domain?: string }>;
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickThumbnail(thumbnails: RawThumbnails | undefined, fallback: string): string {
  return (
    thumbnails?.high?.url ??
    thumbnails?.medium?.url ??
    thumbnails?.standard?.url ??
    thumbnails?.default?.url ??
    thumbnails?.maxres?.url ??
    fallback
  );
}

function parseTimestamp(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function normalizeChannel(raw: RawChannelItem): YouTubeChannel {
  const uploadsPlaylistId = raw.contentDetails?.relatedPlaylists?.uploads ?? '';
  const customUrl = raw.snippet?.customUrl?.trim();
  const handle = customUrl ? (customUrl.startsWith('@') ? customUrl : `@${customUrl}`) : null;

  return {
    id: raw.id,
    handle,
    title: raw.snippet?.title ?? '',
    description: raw.snippet?.description ?? '',
    avatarUrl: pickThumbnail(raw.snippet?.thumbnails, ''),
    uploadsPlaylistId,
    madeForKids: raw.status?.madeForKids === true,
    youtubeUrl: `https://www.youtube.com/channel/${raw.id}`,
    publishedAt: parseTimestamp(raw.snippet?.publishedAt),
  };
}

export function normalizeVideo(raw: RawVideoItem): YouTubeVideo {
  const fallbackThumb = `https://i.ytimg.com/vi/${raw.id}/hqdefault.jpg`;
  return {
    id: raw.id,
    channelId: raw.snippet?.channelId ?? '',
    title: raw.snippet?.title ?? '',
    description: raw.snippet?.description ?? '',
    thumbnailUrl: pickThumbnail(raw.snippet?.thumbnails, fallbackThumb),
    durationSec: parseIsoDuration(raw.contentDetails?.duration),
    publishedAt: parseTimestamp(raw.snippet?.publishedAt),
    embeddable: raw.status?.embeddable === true,
    privacyStatus: raw.status?.privacyStatus ?? 'unknown',
    uploadStatus: raw.status?.uploadStatus ?? 'unknown',
    ageRestricted: raw.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted',
    madeForKids: raw.status?.madeForKids === true,
    liveBroadcastContent: raw.snippet?.liveBroadcastContent ?? 'unknown',
    regionAllowed: raw.contentDetails?.regionRestriction?.allowed ?? null,
    regionBlocked: raw.contentDetails?.regionRestriction?.blocked ?? null,
    ...(raw.snippet?.channelTitle ? { channelTitle: raw.snippet.channelTitle } : {}),
    isArchivedLivestream: Boolean(raw.liveStreamingDetails?.actualEndTime),
  };
}

function isRetryableStatus(status: number, reason: string | null): boolean {
  if (reason && QUOTA_REASONS.has(reason)) return false;
  if (reason && RETRYABLE_REASONS.has(reason)) return true;
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export class YouTubeClient {
  private readonly apiKey: string;
  private readonly quota: QuotaLedger;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onUnitsSpent?: (units: number, endpoint: string) => void;

  constructor(options: YouTubeClientOptions) {
    this.apiKey = options.apiKey;
    this.quota = options.quota ?? new MemoryQuotaLedger();
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.maxRetries = options.maxRetries ?? 2;
    this.baseDelayMs = options.baseDelayMs ?? 250;
    this.sleep = options.sleep ?? defaultSleep;
    this.onUnitsSpent = options.onUnitsSpent;
  }

  private async request<T>(
    endpoint: 'channels' | 'playlistItems' | 'videos',
    params: Record<string, string>,
    unitCost: number,
  ): Promise<T> {
    if (!this.apiKey) {
      throw new YouTubeApiError('YOUTUBE_API_KEY is not configured', {
        status: 500,
        reason: 'missingApiKey',
        retryable: false,
      });
    }

    const url = new URL(`${this.baseUrl}/${endpoint}`);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    url.searchParams.set('key', this.apiKey);

    let attempt = 0;
    while (true) {
      await this.quota.reserve(unitCost);
      this.onUnitsSpent?.(unitCost, endpoint);

      let response: Response;
      try {
        response = await this.fetchFn(url.toString(), {
          headers: { Accept: 'application/json' },
        });
      } catch (err) {
        if (attempt < this.maxRetries) {
          attempt += 1;
          await this.sleep(this.baseDelayMs * 2 ** (attempt - 1));
          continue;
        }
        throw new YouTubeApiError(`Network error calling YouTube ${endpoint}: ${String(err)}`, {
          status: 0,
          reason: 'networkError',
          retryable: true,
          cause: err,
        });
      }

      if (response.ok) {
        return (await response.json()) as T;
      }

      let body: RawGoogleErrorBody | null;
      try {
        body = (await response.json()) as RawGoogleErrorBody;
      } catch {
        body = null;
      }

      const reason = body?.error?.errors?.[0]?.reason ?? null;
      const apiMessage = body?.error?.message ?? `HTTP ${response.status}`;

      if (reason && QUOTA_REASONS.has(reason)) {
        throw new QuotaExceededError(`YouTube API quota exceeded (${reason}): ${apiMessage}`, {
          source: 'api',
          status: response.status,
          reason,
        });
      }

      const retryable = isRetryableStatus(response.status, reason);
      if (retryable && attempt < this.maxRetries) {
        attempt += 1;
        await this.sleep(this.baseDelayMs * 2 ** (attempt - 1));
        continue;
      }

      throw new YouTubeApiError(`YouTube ${endpoint} error (${response.status}): ${apiMessage}`, {
        status: response.status,
        reason,
        retryable,
      });
    }
  }

  async getChannelById(channelId: string): Promise<YouTubeChannel | null> {
    const data = await this.request<RawChannelListResponse>(
      'channels',
      { part: 'snippet,contentDetails,status', id: channelId },
      QUOTA_COSTS.channelsList,
    );
    const item = data.items?.[0];
    return item ? normalizeChannel(item) : null;
  }

  async getChannelByHandle(handle: string): Promise<YouTubeChannel | null> {
    const normalized = handle.startsWith('@') ? handle : `@${handle}`;
    const data = await this.request<RawChannelListResponse>(
      'channels',
      { part: 'snippet,contentDetails,status', forHandle: normalized },
      QUOTA_COSTS.channelsList,
    );
    const item = data.items?.[0];
    return item ? normalizeChannel(item) : null;
  }

  /**
   * Resolves any supported channel input (@handle, URL, UC… ID, or video URL) into a YouTubeChannel.
   */
  async resolveChannel(input: string): Promise<YouTubeChannel> {
    const parsed = parseChannelInput(input);

    let channel: YouTubeChannel | null;
    if (parsed.kind === 'channelId') {
      channel = await this.getChannelById(parsed.channelId);
    } else if (parsed.kind === 'handle') {
      channel = await this.getChannelByHandle(parsed.handle);
    } else {
      const videos = await this.getVideos([parsed.videoId]);
      const channelId = videos[0]?.channelId;
      if (!channelId) {
        throw new ChannelNotFoundError(input, `Video not found when resolving channel: ${parsed.videoId}`);
      }
      channel = await this.getChannelById(channelId);
    }

    if (!channel) {
      throw new ChannelNotFoundError(input);
    }
    if (!channel.uploadsPlaylistId) {
      throw new ChannelNotFoundError(input, `Channel ${channel.id} has no uploads playlist`);
    }
    return channel;
  }

  /**
   * Resolves a channel and samples up to 1 page of uploads (2 extra units) for an admin preview (MVP.md §5.3).
   */
  async resolveChannelPreview(
    input: string,
    classifyConfig?: Partial<ClassifyConfig>,
  ): Promise<ChannelPreview> {
    const channel = await this.resolveChannel(input);
    let page: UploadsPage;
    try {
      page = await this.listUploads(channel.uploadsPlaylistId);
    } catch (err) {
      if (err instanceof YouTubeApiError && err.status === 404 && err.reason === 'playlistNotFound') {
        page = { items: [], nextPageToken: null, totalResults: 0 };
      } else {
        throw err;
      }
    }

    const ids = page.items.map((item) => item.videoId);
    const videos = ids.length > 0 ? await this.getVideos(ids) : [];

    let sampleEligible = 0;
    let sampleMadeForKids = 0;
    const excludeSummary: Partial<Record<ExcludeReason, number>> = {};

    for (const video of videos) {
      if (video.madeForKids) sampleMadeForKids += 1;
      const result = classify(video, classifyConfig);
      if (result.eligible) {
        sampleEligible += 1;
      } else if (result.reason) {
        excludeSummary[result.reason] = (excludeSummary[result.reason] ?? 0) + 1;
      }
    }

    const sampleChecked = videos.length;
    return {
      ...channel,
      sampleChecked,
      sampleEligible,
      sampleMadeForKids,
      estimatedEligibleRatio: sampleChecked > 0 ? sampleEligible / sampleChecked : 0,
      excludeSummary,
    };
  }

  /** Lists one page (up to 50) of uploads, newest first. Costs 1 quota unit. */
  async listUploads(
    uploadsPlaylistId: string,
    pageToken?: string | null,
    maxResults: number = MAX_PLAYLIST_RESULTS,
  ): Promise<UploadsPage> {
    const clamped = Math.min(Math.max(1, Math.floor(maxResults)), MAX_PLAYLIST_RESULTS);
    const params: Record<string, string> = {
      part: 'snippet,contentDetails',
      playlistId: uploadsPlaylistId,
      maxResults: String(clamped),
    };
    if (pageToken) {
      params.pageToken = pageToken;
    }

    const data = await this.request<RawPlaylistItemsResponse>(
      'playlistItems',
      params,
      QUOTA_COSTS.playlistItemsList,
    );

    const items = (data.items ?? [])
      .map((item) => {
        const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId ?? '';
        const publishedAt = parseTimestamp(item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt);
        return {
          videoId,
          publishedAt,
          title: item.snippet?.title ?? '',
        };
      })
      .filter((item) => item.videoId.length > 0);

    return {
      items,
      nextPageToken: data.nextPageToken ?? null,
      totalResults: data.pageInfo?.totalResults ?? null,
    };
  }

  /**
   * Fetches video details in batches of up to 50 IDs (1 quota unit per batch).
   * Deduplicates IDs while preserving first-seen order.
   */
  async getVideos(ids: readonly string[]): Promise<YouTubeVideo[]> {
    const uniqueIds = Array.from(new Set(ids.filter((id) => id.trim().length > 0)));
    if (uniqueIds.length === 0) return [];

    const videos: YouTubeVideo[] = [];
    for (let i = 0; i < uniqueIds.length; i += MAX_VIDEO_IDS_PER_CALL) {
      const batch = uniqueIds.slice(i, i + MAX_VIDEO_IDS_PER_CALL);
      const data = await this.request<RawVideoListResponse>(
        'videos',
        {
          part: 'contentDetails,status,snippet,liveStreamingDetails',
          id: batch.join(','),
        },
        QUOTA_COSTS.videosList,
      );
      for (const item of data.items ?? []) {
        videos.push(normalizeVideo(item));
      }
    }

    return videos;
  }
}
