import { describe, expect, it, vi } from 'vitest';
import { normalizeVideo, YouTubeClient } from './client';
import { ChannelNotFoundError, QuotaExceededError, YouTubeApiError } from './errors';
import {
  FIXTURE_CHANNEL_NO_UPLOADS,
  FIXTURE_CHANNEL_RESPONSE,
  FIXTURE_PLAYLIST_PAGE_1,
  FIXTURE_PLAYLIST_PAGE_2,
  FIXTURE_VIDEOS_RESPONSE,
  makeRawVideo,
} from './fixtures';
import { MemoryQuotaLedger } from './quota';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('YouTubeClient', () => {
  const noSleep = async () => {};

  it('resolves a channel by @handle, URL, UC ID, and video URL without search.list', async () => {
    const calledUrls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const urlStr = String(input);
      calledUrls.push(urlStr);
      const url = new URL(urlStr);
      if (url.pathname.endsWith('/channels')) {
        return jsonResponse(FIXTURE_CHANNEL_RESPONSE);
      }
      if (url.pathname.endsWith('/videos')) {
        return jsonResponse(FIXTURE_VIDEOS_RESPONSE);
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    });

    const quota = new MemoryQuotaLedger(100);
    const client = new YouTubeClient({ apiKey: 'test-secret-key-123', quota, fetchFn, sleep: noSleep });

    const byHandle = await client.resolveChannel('https://www.youtube.com/@veritasium');
    expect(byHandle.id).toBe('UCHnyfMqiRRG1u-2MsSQLbXA');
    expect(byHandle.handle).toBe('@veritasium');
    expect(byHandle.uploadsPlaylistId).toBe('UUHnyfMqiRRG1u-2MsSQLbXA');
    expect(byHandle.madeForKids).toBe(false);
    expect(byHandle.youtubeUrl).toBe('https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA');

    const byId = await client.resolveChannel('UCHnyfMqiRRG1u-2MsSQLbXA');
    expect(byId.title).toBe('Veritasium');

    const byVideo = await client.resolveChannel('https://youtu.be/XRr1kaXKBsU');
    expect(byVideo.id).toBe('UCHnyfMqiRRG1u-2MsSQLbXA');

    expect(calledUrls.some((u) => u.includes('/search'))).toBe(false);
    // 1 (handle) + 1 (id) + 1 (video) + 1 (channel from video) = 4 units
    expect(await quota.getUsed()).toBe(4);
  });

  it('throws ChannelNotFoundError when channel is missing or has no uploads playlist', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ items: [] }))
      .mockResolvedValueOnce(jsonResponse(FIXTURE_CHANNEL_NO_UPLOADS));

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, sleep: noSleep });
    await expect(client.resolveChannel('@doesnotexist')).rejects.toThrow(ChannelNotFoundError);
    await expect(client.resolveChannel('UC0000000000000000000001')).rejects.toThrow(ChannelNotFoundError);
  });

  it('lists uploads with pagination tokens', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(FIXTURE_PLAYLIST_PAGE_1))
      .mockResolvedValueOnce(jsonResponse(FIXTURE_PLAYLIST_PAGE_2));

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, sleep: noSleep });
    const page1 = await client.listUploads('UUHnyfMqiRRG1u-2MsSQLbXA');
    expect(page1.items.map((i) => i.videoId)).toEqual(['XRr1kaXKBsU', 'ShortVid001']);
    expect(page1.nextPageToken).toBe('EAAaBlBUOkNBRQ');

    const page2 = await client.listUploads('UUHnyfMqiRRG1u-2MsSQLbXA', page1.nextPageToken);
    expect(page2.items.map((i) => i.videoId)).toEqual(['ArchLive001']);
    expect(page2.nextPageToken).toBeNull();
  });

  it('normalizes source creator titles when present', () => {
    const raw = makeRawVideo();
    const original = normalizeVideo(raw);
    expect(original).not.toHaveProperty('channelTitle');
    expect(normalizeVideo({ ...raw, snippet: { ...raw.snippet, channelTitle: 'Source Creator' } }))
      .toEqual({ ...original, channelTitle: 'Source Creator' });
  });

  it('batches getVideos into chunks of 50 and deduplicates IDs', async () => {
    const ids = Array.from({ length: 105 }, (_, i) => `Vid${String(i).padStart(8, '0')}`);
    const idsWithDupes = [...ids, ids[0]!, ids[1]!];

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const requested = (url.searchParams.get('id') ?? '').split(',').filter(Boolean);
      expect(requested.length).toBeLessThanOrEqual(50);
      return jsonResponse({ items: requested.map((id) => makeRawVideo({ id })) });
    });

    const quota = new MemoryQuotaLedger(100);
    const client = new YouTubeClient({ apiKey: 'k', quota, fetchFn, sleep: noSleep });

    expect(await client.getVideos([])).toEqual([]);
    const videos = await client.getVideos(idsWithDupes);
    expect(videos).toHaveLength(105);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(await quota.getUsed()).toBe(3);
  });

  it('builds a channel preview with sample eligibility counts', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(FIXTURE_CHANNEL_RESPONSE))
      .mockResolvedValueOnce(jsonResponse(FIXTURE_PLAYLIST_PAGE_1))
      .mockResolvedValueOnce(jsonResponse(FIXTURE_VIDEOS_RESPONSE));

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, sleep: noSleep });
    const preview = await client.resolveChannelPreview('@veritasium');
    expect(preview.sampleChecked).toBe(3);
    expect(preview.sampleEligible).toBe(2);
    expect(preview.excludeSummary).toEqual({ short_duration: 1 });
    expect(preview.sampleMadeForKids).toBe(0);
  });

  it('retries on 503 and network errors with exponential backoff', async () => {
    const delays: number[] = [];
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 503, message: 'Backend Error', errors: [{ reason: 'backendError' }] } }, 503))
      .mockResolvedValueOnce(jsonResponse(FIXTURE_CHANNEL_RESPONSE));

    const client = new YouTubeClient({
      apiKey: 'k',
      fetchFn,
      maxRetries: 2,
      baseDelayMs: 100,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    const channel = await client.getChannelById('UCHnyfMqiRRG1u-2MsSQLbXA');
    expect(channel?.id).toBe('UCHnyfMqiRRG1u-2MsSQLbXA');
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([100, 200]);
  });

  it('does not retry on YouTube API quotaExceeded and maps to QuotaExceededError', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { error: { code: 403, message: 'The request cannot be completed because you have exceeded your quota.', errors: [{ reason: 'quotaExceeded' }] } },
        403,
      ),
    );

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, maxRetries: 2, sleep: noSleep });
    await expect(client.getChannelById('UCHnyfMqiRRG1u-2MsSQLbXA')).rejects.toThrow(QuotaExceededError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('stops before calling fetch when local quota ledger is exhausted', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const quota = new MemoryQuotaLedger(1);
    await quota.reserve(1);

    const client = new YouTubeClient({ apiKey: 'k', quota, fetchFn, sleep: noSleep });
    await expect(client.getChannelById('UCHnyfMqiRRG1u-2MsSQLbXA')).rejects.toThrow(QuotaExceededError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('redacts API keys from thrown errors', async () => {
    const secret = 'AIzaSySUPER_SECRET_VALUE_999';
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(
      new Error(`Failed to fetch https://www.googleapis.com/youtube/v3/channels?id=UC1&key=${secret}&part=snippet`),
    );

    const client = new YouTubeClient({ apiKey: secret, fetchFn, maxRetries: 0, sleep: noSleep });
    try {
      await client.getChannelById('UCHnyfMqiRRG1u-2MsSQLbXA');
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(YouTubeApiError);
      expect((err as Error).message).not.toContain(secret);
      expect((err as Error).message).toContain('key=REDACTED');
    }
  });
});
