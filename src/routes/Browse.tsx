import { Link, useLocation } from 'react-router-dom';
import type { Lineup, NowNext } from '../../shared/contract';
import { Button, Card, ChannelBadge, ProgressBar } from '../components';
import { useServerNow } from '../hooks/useServerNow';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useApiResource } from '../lib/api';
import { fixtureLineup, fixtureSlot, isFixtureMode } from '../lib/fixtures';

function progress(now: NowNext, nowMs: number): number {
  const duration = now.now.end - now.now.start;
  return duration > 0 ? Math.min(100, Math.max(0, ((nowMs - now.now.start) / duration) * 100)) : 0;
}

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
              {channels.map((channel) => {
                const nowNext = nowByNumber.get(channel.number);
                const genre = lineup.genres.find((item) => item.slug === channel.primaryGenre);
                return (
                  <Card className="browse-card" key={channel.id}>
                    <Link className="browse-card__tune" to={{ pathname: `/c/${channel.number}`, search: location.search }}>
                      <div className="browse-card__image">
                        {channel.kind !== 'mix' && nowNext?.now.thumbnailUrl
                          ? <img src={nowNext.now.thumbnailUrl} alt="" width="480" height="270" loading="lazy" />
                          : <ChannelBadge number={channel.number} title={channel.title} accent={genre?.color ?? '#7c5cff'} avatarUrl={channel.avatarUrl} mix={channel.kind === 'mix'} genreIcon={genre?.icon} />}
                        {nowNext && <span className="live-pill">LIVE</span>}
                      </div>
                      <div className="browse-card__body">
                        <div className="browse-card__channel">
                          <span className="channel-number">{channel.number}</span>
                          <strong>{channel.title}</strong>
                        </div>
                        <p>{nowNext?.now.title ?? (nowResult.loading ? 'Loading schedule…' : 'No current schedule')}</p>
                        {nowNext && <ProgressBar value={progress(nowNext, serverTime.now)} label={`${channel.title} program progress`} />}
                        <small>{nowNext ? `Up next: ${nowNext.next.title}` : channel.primaryGenre}</small>
                      </div>
                    </Link>
                    {channel.kind !== 'mix' && channel.youtubeUrl && <a className="browse-card__youtube" href={channel.youtubeUrl} target="_blank" rel="noopener noreferrer">
                      <img className="youtube-icon" src="/youtube-icon-16-white.svg" alt="" aria-hidden="true" />
                      <span>Open channel on YouTube ↗</span>
                    </a>}
                  </Card>
                );
              })}
            </div>
          </section>
        );
      })}
    </section>
  );
}
