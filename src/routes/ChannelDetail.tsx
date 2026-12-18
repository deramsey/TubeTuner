import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useState } from 'react';
import type { Lineup, ScheduleResponse } from '../../shared/contract';
import { Button, ChannelBadge, Chip, ProgressBar } from '../components';
import { useServerNow } from '../hooks/useServerNow';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useApiResource } from '../lib/api';
import { fixtureLineup, fixtureSlot, isFixtureMode } from '../lib/fixtures';
import { readLocal, writeLocal } from '../lib/storage';

export default function ChannelDetail() {
  const { number: rawNumber } = useParams();
  const number = Number(rawNumber);
  const location = useLocation();
  const navigate = useNavigate();
  const fixtureMode = isFixtureMode();
  const time = useServerNow(fixtureMode);
  const lineupResult = useApiResource<Lineup>('/api/lineup', !fixtureMode);
  const lineup = fixtureMode ? fixtureLineup : lineupResult.data;
  const channel = lineup?.channels.find((item) => item.number === number);
  useDocumentTitle(channel?.title ?? 'Channel');
  const windowFrom = Math.floor(time.now / (5 * 60 * 1000)) * (5 * 60 * 1000);
  const schedulePath = `/api/channels/${encodeURIComponent(String(number))}/schedule?from=${windowFrom}&to=${windowFrom + 12 * 60 * 60 * 1000}`;
  const scheduleResult = useApiResource<ScheduleResponse>(schedulePath, !fixtureMode && time.synced && Number.isSafeInteger(number) && number > 0);
  const [favorites, setFavorites] = useState<number[]>(() => readLocal('favorites', []));
  const genre = channel && lineup?.genres.find((item) => item.slug === channel.primaryGenre);
  const slots = fixtureMode && channel
    ? Array.from({ length: 48 }, (_, index) => fixtureSlot(channel, index - 1))
    : (scheduleResult.data?.slots ?? []);
  const favorite = favorites.includes(number);

  const toggleFavorite = () => {
    const updated = favorite ? favorites.filter((item) => item !== number) : [...favorites, number];
    setFavorites(updated);
    writeLocal('favorites', updated);
  };

  if (!fixtureMode && (lineupResult.loading || (!time.synced && !time.error) || (time.synced && scheduleResult.loading)) && !channel) {
    return <div className="route-loading" role="status">Loading channel…</div>;
  }
  if (!fixtureMode && lineupResult.error && !lineup) {
    return <section className="route-error" role="alert"><p>{lineupResult.error.message}</p><Button onClick={lineupResult.refresh}>Retry</Button></section>;
  }
  if (!channel) {
    return <section className="empty-state"><h1>Channel not found</h1><Button onClick={() => navigate(`/browse${location.search}`)}>Browse channels</Button></section>;
  }

  const creators = channel.kind === 'mix'
    ? (lineup?.channels ?? []).filter((item) => item.kind !== 'mix' && item.primaryGenre === channel.primaryGenre)
    : [];

  return (
    <section className="channel-page">
      <header className="channel-hero">
        <ChannelBadge number={channel.number} title={channel.title} accent={genre?.color ?? '#7c5cff'} avatarUrl={channel.avatarUrl} mix={channel.kind === 'mix'} genreIcon={genre?.icon} />
        <div className="channel-hero__info">
          <span className="guide-header__kicker">CHANNEL {channel.number}</span>
          <h1>{channel.title}</h1>
          <div className="channel-genres">{channel.genres.map((slug) => {
            const item = lineup?.genres.find((entry) => entry.slug === slug);
            return item ? <Chip key={slug} accent={item.color}>{item.name}</Chip> : null;
          })}</div>
        </div>
        <div className="channel-hero__actions">
          <Button variant="primary" onClick={() => navigate(`/c/${channel.number}${location.search}`)}>Watch live</Button>
          <Button variant="secondary" aria-pressed={favorite} onClick={toggleFavorite}>{favorite ? '★ Favorited' : '☆ Favorite'}</Button>
          {channel.kind !== 'mix' && channel.youtubeUrl && <a className="cw-button cw-button--ghost cw-button--md" href={channel.youtubeUrl} target="_blank" rel="noopener noreferrer">
            <img className="youtube-icon" src="/youtube-icon-16-white.svg" alt="" aria-hidden="true" />
            Open on YouTube ↗
          </a>}
        </div>
      </header>
      {channel.kind === 'mix' && <section className="mix-creators" aria-labelledby="mix-creators-heading">
        <h2 id="mix-creators-heading">Creators in this mix</h2>
        {creators.length
          ? <ul>{creators.map((creator) => <li key={creator.id}><Link to={{ pathname: `/channel/${creator.number}`, search: location.search }}>{creator.title}</Link></li>)}</ul>
          : <p>No creators are available in this genre right now.</p>}
      </section>}
      <section className="schedule-section" aria-labelledby="schedule-heading">
        <div className="section-heading"><div><span className="guide-header__kicker">TODAY</span><h2 id="schedule-heading">Program schedule</h2></div></div>
        {time.error && !fixtureMode && <div className="route-error" role="alert"><p>{time.error.message}</p><Button onClick={time.retry}>Retry time sync</Button></div>}
        {scheduleResult.error && !fixtureMode && <div className="route-error" role="alert"><p>{scheduleResult.error.message}</p><Button onClick={scheduleResult.refresh}>Retry schedule</Button></div>}
        {!fixtureMode && (!time.synced || scheduleResult.loading) && !time.error && <p role="status">Loading schedule…</p>}
        {!fixtureMode && !scheduleResult.loading && !scheduleResult.error && !slots.length && <p className="empty-state">No schedule is available for this channel right now.</p>}
        <ol className="schedule-list">
          {slots.map((slot) => {
            const current = slot.start <= time.now && time.now < slot.end;
            const duration = slot.end - slot.start;
            const percent = duration > 0 ? Math.min(100, Math.max(0, ((time.now - slot.start) / duration) * 100)) : 0;
            return (
              <li className={`schedule-item ${current ? 'is-current' : ''}`} key={`${slot.videoId}-${slot.start}`}>
                <div className="schedule-item__time">
                  <span>{new Date(slot.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                  {current && <span className="live-pill">NOW</span>}
                </div>
                <div className="schedule-item__details">
                  <strong>{slot.title}</strong>
                  {current && <ProgressBar value={percent} label="Current program progress" />}
                </div>
                {slot.thumbnailUrl && <img src={slot.thumbnailUrl} alt="" width="160" height="90" loading="lazy" />}
              </li>
            );
          })}
        </ol>
      </section>
    </section>
  );
}
