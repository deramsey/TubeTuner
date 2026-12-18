import { useLocation } from 'react-router-dom';
import type { Lineup, NowNext } from '../../shared/contract';
import { Button } from '../components';
import { BrowseChannelCard } from '../components/BrowseChannelCard';
import { useServerNow } from '../hooks/useServerNow';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useApiResource } from '../lib/api';
import { fixtureLineup, fixtureSlot, isFixtureMode } from '../lib/fixtures';

export default function Browse() {
  useDocumentTitle('Browse');
  const location = useLocation();
  const fixtureMode = isFixtureMode();
  const serverTime = useServerNow(fixtureMode);
  const lineupResult = useApiResource<Lineup>('/api/lineup', !fixtureMode);
  const lineup = fixtureMode ? fixtureLineup : lineupResult.data;
  const numbers = lineup?.channels.map((channel) => channel.number) ?? [];
  const nowPath = `/api/now?numbers=${numbers.join(',')}`;
  const nowResult = useApiResource<NowNext[]>(nowPath, !fixtureMode && numbers.length > 0);
  const fixtureNowNext = lineup?.channels.map((channel) => ({
    channelNumber: channel.number,
    now: fixtureSlot(channel),
    next: fixtureSlot(channel, 1),
  })) ?? [];
  const nowByNumber = new Map(
    (fixtureMode ? fixtureNowNext : (nowResult.data ?? [])).map((item) => [item.channelNumber, item]),
  );

  if (!fixtureMode && lineupResult.loading && !lineup) {
    return <div className="route-loading" role="status">Loading channel lineup…</div>;
  }
  if (!fixtureMode && lineupResult.error && !lineup) {
    return <section className="route-error" role="alert"><p>{lineupResult.error.message}</p><button className="cw-button cw-button--secondary cw-button--md" onClick={lineupResult.refresh}>Retry</button></section>;
  }
  if (!lineup?.channels.length) {
    return <section className="empty-state"><h1>No channels to browse</h1><p>Channels will appear as they finish ingesting.</p></section>;
  }

  const shelves = [
    { id: 'mixes', title: 'Mixes', color: '', channels: lineup.channels.filter((channel) => channel.kind === 'mix') },
    ...lineup.genres.map((genre) => ({
      id: genre.slug, title: genre.name, color: genre.color,
      channels: lineup.channels.filter((channel) => channel.kind !== 'mix' && channel.primaryGenre === genre.slug),
    })),
  ];

  return (
    <section className="browse-page">
      <header className="page-heading">
        <div><span className="guide-header__kicker">FIND YOUR FREQUENCY</span><h1>Browse</h1></div>
        <p>Always something worth tuning into.</p>
      </header>
      {serverTime.error && !fixtureMode && <div className="route-error" role="alert"><p>{serverTime.error.message}</p><Button onClick={serverTime.retry}>Retry time sync</Button></div>}
      {nowResult.error && !fixtureMode && <div className="route-error" role="alert"><p>{nowResult.error.message}</p><Button onClick={nowResult.refresh}>Retry schedule</Button></div>}
      {shelves.map(({ id, title, color, channels }) => {
        if (!channels.length) return null;
        return (
          <section className="browse-shelf" key={id} aria-labelledby={`shelf-${id}`}>
            <header><span className="genre-dot" style={{ backgroundColor: color || '#7c5cff' }} /><h2 id={`shelf-${id}`}>{title}</h2><span>{channels.length} channels</span></header>
            <div className="browse-cards">
              {channels.map((channel) => (
                <BrowseChannelCard key={channel.id} channel={channel}
                  genre={lineup.genres.find((genre) => genre.slug === channel.primaryGenre)}
                  nowNext={nowByNumber.get(channel.number)} nowMs={serverTime.now} loading={nowResult.loading}
                  search={location.search} />
              ))}
            </div>
          </section>
        );
      })}
    </section>
  );
}
