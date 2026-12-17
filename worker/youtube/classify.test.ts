import { describe, expect, it } from 'vitest';
import { classify, hasShortsHashtag, parseIsoDuration } from './classify';
import { makeVideo } from './fixtures';

describe('parseIsoDuration', () => {
  it('parses seconds, minutes, hours, and days', () => {
    expect(parseIsoDuration('PT45S')).toBe(45);
    expect(parseIsoDuration('PT3M1S')).toBe(181);
    expect(parseIsoDuration('PT15M')).toBe(900);
    expect(parseIsoDuration('PT2H')).toBe(7_200);
    expect(parseIsoDuration('PT1H2M3S')).toBe(3_723);
    expect(parseIsoDuration('P1DT2H')).toBe(93_600);
    expect(parseIsoDuration('PT0S')).toBe(0);
    expect(parseIsoDuration('PT12.6S')).toBe(13);
  });

  it('returns null for empty or invalid values', () => {
    expect(parseIsoDuration(null)).toBeNull();
    expect(parseIsoDuration(undefined)).toBeNull();
    expect(parseIsoDuration('')).toBeNull();
    expect(parseIsoDuration('P')).toBeNull();
    expect(parseIsoDuration('PT')).toBeNull();
    expect(parseIsoDuration('15:30')).toBeNull();
    expect(parseIsoDuration('P0D')).toBe(0);
  });
});

describe('hasShortsHashtag', () => {
  it('detects #shorts case-insensitively with tag boundaries', () => {
    expect(hasShortsHashtag('Cool experiment #shorts')).toBe(true);
    expect(hasShortsHashtag('#Shorts at start')).toBe(true);
    expect(hasShortsHashtag('line 1\n#SHORTS\nline 3')).toBe(true);
    expect(hasShortsHashtag('(#shorts)')).toBe(true);
  });

  it('does not match partial words or unrelated tags', () => {
    expect(hasShortsHashtag('My #shortstory collection')).toBe(false);
    expect(hasShortsHashtag('Buying #shortsleeve shirts')).toBe(false);
    expect(hasShortsHashtag('Great short video about science')).toBe(false);
    expect(hasShortsHashtag('foo#shorts')).toBe(false);
    expect(hasShortsHashtag('#short clip')).toBe(false);
  });
});

describe('classify (MVP.md §5.4)', () => {
  it('accepts a valid standard video', () => {
    expect(classify(makeVideo())).toEqual({ eligible: true, reason: null });
  });

  it('accepts an archived livestream <= 2 hours', () => {
    expect(
      classify(makeVideo({ isArchivedLivestream: true, liveBroadcastContent: 'none', durationSec: 7_200 })),
    ).toEqual({ eligible: true, reason: null });
  });

  it('enforces duration > MIN_DURATION_SEC (strictly greater than 181 by default)', () => {
    expect(classify(makeVideo({ durationSec: 180 }))).toEqual({ eligible: false, reason: 'short_duration' });
    expect(classify(makeVideo({ durationSec: 181 }))).toEqual({ eligible: false, reason: 'short_duration' });
    expect(classify(makeVideo({ durationSec: 182 }))).toEqual({ eligible: true, reason: null });
  });

  it('enforces duration <= MAX_DURATION_SEC (7200 by default)', () => {
    expect(classify(makeVideo({ durationSec: 7_200 }))).toEqual({ eligible: true, reason: null });
    expect(classify(makeVideo({ durationSec: 7_201 }))).toEqual({ eligible: false, reason: 'too_long' });
  });

  it('rejects null, zero, or negative durations', () => {
    expect(classify(makeVideo({ durationSec: null }))).toEqual({ eligible: false, reason: 'invalid_duration' });
    expect(classify(makeVideo({ durationSec: 0 }))).toEqual({ eligible: false, reason: 'invalid_duration' });
    expect(classify(makeVideo({ durationSec: -10 }))).toEqual({ eligible: false, reason: 'invalid_duration' });
  });

  it('rejects #shorts in title or description even when longer than 181s', () => {
    expect(classify(makeVideo({ durationSec: 300, title: 'Bonus clip #Shorts' }))).toEqual({
      eligible: false,
      reason: 'short_hashtag',
    });
    expect(classify(makeVideo({ durationSec: 300, description: 'Follow us!\n#shorts' }))).toEqual({
      eligible: false,
      reason: 'short_hashtag',
    });
  });

  it('rejects non-embeddable videos', () => {
    expect(classify(makeVideo({ embeddable: false }))).toEqual({ eligible: false, reason: 'not_embeddable' });
  });

  it('rejects non-public and unprocessed videos', () => {
    expect(classify(makeVideo({ privacyStatus: 'unlisted' }))).toEqual({ eligible: false, reason: 'not_public' });
    expect(classify(makeVideo({ privacyStatus: 'private' }))).toEqual({ eligible: false, reason: 'not_public' });
    expect(classify(makeVideo({ uploadStatus: 'uploaded' }))).toEqual({ eligible: false, reason: 'not_processed' });
    expect(classify(makeVideo({ uploadStatus: 'rejected' }))).toEqual({ eligible: false, reason: 'not_processed' });
  });

  it('rejects age-restricted videos', () => {
    expect(classify(makeVideo({ ageRestricted: true }))).toEqual({ eligible: false, reason: 'age_restricted' });
  });

  it('rejects made-for-kids videos', () => {
    expect(classify(makeVideo({ madeForKids: true }))).toEqual({ eligible: false, reason: 'made_for_kids' });
  });

  it('rejects live and upcoming broadcasts', () => {
    expect(classify(makeVideo({ liveBroadcastContent: 'live' }))).toEqual({
      eligible: false,
      reason: 'live_or_upcoming',
    });
    expect(classify(makeVideo({ liveBroadcastContent: 'upcoming' }))).toEqual({
      eligible: false,
      reason: 'live_or_upcoming',
    });
  });

  it('checks regionRestriction blocked and allowed lists', () => {
    expect(classify(makeVideo({ regionBlocked: ['US', 'CA'] }))).toEqual({
      eligible: false,
      reason: 'region_blocked',
    });
    expect(classify(makeVideo({ regionBlocked: ['DE', 'FR'] }))).toEqual({ eligible: true, reason: null });
    expect(classify(makeVideo({ regionAllowed: ['GB', 'CA'] }))).toEqual({
      eligible: false,
      reason: 'region_blocked',
    });
    expect(classify(makeVideo({ regionAllowed: ['us', 'ca'] }))).toEqual({ eligible: true, reason: null });
    expect(classify(makeVideo({ regionAllowed: ['GB'] }), { region: 'gb' })).toEqual({
      eligible: true,
      reason: null,
    });
  });

  it('respects custom duration overrides', () => {
    expect(classify(makeVideo({ durationSec: 120 }), { minDurationSec: 60 })).toEqual({
      eligible: true,
      reason: null,
    });
    expect(classify(makeVideo({ durationSec: 4_000 }), { maxDurationSec: 3_600 })).toEqual({
      eligible: false,
      reason: 'too_long',
    });
  });
});
