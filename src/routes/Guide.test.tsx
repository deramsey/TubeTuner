import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Lineup } from '../../shared/contract';
import Guide from './Guide';

const state = vi.hoisted(() => ({ lineup: null as Lineup | null }));

vi.mock('../hooks/useServerNow', () => ({
  useServerNow: () => ({ now: 0, synced: true, error: null, retry: () => {} }),
}));

vi.mock('../lib/api', () => ({
  useApiResource: (path: string) => ({
    data: path === '/api/lineup' ? state.lineup : { rows: [] },
    loading: false,
    error: null,
    refresh: () => {},
  }),
}));

describe('Guide lineup states', () => {
  afterEach(() => {
    state.lineup = null;
    vi.unstubAllGlobals();
  });

  function render(lineup: Lineup) {
    state.lineup = lineup;
    vi.stubGlobal('window', {
      location: { search: '' },
      innerHeight: 900,
      matchMedia: () => ({ matches: false }),
      localStorage: { getItem: () => null },
    });
    return renderToStaticMarkup(<MemoryRouter><Guide /></MemoryRouter>);
  }

  it('shows a Browse link instead of an empty grid when no channels are live', () => {
    const markup = render({ genres: [], channels: [], version: 'test' });
    expect(markup).toContain('Channels are still warming up');
    expect(markup).toContain('href="/browse"');
    expect(markup).not.toContain('role="grid"');
  });

  it('keeps named keyboard-focusable scrolling and a roving grid cell for a live channel', () => {
    const markup = render({
      genres: [{ slug: 'science', name: 'Science', color: '#ffffff', icon: 'atom', numberBlock: 100 }],
      channels: [{ id: 'test', number: 101, title: 'Test', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: 'https://www.youtube.com/' }],
      version: 'test',
    });
    expect(markup).toContain('role="grid" aria-label="Channel guide" tabindex="0"');
    expect(markup).toContain('role="rowgroup" aria-label="Channel guide rows"');
    expect(markup).toContain('data-row="0" data-col="0" tabindex="0"');
  });
});
