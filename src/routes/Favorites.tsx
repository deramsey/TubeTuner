import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { Lineup, NowNext } from '../../shared/contract';
import { Button } from '../components';
import { BrowseChannelCard } from '../components/BrowseChannelCard';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useServerNow } from '../hooks/useServerNow';
import { useApiResource } from '../lib/api';
import { fixtureLineup, fixtureNowNext, isFixtureMode } from '../lib/fixtures';
import { readLocal, writeLocal } from '../lib/storage';

export default function Favorites() {
  useDocumentTitle('Favorites');
  const location = useLocation();
  const fixtureMode = isFixtureMode();
  const [favorites, setFavorites] = useState<number[]>(() => readLocal('favorites', []));
  const gridRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lineupResult = useApiResource<Lineup>('/api/lineup', !fixtureMode && favorites.length > 0);
  const lineup = fixtureMode ? fixtureLineup : lineupResult.data;
  const channels = lineup?.channels.filter(({ number }) => favorites.includes(number)) ?? [];
  const nowPath = `/api/now?numbers=${channels.map(({ number }) => number).join(',')}`;
  const nowResult = useApiResource<NowNext[]>(nowPath, !fixtureMode && channels.length > 0);
  const { now } = useServerNow(fixtureMode, channels.length > 0);
  const nowByNumber = new Map((fixtureMode ? fixtureNowNext : nowResult.data ?? []).map((item) => [item.channelNumber, item]));

  const removeFavorite = (number: number, index: number) => {
    const updated = favorites.filter((favorite) => favorite !== number);
    writeLocal('favorites', updated);
    setFavorites(updated);
    requestAnimationFrame(() => {
      const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('button');
      const next = buttons?.[index] ?? buttons?.[index - 1] ?? headingRef.current;
      next?.focus();
    });
  };

  return (
    <section className="browse-page favorites-page">
      <header className="page-heading">
        <h1 ref={headingRef} tabIndex={-1}>Favorites</h1>
      </header>
      {lineupResult.loading ? <p role="status">Loading your channels…</p>
        : lineupResult.error ? <div className="route-error" role="alert"><p>{lineupResult.error.message}</p><Button onClick={lineupResult.refresh}>Retry lineup</Button></div>
        : !channels.length ? <div className="empty-state favorites-empty">
          <h2>{favorites.length ? 'No favorites are on right now' : 'No favorites yet'}</h2>
          <p>{favorites.length ? 'Your saved channels will appear here when they’re back on the lineup.' : 'Star a channel while you watch to find it here next time.'}</p>
          <Link className="cw-button cw-button--secondary cw-button--md" to={{ pathname: '/browse', search: location.search }}>Browse channels</Link>
        </div>
        : <>
          {nowResult.error && <div className="route-error" role="alert"><p>{nowResult.error.message}</p><Button onClick={nowResult.refresh}>Retry schedule</Button></div>}
          <div className="browse-cards" ref={gridRef}>
            {channels.map((channel, index) => (
              <BrowseChannelCard key={channel.id} channel={channel} genre={lineup?.genres.find(({ slug }) => slug === channel.primaryGenre)}
                nowNext={nowByNumber.get(channel.number)} nowMs={now} loading={nowResult.loading} search={location.search}
                onRemoveFavorite={() => removeFavorite(channel.number, index)} />
            ))}
          </div>
        </>}
    </section>
  );
}
