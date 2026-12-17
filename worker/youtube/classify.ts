import type { ClassifyConfig, ClassifyResult, YouTubeVideo } from './types';

export const DEFAULT_CLASSIFY_CONFIG: ClassifyConfig = {
  minDurationSec: 181,
  maxDurationSec: 7_200,
  region: 'US',
};

const ISO_DURATION_RE =
  /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

const SHORTS_HASHTAG_RE = /(?:^|[\s([{\-–—/])#shorts(?![a-z0-9_])/i;

/**
 * Parses an ISO 8601 duration string (e.g. "PT1H2M3S", "PT15M", "P1DT2H") into whole seconds.
 * Returns null if the string is empty, malformed, or contains no numeric components.
 */
export function parseIsoDuration(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const match = ISO_DURATION_RE.exec(iso.trim());
  if (!match) return null;

  const [, daysStr, hoursStr, minutesStr, secondsStr] = match;
  if (
    daysStr === undefined &&
    hoursStr === undefined &&
    minutesStr === undefined &&
    secondsStr === undefined
  ) {
    return null;
  }

  const days = daysStr ? Number(daysStr) : 0;
  const hours = hoursStr ? Number(hoursStr) : 0;
  const minutes = minutesStr ? Number(minutesStr) : 0;
  const seconds = secondsStr ? Number(secondsStr) : 0;

  const total = Math.round(days * 86_400 + hours * 3_600 + minutes * 60 + seconds);
  return Number.isFinite(total) ? total : null;
}

/** Checks whether text contains a `#shorts` hashtag (case-insensitive). */
export function hasShortsHashtag(text: string): boolean {
  if (!text) return false;
  return SHORTS_HASHTAG_RE.test(text);
}

function isRegionBlocked(video: YouTubeVideo, region: string): boolean {
  const target = region.toUpperCase();
  if (video.regionBlocked && video.regionBlocked.some((code) => code.toUpperCase() === target)) {
    return true;
  }
  if (video.regionAllowed && !video.regionAllowed.some((code) => code.toUpperCase() === target)) {
    return true;
  }
  return false;
}

/**
 * Pure eligibility filter matching MVP.md §5.4.
 * A video is eligible only if ALL rules pass.
 */
export function classify(
  video: YouTubeVideo,
  config: Partial<ClassifyConfig> = {},
): ClassifyResult {
  const { minDurationSec, maxDurationSec, region } = { ...DEFAULT_CLASSIFY_CONFIG, ...config };

  if (video.privacyStatus !== 'public') {
    return { eligible: false, reason: 'not_public' };
  }
  if (video.uploadStatus !== 'processed') {
    return { eligible: false, reason: 'not_processed' };
  }
  if (!video.embeddable) {
    return { eligible: false, reason: 'not_embeddable' };
  }
  if (video.liveBroadcastContent !== 'none') {
    return { eligible: false, reason: 'live_or_upcoming' };
  }
  if (video.ageRestricted) {
    return { eligible: false, reason: 'age_restricted' };
  }
  if (video.madeForKids) {
    return { eligible: false, reason: 'made_for_kids' };
  }
  if (isRegionBlocked(video, region)) {
    return { eligible: false, reason: 'region_blocked' };
  }
  if (video.durationSec === null || !Number.isFinite(video.durationSec) || video.durationSec <= 0) {
    return { eligible: false, reason: 'invalid_duration' };
  }
  if (video.durationSec <= minDurationSec) {
    return { eligible: false, reason: 'short_duration' };
  }
  if (video.durationSec > maxDurationSec) {
    return { eligible: false, reason: 'too_long' };
  }
  if (hasShortsHashtag(video.title) || hasShortsHashtag(video.description)) {
    return { eligible: false, reason: 'short_hashtag' };
  }

  return { eligible: true, reason: null };
}
