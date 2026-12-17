import { InvalidChannelInputError } from './errors';
import type { ParsedChannelInput } from './types';

const CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{22}$/;
const HANDLE_RE = /^@[a-zA-Z0-9._-]{3,30}$/;
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

function normalizeHandle(raw: string): string {
  const trimmed = decodeURIComponent(raw).trim();
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}

/**
 * Parses a YouTube channel reference per MVP.md §5.3:
 * - `https://www.youtube.com/@handle` (with optional subpaths)
 * - `@handle`
 * - `https://www.youtube.com/channel/UC…` or `/channel/UC…`
 * - bare `UC…` channel ID
 * - video URL (`watch?v=`, `youtu.be/`, `shorts/`, `live/`, `embed/`)
 */
export function parseChannelInput(rawInput: string): ParsedChannelInput {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new InvalidChannelInputError(rawInput, 'Channel input cannot be empty');
  }

  if (CHANNEL_ID_RE.test(trimmed)) {
    return { kind: 'channelId', channelId: trimmed };
  }

  if (trimmed.startsWith('@')) {
    const candidate = normalizeHandle(trimmed);
    if (HANDLE_RE.test(candidate)) {
      return { kind: 'handle', handle: candidate };
    }
    throw new InvalidChannelInputError(rawInput, `Invalid YouTube handle: ${trimmed}`);
  }

  if (trimmed.startsWith('/channel/')) {
    const id = trimmed.slice('/channel/'.length).split(/[/?#]/)[0] ?? '';
    if (CHANNEL_ID_RE.test(id)) {
      return { kind: 'channelId', channelId: id };
    }
    throw new InvalidChannelInputError(rawInput, `Invalid YouTube channel ID in path: ${trimmed}`);
  }

  let url: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    url = new URL(withProtocol);
  } catch {
    throw new InvalidChannelInputError(rawInput);
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const videoId = segments[0] ?? '';
    if (VIDEO_ID_RE.test(videoId)) {
      return { kind: 'videoId', videoId };
    }
    throw new InvalidChannelInputError(rawInput, 'Invalid youtu.be video URL');
  }

  if (!YOUTUBE_HOSTS.has(host)) {
    throw new InvalidChannelInputError(rawInput, `Host is not YouTube: ${host}`);
  }

  const first = segments[0] ?? '';
  if (first.startsWith('@')) {
    const handle = normalizeHandle(first);
    if (HANDLE_RE.test(handle)) {
      return { kind: 'handle', handle };
    }
    throw new InvalidChannelInputError(rawInput, `Invalid YouTube handle URL: ${trimmed}`);
  }

  if (first === 'channel') {
    const id = segments[1] ?? '';
    if (CHANNEL_ID_RE.test(id)) {
      return { kind: 'channelId', channelId: id };
    }
    throw new InvalidChannelInputError(rawInput, `Invalid YouTube channel ID: ${id}`);
  }

  if (first === 'watch') {
    const videoId = url.searchParams.get('v') ?? '';
    if (VIDEO_ID_RE.test(videoId)) {
      return { kind: 'videoId', videoId };
    }
    throw new InvalidChannelInputError(rawInput, 'Missing or invalid video ID in watch URL');
  }

  if (first === 'shorts' || first === 'live' || first === 'embed') {
    const videoId = segments[1] ?? '';
    if (VIDEO_ID_RE.test(videoId)) {
      return { kind: 'videoId', videoId };
    }
    throw new InvalidChannelInputError(rawInput, `Invalid video ID in /${first}/ URL`);
  }

  throw new InvalidChannelInputError(rawInput);
}
