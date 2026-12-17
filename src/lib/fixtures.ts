import type { Channel, Genre, Lineup, NowNext, Slot } from '../../shared/contract';

export const fixtureGenres: Genre[] = [
  { slug: 'science', name: 'Science & Nature', color: '#22D3EE', icon: 'atom', numberBlock: 100 },
  { slug: 'tech', name: 'Tech & Gadgets', color: '#7C5CFF', icon: 'chip', numberBlock: 200 },
  { slug: 'gaming', name: 'Gaming', color: '#8B7CF6', icon: 'gamepad', numberBlock: 300 },
  { slug: 'comedy', name: 'Comedy & Sketch', color: '#F59E0B', icon: 'smile', numberBlock: 400 },
  { slug: 'food', name: 'Food & Cooking', color: '#F97316', icon: 'fork', numberBlock: 500 },
];

export const fixtureChannels: Channel[] = [
  { id: 'UCsXVk37bltHxD1rDPwtNM8Q', number: 101, title: 'Kurzgesagt', handle: '@kurzgesagt', avatarUrl: 'https://i.ytimg.com/vi/JXeJANDKwDc/hqdefault.jpg', primaryGenre: 'science', genres: ['science'], youtubeUrl: 'https://www.youtube.com/@kurzgesagt' },
  { id: 'UCHnyfMqiRRG1u-2MsSQLbXA', number: 102, title: 'Veritasium', handle: '@veritasium', avatarUrl: 'https://i.ytimg.com/vi/aircAruvnKk/hqdefault.jpg', primaryGenre: 'science', genres: ['science'], youtubeUrl: 'https://www.youtube.com/@veritasium' },
  { id: 'UCBJycsmduvYEL83R_U4JriQ', number: 103, title: 'Marques Brownlee', handle: '@mkbhd', avatarUrl: 'https://i.ytimg.com/vi/5e1ps0m1D7Y/hqdefault.jpg', primaryGenre: 'tech', genres: ['tech'], youtubeUrl: 'https://www.youtube.com/@mkbhd' },
  { id: 'UCXuqSBlHAE6Xw-yeJA0Tunw', number: 104, title: 'Linus Tech Tips', handle: '@LinusTechTips', avatarUrl: 'https://i.ytimg.com/vi/5GdH0LhUelQ/hqdefault.jpg', primaryGenre: 'tech', genres: ['tech'], youtubeUrl: 'https://www.youtube.com/@LinusTechTips' },
  { id: 'UC-lHJZR3Gqxm24_Vd_AJ5Yw', number: 301, title: 'PewDiePie', handle: '@PewDiePie', avatarUrl: 'https://i.ytimg.com/vi/1n2Bv7lPB8Q/hqdefault.jpg', primaryGenre: 'gaming', genres: ['gaming'], youtubeUrl: 'https://www.youtube.com/@PewDiePie' },
  { id: 'UCQ7zW9wE5uZ3M1fR8Qp1mJg', number: 401, title: 'Good Mythical Morning', handle: '@GoodMythicalMorning', avatarUrl: 'https://i.ytimg.com/vi/example/hqdefault.jpg', primaryGenre: 'comedy', genres: ['comedy'], youtubeUrl: 'https://www.youtube.com/@GoodMythicalMorning' },
  { id: 'UC2X3WvN5gQ1m4dK3v6pJmZA', number: 501, title: 'Bon Appetit', handle: '@bonappetit', avatarUrl: 'https://i.ytimg.com/vi/example/hqdefault.jpg', primaryGenre: 'food', genres: ['food'], youtubeUrl: 'https://www.youtube.com/@bonappetit' },
];

export const fixtureLineup: Lineup = {
  genres: fixtureGenres,
  channels: fixtureChannels,
  version: 'fixture-v1',
};

export function fixtureSlot(channel: Channel, index = 0): Slot {
  const now = Date.now();
  const duration = 15 * 60 * 1000;
  return {
    videoId: `fixture-${channel.number}-${index}`,
    title: index === 0 ? `Tonight in ${channel.title}` : `Up next on ${channel.title}`,
    thumbnailUrl: channel.avatarUrl,
    start: now - duration / 3,
    end: now + (duration * 2) / 3,
  };
}

export const fixtureNowNext: NowNext[] = fixtureChannels.map((channel) => ({
  channelNumber: channel.number,
  now: fixtureSlot(channel),
  next: fixtureSlot(channel, 1),
}));

export function isFixtureMode(): boolean {
  return new URLSearchParams(window.location.search).get('fixtures') === '1';
}
