import { describe, expect, it } from 'vitest';
import { fixtureChannels, fixtureGuideChannels, fixtureSlot } from './fixtures';

describe('mix fixtures', () => {
  it('keeps unique guide channels and includes each mix once', () => {
    expect(new Set(fixtureGuideChannels.map((channel) => channel.id)).size).toBe(fixtureGuideChannels.length);
    expect(new Set(fixtureGuideChannels.map((channel) => channel.number)).size).toBe(fixtureGuideChannels.length);
    expect(fixtureGuideChannels.filter((channel) => channel.kind === 'mix')).toEqual(fixtureChannels.filter((channel) => channel.kind === 'mix'));
  });

  it('attributes mix slots to creators in the genre, including earlier slots', () => {
    for (const mix of fixtureChannels.filter((channel) => channel.kind === 'mix')) {
      for (const index of [-1, 0, 1]) {
        const creator = fixtureSlot(mix, index).creator;
        const source = fixtureChannels.find((channel) => channel.id === creator?.channelId);
        expect(source?.primaryGenre).toBe(mix.primaryGenre);
        expect(source?.number).toBe(creator?.channelNumber);
      }
    }
    expect(fixtureSlot(fixtureChannels.find((channel) => channel.kind !== 'mix')!).creator).toBeUndefined();
  });
});
