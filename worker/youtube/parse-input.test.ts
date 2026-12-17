import { describe, expect, it } from 'vitest';
import { InvalidChannelInputError } from './errors';
import { parseChannelInput } from './parse-input';

describe('parseChannelInput (MVP.md §5.3)', () => {
  it('parses bare handles and handle URLs', () => {
    expect(parseChannelInput('@veritasium')).toEqual({ kind: 'handle', handle: '@veritasium' });
    expect(parseChannelInput('https://www.youtube.com/@veritasium')).toEqual({
      kind: 'handle',
      handle: '@veritasium',
    });
    expect(parseChannelInput('https://youtube.com/@MarkRober/videos')).toEqual({
      kind: 'handle',
      handle: '@MarkRober',
    });
    expect(parseChannelInput('m.youtube.com/@bobross_thejoyofpainting')).toEqual({
      kind: 'handle',
      handle: '@bobross_thejoyofpainting',
    });
  });

  it('parses bare UC channel IDs, paths, and URLs', () => {
    const id = 'UCX6OQ3DkcsbYNE6H8uQQuVA';
    expect(parseChannelInput(id)).toEqual({ kind: 'channelId', channelId: id });
    expect(parseChannelInput(`/channel/${id}`)).toEqual({ kind: 'channelId', channelId: id });
    expect(parseChannelInput(`/channel/${id}/featured`)).toEqual({ kind: 'channelId', channelId: id });
    expect(parseChannelInput(`https://www.youtube.com/channel/${id}`)).toEqual({
      kind: 'channelId',
      channelId: id,
    });
  });

  it('parses video URLs', () => {
    expect(parseChannelInput('https://www.youtube.com/watch?v=XRr1kaXKBsU&t=42s')).toEqual({
      kind: 'videoId',
      videoId: 'XRr1kaXKBsU',
    });
    expect(parseChannelInput('https://youtu.be/XRr1kaXKBsU?si=abc')).toEqual({
      kind: 'videoId',
      videoId: 'XRr1kaXKBsU',
    });
    expect(parseChannelInput('https://www.youtube.com/shorts/XRr1kaXKBsU')).toEqual({
      kind: 'videoId',
      videoId: 'XRr1kaXKBsU',
    });
    expect(parseChannelInput('https://www.youtube.com/live/XRr1kaXKBsU')).toEqual({
      kind: 'videoId',
      videoId: 'XRr1kaXKBsU',
    });
    expect(parseChannelInput('https://www.youtube-nocookie.com/embed/XRr1kaXKBsU')).toEqual({
      kind: 'videoId',
      videoId: 'XRr1kaXKBsU',
    });
  });

  it('rejects empty, non-YouTube, or malformed inputs', () => {
    for (const bad of [
      '',
      '   ',
      'https://vimeo.com/12345',
      'https://www.youtube.com/watch',
      'https://www.youtube.com/channel/not-a-uc-id',
      'https://youtu.be/short',
      '@a',
      'veritasium',
    ]) {
      expect(() => parseChannelInput(bad)).toThrow(InvalidChannelInputError);
    }
  });
});
