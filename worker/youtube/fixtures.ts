import type {
  RawChannelListResponse,
  RawPlaylistItemsResponse,
  RawVideoItem,
  RawVideoListResponse,
  YouTubeVideo,
} from './types';

export const FIXTURE_CHANNEL_RESPONSE: RawChannelListResponse = {
  items: [
    {
      id: 'UCHnyfMqiRRG1u-2MsSQLbXA',
      snippet: {
        title: 'Veritasium',
        description: 'An element of truth - videos about science, education, and anything else I find interesting.',
        customUrl: '@veritasium',
        publishedAt: '2010-07-21T08:16:32Z',
        thumbnails: {
          default: { url: 'https://yt3.ggpht.com/ytc/veritasium-default=s88-c-k-c0x00ffffff-no-rj', width: 88, height: 88 },
          medium: { url: 'https://yt3.ggpht.com/ytc/veritasium-medium=s240-c-k-c0x00ffffff-no-rj', width: 240, height: 240 },
          high: { url: 'https://yt3.ggpht.com/ytc/veritasium-high=s800-c-k-c0x00ffffff-no-rj', width: 800, height: 800 },
        },
      },
      contentDetails: {
        relatedPlaylists: {
          uploads: 'UUHnyfMqiRRG1u-2MsSQLbXA',
        },
      },
      status: {
        privacyStatus: 'public',
        madeForKids: false,
      },
    },
  ],
  pageInfo: { totalResults: 1, resultsPerPage: 5 },
};

export const FIXTURE_CHANNEL_NO_UPLOADS: RawChannelListResponse = {
  items: [
    {
      id: 'UC0000000000000000000001',
      snippet: { title: 'Empty Channel' },
      contentDetails: { relatedPlaylists: {} },
    },
  ],
};

export const FIXTURE_PLAYLIST_PAGE_1: RawPlaylistItemsResponse = {
  nextPageToken: 'EAAaBlBUOkNBRQ',
  pageInfo: { totalResults: 3, resultsPerPage: 2 },
  items: [
    {
      id: 'UUVp_item_1',
      snippet: {
        publishedAt: '2026-12-10T15:00:00Z',
        title: 'Why Gravity Is Not a Force',
        resourceId: { kind: 'youtube#video', videoId: 'XRr1kaXKBsU' },
      },
      contentDetails: {
        videoId: 'XRr1kaXKBsU',
        videoPublishedAt: '2026-12-10T15:00:00Z',
      },
    },
    {
      id: 'UUVp_item_2',
      snippet: {
        publishedAt: '2026-12-08T15:00:00Z',
        title: 'Quick Clip #shorts',
        resourceId: { kind: 'youtube#video', videoId: 'ShortVid001' },
      },
      contentDetails: {
        videoId: 'ShortVid001',
        videoPublishedAt: '2026-12-08T15:00:00Z',
      },
    },
  ],
};

export const FIXTURE_PLAYLIST_PAGE_2: RawPlaylistItemsResponse = {
  pageInfo: { totalResults: 3, resultsPerPage: 2 },
  items: [
    {
      id: 'UUVp_item_3',
      snippet: {
        publishedAt: '2026-12-01T12:00:00Z',
        title: 'Archived Live Q&A',
        resourceId: { kind: 'youtube#video', videoId: 'ArchLive001' },
      },
      contentDetails: {
        videoId: 'ArchLive001',
        videoPublishedAt: '2026-12-01T12:00:00Z',
      },
    },
  ],
};

export function makeRawVideo(overrides: Partial<RawVideoItem> = {}): RawVideoItem {
  return {
    id: overrides.id ?? 'XRr1kaXKBsU',
    snippet: {
      publishedAt: '2026-12-10T15:00:00Z',
      channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA',
      title: 'Why Gravity Is Not a Force',
      description: 'An exploration of general relativity.',
      thumbnails: {
        high: { url: 'https://i.ytimg.com/vi/XRr1kaXKBsU/hqdefault.jpg', width: 480, height: 360 },
      },
      liveBroadcastContent: 'none',
      ...overrides.snippet,
    },
    contentDetails: {
      duration: 'PT18M42S',
      ...overrides.contentDetails,
    },
    status: {
      uploadStatus: 'processed',
      privacyStatus: 'public',
      embeddable: true,
      madeForKids: false,
      ...overrides.status,
    },
    liveStreamingDetails: overrides.liveStreamingDetails,
  };
}

export const FIXTURE_VIDEOS_RESPONSE: RawVideoListResponse = {
  items: [
    makeRawVideo(),
    makeRawVideo({
      id: 'ShortVid001',
      snippet: {
        publishedAt: '2026-12-08T15:00:00Z',
        channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA',
        title: 'Quick Clip #shorts',
        description: '',
        liveBroadcastContent: 'none',
      },
      contentDetails: { duration: 'PT45S' },
    }),
    makeRawVideo({
      id: 'ArchLive001',
      snippet: {
        publishedAt: '2026-12-01T12:00:00Z',
        channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA',
        title: 'Archived Live Q&A',
        description: 'Recorded stream.',
        liveBroadcastContent: 'none',
      },
      contentDetails: { duration: 'PT1H12M05S' },
      liveStreamingDetails: {
        actualStartTime: '2026-12-01T12:00:00Z',
        actualEndTime: '2026-12-01T13:12:05Z',
      },
    }),
  ],
};

export function makeVideo(overrides: Partial<YouTubeVideo> = {}): YouTubeVideo {
  return {
    id: 'XRr1kaXKBsU',
    channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA',
    title: 'Why Gravity Is Not a Force',
    description: 'An exploration of general relativity.',
    thumbnailUrl: 'https://i.ytimg.com/vi/XRr1kaXKBsU/hqdefault.jpg',
    durationSec: 1_122,
    publishedAt: Date.parse('2026-12-10T15:00:00Z'),
    embeddable: true,
    privacyStatus: 'public',
    uploadStatus: 'processed',
    ageRestricted: false,
    madeForKids: false,
    liveBroadcastContent: 'none',
    regionAllowed: null,
    regionBlocked: null,
    isArchivedLivestream: false,
    ...overrides,
  };
}
