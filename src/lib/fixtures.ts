import type { Channel, Genre, GuideRow, Lineup, NowNext, Slot } from '../../shared/contract';

export const fixtureGenres: Genre[] = [
  { slug: 'science', name: 'Science & Nature', color: '#22D3EE', icon: 'atom', numberBlock: 100 },
  { slug: 'tech', name: 'Tech & Gadgets', color: '#7C5CFF', icon: 'chip', numberBlock: 200 },
  { slug: 'gaming', name: 'Gaming', color: '#8B7CF6', icon: 'gamepad', numberBlock: 300 },
  { slug: 'comedy', name: 'Comedy & Sketch', color: '#F59E0B', icon: 'smile', numberBlock: 400 },
  { slug: 'food', name: 'Food & Cooking', color: '#F97316', icon: 'fork', numberBlock: 500 },
  { slug: 'art-music', name: 'Art & Music', color: '#F472B6', icon: 'palette', numberBlock: 1000 },
];

const fixtureCreators: Channel[] = [
  { id: 'UCsXVk37bltHxD1rDPwtNM8Q', number: 101, title: 'Kurzgesagt', handle: '@kurzgesagt', avatarUrl: 'https://i.ytimg.com/vi/JXeJANDKwDc/hqdefault.jpg', primaryGenre: 'science', genres: ['science'], youtubeUrl: 'https://www.youtube.com/@kurzgesagt' },
  { id: 'UCHnyfMqiRRG1u-2MsSQLbXA', number: 102, title: 'Veritasium', handle: '@veritasium', avatarUrl: 'https://i.ytimg.com/vi/aircAruvnKk/hqdefault.jpg', primaryGenre: 'science', genres: ['science'], youtubeUrl: 'https://www.youtube.com/@veritasium' },
  { id: 'UCBJycsmduvYEL83R_U4JriQ', number: 201, title: 'Marques Brownlee', handle: '@mkbhd', avatarUrl: 'https://i.ytimg.com/vi/5e1ps0m1D7Y/hqdefault.jpg', primaryGenre: 'tech', genres: ['tech'], youtubeUrl: 'https://www.youtube.com/@mkbhd' },
  { id: 'UCXuqSBlHAE6Xw-yeJA0Tunw', number: 202, title: 'Linus Tech Tips', handle: '@LinusTechTips', avatarUrl: 'https://i.ytimg.com/vi/5GdH0LhUelQ/hqdefault.jpg', primaryGenre: 'tech', genres: ['tech'], youtubeUrl: 'https://www.youtube.com/@LinusTechTips' },
  { id: 'UC-lHJZR3Gqxm24_Vd_AJ5Yw', number: 301, title: 'PewDiePie', handle: '@PewDiePie', avatarUrl: 'https://i.ytimg.com/vi/1n2Bv7lPB8Q/hqdefault.jpg', primaryGenre: 'gaming', genres: ['gaming'], youtubeUrl: 'https://www.youtube.com/@PewDiePie' },
  { id: 'UCQ7zW9wE5uZ3M1fR8Qp1mJg', number: 401, title: 'Good Mythical Morning', handle: '@GoodMythicalMorning', avatarUrl: 'https://i.ytimg.com/vi/example/hqdefault.jpg', primaryGenre: 'comedy', genres: ['comedy'], youtubeUrl: 'https://www.youtube.com/@GoodMythicalMorning' },
  { id: 'UC2X3WvN5gQ1m4dK3v6pJmZA', number: 501, title: 'Bon Appetit', handle: '@bonappetit', avatarUrl: 'https://i.ytimg.com/vi/example/hqdefault.jpg', primaryGenre: 'food', genres: ['food'], youtubeUrl: 'https://www.youtube.com/@bonappetit' },
  { id: 'fixture-art-creator', number: 1001, title: 'Art Studio', avatarUrl: '', primaryGenre: 'art-music', genres: ['art-music'], youtubeUrl: 'https://www.youtube.com/' },
];

const fixtureMixes: Channel[] = fixtureGenres
  .filter((genre) => ['science', 'tech', 'art-music'].includes(genre.slug))
  .map((genre) => ({
    id: `mix:${genre.slug}`, number: genre.numberBlock, title: `${genre.name} Mix`,
    kind: 'mix', avatarUrl: '', youtubeUrl: '', primaryGenre: genre.slug, genres: [genre.slug],
  }));

export const fixtureChannels: Channel[] = [...fixtureCreators, ...fixtureMixes].sort((a, b) => a.number - b.number);

const syntheticGuideChannels: Channel[] = Array.from({ length: 250 - fixtureChannels.length }, (_, index) => {
  const source = fixtureCreators[index % fixtureCreators.length]!;
  const genre = fixtureGenres.find((item) => item.slug === source.primaryGenre)!;
  const genreSources = fixtureCreators.filter((item) => item.primaryGenre === source.primaryGenre);
  const sourceIndex = genreSources.indexOf(source);
  const generation = Math.floor(index / fixtureCreators.length);
  return {
    ...source,
    id: `${source.id}-guide-${index}`,
    number: genre.numberBlock + 3 + generation * genreSources.length + sourceIndex,
  };
});

export const fixtureGuideChannels: Channel[] = [...fixtureChannels, ...syntheticGuideChannels].sort((a, b) => a.number - b.number);

export const fixtureLineup: Lineup = {
  genres: fixtureGenres,
  channels: fixtureChannels,
  version: 'fixture-v1',
};

export function fixtureSlot(channel: Channel, index = 0): Slot {
  const now = Date.now();
  const duration = 15 * 60 * 1000;
  const start = Math.floor(now / duration) * duration + index * duration;
  const creators = fixtureCreators.filter((item) => item.primaryGenre === channel.primaryGenre);
  const creator = channel.kind === 'mix' ? creators[((index % creators.length) + creators.length) % creators.length] : undefined;
  return {
    videoId: `fixture-${channel.number}-${index}`,
    title: index === 0 ? `Now on ${channel.title}` : index === 1 ? `Up next on ${channel.title}` : `Program ${index + 1} · ${channel.title}`,
    thumbnailUrl: creator?.avatarUrl ?? channel.avatarUrl,
    start,
    end: start + duration,
    ...(creator ? { creator: { channelId: creator.id, channelNumber: creator.number, title: creator.title } } : {}),
  };
}

export function fixtureGuideRows(channels: Channel[], from: number, to: number): GuideRow[] {
  return channels.map((channel) => {
    const first = fixtureSlot(channel);
    const firstIndex = Math.floor((from - first.start) / (first.end - first.start));
    const slots: Slot[] = [];
    for (let index = firstIndex; ; index += 1) {
      const slot = fixtureSlot(channel, index);
      if (slot.start >= to) break;
      if (slot.end > from) slots.push(slot);
    }
    return { channelNumber: channel.number, slots };
  });
}

export const fixtureNowNext: NowNext[] = fixtureChannels.map((channel) => ({
  channelNumber: channel.number,
  now: fixtureSlot(channel),
  next: fixtureSlot(channel, 1),
}));

export function isFixtureMode(): boolean {
  return new URLSearchParams(window.location.search).get('fixtures') === '1';
}
