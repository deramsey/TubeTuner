import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ChannelBadge, Chip, IconButton, ProgressBar } from '../components';
import { fixtureChannels, fixtureGenres, fixtureSlot, isFixtureMode } from '../lib/fixtures';
import { readLocal, writeLocal } from '../lib/storage';

export default function Watch() {
  const params = useParams();
  const navigate = useNavigate();
  const stageRef = useRef<HTMLDivElement>(null);
  const swipeStart = useRef<number | null>(null);
  const digitTimer = useRef<number | null>(null);
  const [onboarded, setOnboarded] = useState(() => readLocal('onboarded', false));
  const [favorites, setFavorites] = useState<number[]>(() => readLocal('favorites', []));
  const [selectedNumber, setSelectedNumber] = useState(() => {
    if (params.number) return Number(params.number);
    return readLocal<number>('lastChannel', 101);
  });
  const [digitEntry, setDigitEntry] = useState('');
  const [startOver, setStartOver] = useState(false);
  const [muted, setMuted] = useState(() => readLocal('settings', { startMuted: false }).startMuted);

  const channelIndex = Math.max(0, fixtureChannels.findIndex((channel) => channel.number === selectedNumber));
  const safeIndex = channelIndex >= 0 ? channelIndex : 0;
  const channel = fixtureChannels[safeIndex];
  const genre = fixtureGenres.find((item) => item.slug === channel.primaryGenre) ?? fixtureGenres[0];
  const now = fixtureSlot(channel);
  const next = fixtureSlot(channel, 1);

  const tune = (number: number) => {
    const nextChannel = fixtureChannels.find((item) => item.number === number) ?? fixtureChannels[0];
    setSelectedNumber(nextChannel.number);
    setStartOver(false);
    writeLocal('lastChannel', nextChannel.number);
    navigate(`/c/${nextChannel.number}`, { replace: true });
  };

  const surf = (delta: number) => {
    tune(fixtureChannels[(safeIndex + delta + fixtureChannels.length) % fixtureChannels.length].number);
  };

  const toggleFavorite = () => {
    const nextFavorites = favorites.includes(channel.number)
      ? favorites.filter((number) => number !== channel.number)
      : [...favorites, channel.number];
    setFavorites(nextFavorites);
    writeLocal('favorites', nextFavorites);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^[0-9]$/.test(event.key)) {
        const nextEntry = `${digitEntry}${event.key}`.slice(-3);
        setDigitEntry(nextEntry);
        if (digitTimer.current) window.clearTimeout(digitTimer.current);
        digitTimer.current = window.setTimeout(() => {
          const number = Number(nextEntry);
          if (fixtureChannels.some((item) => item.number === number)) tune(number);
          setDigitEntry('');
        }, 1500);
      }
      if (event.key === 'ArrowUp') { event.preventDefault(); surf(1); }
      if (event.key === 'ArrowDown') { event.preventDefault(); surf(-1); }
      if (event.key.toLowerCase() === 'g') navigate('/guide');
      if (event.key.toLowerCase() === 'f') toggleFavorite();
      if (event.key.toLowerCase() === 'l') setStartOver(false);
      if (event.key.toLowerCase() === 'r') setStartOver(true);
      if (event.key.toLowerCase() === 't') void stageRef.current?.requestFullscreen();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const enterWatch = () => {
    setOnboarded(true);
    writeLocal('onboarded', true);
  };

  if (!onboarded) {
    return (
      <section className="tune-splash">
        <div className="tune-splash__glow" aria-hidden="true" />
        <div className="tune-splash__content">
          <span className="tune-splash__eyebrow">CouchWave</span>
          <h1>Tune In...<br />Sit Back</h1>
          <Button variant="primary" size="lg" onClick={enterWatch}>Tune In</Button>
        </div>
      </section>
    );
  }

  return (
    <section className="watch-layout">
      {digitEntry && <div className="channel-entry" role="status" aria-live="polite">{digitEntry.padEnd(3, '–')}</div>}
      <div className="watch-main">
        <div className="player-stage" ref={stageRef} data-testid="player-stage" aria-label="Video player stage">
          {isFixtureMode() && <div className="fixture-stage-label">Fixture preview · Player engine pending</div>}
        </div>
        <div
          className="now-bar"
          onPointerDown={(event) => { swipeStart.current = event.clientY; }}
          onPointerUp={(event) => {
            if (swipeStart.current === null) return;
            const delta = event.clientY - swipeStart.current;
            if (Math.abs(delta) > 48) surf(delta < 0 ? 1 : -1);
            swipeStart.current = null;
          }}
        >
          <ChannelBadge number={channel.number} title={channel.title} accent={genre.color} avatarUrl={channel.avatarUrl} />
          <div className="now-bar__info">
            <div className="now-bar__title"><strong>{channel.title}</strong><span>{now.title}</span></div>
            <ProgressBar value={startOver ? 8 : 38} label="Live progress" />
            <div className="now-bar__next"><span>Up next</span><strong>{next.title}</strong></div>
          </div>
          <div className="watch-controls" aria-label="Playback controls">
            <Button variant="ghost" size="sm" onClick={() => setStartOver(true)}>Start Over</Button>
            <Button variant={startOver ? 'secondary' : 'primary'} size="sm" onClick={() => setStartOver(false)}>
              {startOver ? 'Back to Live' : '● Live'}
            </Button>
            <IconButton label="Channel up" onClick={() => surf(1)}>▲</IconButton>
            <IconButton label="Channel down" onClick={() => surf(-1)}>▼</IconButton>
            <IconButton label={favorites.includes(channel.number) ? 'Remove favorite' : 'Add favorite'} pressed={favorites.includes(channel.number)} onClick={toggleFavorite}>★</IconButton>
            <IconButton label="Open guide" onClick={() => navigate('/guide')}>▦</IconButton>
            <IconButton label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted((value) => !value)}>{muted ? '◉' : '♪'}</IconButton>
            <IconButton label="Enter fullscreen" onClick={() => stageRef.current?.requestFullscreen()}>⛶</IconButton>
          </div>
        </div>
      </div>
      <aside className="mini-guide" aria-label="Mini guide">
        <div className="mini-guide__header"><h2>Surf</h2><Chip accent={genre.color}>{genre.name}</Chip></div>
        {fixtureChannels.map((item) => (
          <button className={`mini-guide__channel ${item.number === channel.number ? 'is-active' : ''}`} key={item.id} onClick={() => tune(item.number)}>
            <ChannelBadge number={item.number} title={item.title} accent={fixtureGenres.find((g) => g.slug === item.primaryGenre)?.color ?? '#7c5cff'} avatarUrl={item.avatarUrl} />
            <span><strong>{item.title}</strong><small>{fixtureSlot(item).title}</small></span>
          </button>
        ))}
      </aside>
    </section>
  );
}
