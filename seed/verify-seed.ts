import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SeedChannel, SeedGenre } from './build-seed';

type ExcludeReason =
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

interface RawChannelListResponse {
  items?: Array<{
    id: string;
    snippet?: { title?: string; customUrl?: string; thumbnails?: { high?: { url: string }; medium?: { url: string } } };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
    status?: { madeForKids?: boolean };
  }>;
}

interface RawPlaylistItemsResponse {
  nextPageToken?: string;
  items?: Array<{ contentDetails?: { videoId?: string } }>;
}

interface RawVideoItem {
  id: string;
  snippet?: { title?: string; description?: string; liveBroadcastContent?: string };
  contentDetails?: {
    duration?: string;
    contentRating?: { ytRating?: string };
    regionRestriction?: { allowed?: string[]; blocked?: string[] };
  };
  status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string; madeForKids?: boolean };
}

interface RawVideoListResponse {
  items?: RawVideoItem[];
}

function redactApiKey(value: string): string {
  return value.replace(/([?&]key=)[^&\s"']+/gi, '$1REDACTED');
}

function parseIsoDuration(iso: string | undefined): number | null {
  if (!iso) return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso.trim());
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return null;
  return Math.round(Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3_600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0));
}

function classifyRaw(raw: RawVideoItem): { eligible: boolean; reason: ExcludeReason | null } {
  if (raw.status?.privacyStatus !== 'public') return { eligible: false, reason: 'not_public' };
  if (raw.status?.uploadStatus !== 'processed') return { eligible: false, reason: 'not_processed' };
  if (raw.status?.embeddable !== true) return { eligible: false, reason: 'not_embeddable' };
  if (raw.snippet?.liveBroadcastContent !== 'none') return { eligible: false, reason: 'live_or_upcoming' };
  if (raw.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') return { eligible: false, reason: 'age_restricted' };
  if (raw.status?.madeForKids === true) return { eligible: false, reason: 'made_for_kids' };
  const blocked = raw.contentDetails?.regionRestriction?.blocked ?? [];
  const allowed = raw.contentDetails?.regionRestriction?.allowed;
  if (blocked.includes('US') || (allowed && !allowed.includes('US'))) return { eligible: false, reason: 'region_blocked' };
  const sec = parseIsoDuration(raw.contentDetails?.duration);
  if (sec === null || sec <= 0) return { eligible: false, reason: 'invalid_duration' };
  if (sec <= 181) return { eligible: false, reason: 'short_duration' };
  if (sec > 7_200) return { eligible: false, reason: 'too_long' };
  const shortsRe = /(?:^|[\s([{\-–—/])#shorts(?![a-z0-9_])/i;
  if (shortsRe.test(raw.snippet?.title ?? '') || shortsRe.test(raw.snippet?.description ?? '')) {
    return { eligible: false, reason: 'short_hashtag' };
  }
  return { eligible: true, reason: null };
}

function parseChannelInput(input: string): { kind: 'handle'; value: string } | { kind: 'channelId'; value: string } {
  const trimmed = input.trim();
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(trimmed)) return { kind: 'channelId', value: trimmed };
  if (trimmed.startsWith('@')) return { kind: 'handle', value: trimmed };
  const url = new URL(trimmed);
  const segs = url.pathname.split('/').filter(Boolean);
  if (segs[0]?.startsWith('@')) return { kind: 'handle', value: decodeURIComponent(segs[0]) };
  if (segs[0] === 'channel' && segs[1] && /^UC[a-zA-Z0-9_-]{22}$/.test(segs[1])) {
    return { kind: 'channelId', value: segs[1] };
  }
  throw new Error(`Unsupported channel input: ${input}`);
}

interface Candidate {
  input: string;
  primary_genre: string;
  genres: string[];
  starter: boolean;
  reason: string;
  d12_note?: string;
}

interface VerifiedCandidate {
  candidate: Candidate;
  channelId: string | null;
  handle: string | null;
  title: string;
  avatarUrl: string | null;
  uploadsPlaylistId: string | null;
  channelMadeForKids: boolean;
  checkedCount: number;
  eligibleCount: number;
  madeForKidsCount: number;
  excludeSummary: Partial<Record<ExcludeReason, number>>;
  error?: string;
}

const API_BASE = 'https://www.googleapis.com/youtube/v3';
const TARGET_CHANNELS = 75;
const MIN_ELIGIBLE = 25;
const INITIAL_SAMPLE_PAGES = 2; // 100 uploads fast check
const MAX_SAMPLE_PAGES = 10; // Match MAX_VIDEOS_PER_CHANNEL=500 for Shorts-heavy channels
const DAILY_QUOTA_STOP = 8_000;

let totalUnitsUsed = 0;

function loadApiKey(repoRoot: string): string {
  if (process.env.YOUTUBE_API_KEY?.trim()) {
    return process.env.YOUTUBE_API_KEY.trim();
  }
  const devVarsPath = resolve(repoRoot, '.dev.vars');
  if (existsSync(devVarsPath)) {
    const content = readFileSync(devVarsPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const match = /^\s*YOUTUBE_API_KEY\s*=\s*(.+?)\s*$/.exec(line);
      if (match?.[1]) {
        return match[1].replace(/^['"]|['"]$/g, '');
      }
    }
  }
  throw new Error(
    `YOUTUBE_API_KEY not found in environment or ${devVarsPath}. Copy it into .dev.vars (never commit or print it).`,
  );
}

async function ytGet<T>(apiKey: string, endpoint: string, params: Record<string, string>): Promise<T> {
  if (totalUnitsUsed + 1 > DAILY_QUOTA_STOP) {
    throw new Error(`Daily quota hard stop reached (${totalUnitsUsed}/${DAILY_QUOTA_STOP} units)`);
  }
  totalUnitsUsed += 1;
  const url = new URL(`${API_BASE}/${endpoint}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', apiKey);
  const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(redactApiKey(`YouTube ${endpoint} HTTP ${res.status}: ${text.slice(0, 200)}`));
  }
  return (await res.json()) as T;
}

async function verifyCandidate(apiKey: string, candidate: Candidate): Promise<VerifiedCandidate> {
  try {
    const parsed = parseChannelInput(candidate.input);
    const chParams: Record<string, string> = { part: 'snippet,contentDetails,status' };
    if (parsed.kind === 'handle') chParams.forHandle = parsed.value;
    else chParams.id = parsed.value;

    const chData = await ytGet<RawChannelListResponse>(apiKey, 'channels', chParams);
    const ch = chData.items?.[0];
    if (!ch) {
      return {
        candidate,
        channelId: null,
        handle: null,
        title: candidate.input,
        avatarUrl: null,
        uploadsPlaylistId: null,
        channelMadeForKids: false,
        checkedCount: 0,
        eligibleCount: 0,
        madeForKidsCount: 0,
        excludeSummary: {},
        error: 'Channel not found',
      };
    }

    const uploads = ch.contentDetails?.relatedPlaylists?.uploads ?? null;
    const handle = ch.snippet?.customUrl
      ? ch.snippet.customUrl.startsWith('@')
        ? ch.snippet.customUrl
        : `@${ch.snippet.customUrl}`
      : null;

    let eligibleCount = 0;
    let madeForKidsCount = 0;
    let checkedCount = 0;
    const excludeSummary: Partial<Record<ExcludeReason, number>> = {};

    let pageToken: string | undefined;
    if (uploads) {
      for (let p = 0; p < MAX_SAMPLE_PAGES; p += 1) {
        const plParams: Record<string, string> = {
          part: 'contentDetails',
          playlistId: uploads,
          maxResults: '50',
        };
        if (pageToken) plParams.pageToken = pageToken;
        const pl = await ytGet<RawPlaylistItemsResponse>(apiKey, 'playlistItems', plParams);
        const batch = (pl.items ?? [])
          .map((item) => item.contentDetails?.videoId)
          .filter((id): id is string => Boolean(id));

        if (batch.length > 0) {
          const vData = await ytGet<RawVideoListResponse>(apiKey, 'videos', {
            part: 'contentDetails,status,snippet,liveStreamingDetails',
            id: batch.join(','),
          });
          for (const raw of vData.items ?? []) {
            checkedCount += 1;
            if (raw.status?.madeForKids === true) madeForKidsCount += 1;
            const res = classifyRaw(raw);
            if (res.eligible) {
              eligibleCount += 1;
            } else if (res.reason) {
              excludeSummary[res.reason] = (excludeSummary[res.reason] ?? 0) + 1;
            }
          }
        }

        pageToken = pl.nextPageToken;
        if (!pageToken) break;
        if (p + 1 >= INITIAL_SAMPLE_PAGES && eligibleCount >= MIN_ELIGIBLE) break;
      }
    }

    return {
      candidate,
      channelId: ch.id,
      handle,
      title: ch.snippet?.title ?? candidate.input,
      avatarUrl: ch.snippet?.thumbnails?.high?.url ?? ch.snippet?.thumbnails?.medium?.url ?? null,
      uploadsPlaylistId: uploads,
      channelMadeForKids: ch.status?.madeForKids === true,
      checkedCount,
      eligibleCount,
      madeForKidsCount,
      excludeSummary,
    };
  } catch (err) {
    return {
      candidate,
      channelId: null,
      handle: null,
      title: candidate.input,
      avatarUrl: null,
      uploadsPlaylistId: null,
      channelMadeForKids: false,
      checkedCount: 0,
      eligibleCount: 0,
      madeForKidsCount: 0,
      excludeSummary: {},
      error: redactApiKey(err instanceof Error ? err.message : String(err)),
    };
  }
}

function d12Label(v: VerifiedCandidate): string {
  const notes: string[] = [];
  if (v.channelMadeForKids) notes.push('CHANNEL madeForKids=true');
  if (v.checkedCount > 0 && v.madeForKidsCount / v.checkedCount > 0.25) {
    notes.push(`${v.madeForKidsCount}/${v.checkedCount} videos madeForKids`);
  }
  if (v.candidate.d12_note) notes.push(v.candidate.d12_note);
  return notes.length > 0 ? `FLAG: ${notes.join('; ')}` : 'PASS';
}

function formatExcludes(summary: Partial<Record<ExcludeReason, number>>): string {
  const entries = Object.entries(summary);
  if (entries.length === 0) return 'none';
  return entries.map(([k, v]) => `${k}:${v}`).join(', ');
}

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, '..');
  const apiKey = loadApiKey(repoRoot);

  const genres = JSON.parse(readFileSync(resolve(here, 'genres.json'), 'utf8')) as SeedGenre[];
  const blockBySlug = new Map(genres.map((g) => [g.slug, g.number_block]));
  const candidates = JSON.parse(readFileSync(resolve(here, 'candidates.json'), 'utf8')) as Candidate[];

  console.log(`Verifying ${candidates.length} candidates (adaptive: ${INITIAL_SAMPLE_PAGES * 50} to ${MAX_SAMPLE_PAGES * 50} uploads)...`);
  const verified: VerifiedCandidate[] = [];
  const seenIds = new Set<string>();

  for (const c of candidates) {
    const result = await verifyCandidate(apiKey, c);
    if (result.channelId && seenIds.has(result.channelId)) {
      console.log(`  SKIP duplicate: ${result.title} (${result.channelId})`);
      continue;
    }
    if (result.channelId) seenIds.add(result.channelId);
    verified.push(result);
    console.log(
      `  ${c.starter ? '[STARTER]' : '[CURATED]'} ${result.title} -> eligible=${result.eligibleCount}/${result.checkedCount} ${result.error ? `ERR: ${result.error}` : ''}`,
    );
  }

  const starters = verified.filter((v) => v.candidate.starter);
  const passingCurated = verified.filter(
    (v) =>
      !v.candidate.starter &&
      v.channelId !== null &&
      !v.error &&
      v.eligibleCount >= MIN_ELIGIBLE &&
      !v.channelMadeForKids &&
      (v.checkedCount === 0 || v.madeForKidsCount / v.checkedCount <= 0.25),
  );
  const rejectedCurated = verified.filter((v) => !v.candidate.starter && !passingCurated.includes(v));

  const starterValid = starters.filter((v) => v.channelId !== null);
  const curatedNeeded = Math.max(0, TARGET_CHANNELS - starterValid.length);

  // Pick curated channels by balancing genres (always pick from the currently smallest genre first)
  const genreCounts = new Map<string, number>();
  for (const g of genres) genreCounts.set(g.slug, 0);
  for (const v of starterValid) {
    genreCounts.set(v.candidate.primary_genre, (genreCounts.get(v.candidate.primary_genre) ?? 0) + 1);
  }
  const poolByGenre = new Map<string, VerifiedCandidate[]>();
  for (const g of genres) poolByGenre.set(g.slug, []);
  for (const v of passingCurated) {
    poolByGenre.get(v.candidate.primary_genre)?.push(v);
  }
  const pickedCurated: VerifiedCandidate[] = [];
  while (pickedCurated.length < curatedNeeded) {
    const available = genres
      .map((g) => g.slug)
      .filter((slug) => (poolByGenre.get(slug)?.length ?? 0) > 0);
    if (available.length === 0) break;
    available.sort((a, b) => (genreCounts.get(a) ?? 0) - (genreCounts.get(b) ?? 0));
    const chosenSlug = available[0]!;
    const next = poolByGenre.get(chosenSlug)!.shift()!;
    pickedCurated.push(next);
    genreCounts.set(chosenSlug, (genreCounts.get(chosenSlug) ?? 0) + 1);
  }

  const pickedSet = new Set(pickedCurated);
  const selected = [...starterValid, ...pickedCurated];
  const alternates = passingCurated.filter((v) => !pickedSet.has(v));

  const nextOffset = new Map<string, number>();
  const seedChannels: SeedChannel[] = selected.map((v) => {
    const block = blockBySlug.get(v.candidate.primary_genre) ?? 100;
    const offset = (nextOffset.get(v.candidate.primary_genre) ?? 0) + 1;
    nextOffset.set(v.candidate.primary_genre, offset);
    return {
      channel_id: v.channelId!,
      handle: v.handle,
      title: v.title,
      avatar_url: v.avatarUrl,
      uploads_playlist_id: v.uploadsPlaylistId ?? undefined,
      primary_genre: v.candidate.primary_genre,
      genres: v.candidate.genres,
      number: block + offset,
    };
  });

  writeFileSync(resolve(here, 'channels.json'), `${JSON.stringify(seedChannels, null, 2)}\n`, 'utf8');

  const numberById = new Map(seedChannels.map((c) => [c.channel_id, c.number]));
  const reportLines: string[] = [
    '# TT-G2 Seed Verification Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    `YouTube Data API quota used: **${totalUnitsUsed}** / ${DAILY_QUOTA_STOP} units`,
    `Selected: **${seedChannels.length}** channels (${starterValid.length} starter + ${selected.length - starterValid.length} curated) · Alternates: **${alternates.length}** · Excluded candidates: **${rejectedCurated.length}**`,
    '',
    '> **Approval gate (MVP.md D11):** Nothing is seeded to production until Derek approves this list.',
    '',
    '## Starter Channel Flags (Review Required)',
    '',
    ...starters
      .filter((v) => v.error || v.eligibleCount < MIN_ELIGIBLE || d12Label(v) !== 'PASS')
      .map(
        (v) =>
          `- **${v.title}** (${v.candidate.input}): eligible=${v.eligibleCount}/${v.checkedCount} (excludes: ${formatExcludes(v.excludeSummary)}) · D12: ${d12Label(v)}${v.error ? ` · Error: ${v.error}` : ''}`,
      ),
    '',
    '## Selected Launch Lineup',
    '',
    '| # | Type | Title | URL | Genres | Eligible / Checked | D12 | Reason |',
    '|---|---|---|---|---|---|---|---|',
    ...selected
      .sort((a, b) => (numberById.get(a.channelId!) ?? 0) - (numberById.get(b.channelId!) ?? 0))
      .map((v) => {
        const num = numberById.get(v.channelId!) ?? 0;
        return `| ${num} | ${v.candidate.starter ? 'Starter' : 'Curated'} | ${v.title.replaceAll('|', '\\|')} | ${v.candidate.input} | ${v.candidate.genres.join(', ')} | ${v.eligibleCount}/${v.checkedCount} | ${d12Label(v)} | ${v.candidate.reason.replaceAll('|', '\\|')} |`;
      }),
    '',
    '## Verified Alternates',
    '',
    '| Title | URL | Primary Genre | Eligible / Checked | D12 | Reason |',
    '|---|---|---|---|---|---|',
    ...alternates.map(
      (v) =>
        `| ${v.title.replaceAll('|', '\\|')} | ${v.candidate.input} | ${v.candidate.primary_genre} | ${v.eligibleCount}/${v.checkedCount} | ${d12Label(v)} | ${v.candidate.reason.replaceAll('|', '\\|')} |`,
    ),
    '',
    '## Excluded Candidates (Did Not Meet §5.4 or D12)',
    '',
    '| Title | URL | Eligible / Checked | D12 | Excludes / Error |',
    '|---|---|---|---|---|',
    ...rejectedCurated.map(
      (v) =>
        `| ${v.title.replaceAll('|', '\\|')} | ${v.candidate.input} | ${v.eligibleCount}/${v.checkedCount} | ${d12Label(v)} | ${(v.error ?? formatExcludes(v.excludeSummary)).replace(/\s+/g, ' ').replaceAll('|', '\\|')} |`,
    ),
    '',
  ];

  const reportDir = resolve(repoRoot, 'docs/handoffs');
  mkdirSync(reportDir, { recursive: true });
  const reportPath = resolve(reportDir, 'TT-G2-seed-report.md');
  writeFileSync(reportPath, reportLines.join('\n'), 'utf8');
  console.log(`\nWrote seed/channels.json (${seedChannels.length} channels) and docs/handoffs/TT-G2-seed-report.md`);
  console.log(`Total YouTube API quota units used: ${totalUnitsUsed} / ${DAILY_QUOTA_STOP}`);
}

main().catch((err) => {
  console.error(redactApiKey(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
