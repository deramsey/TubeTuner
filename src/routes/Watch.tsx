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
  const idleTimer = useRef<number | null>(null);
  const barHeld = useRef(false);
  const digitTimer = useRef<number | null>(null);
  const [onboarded, setOnboarded] = useState(() => readLocal('onboarded', false));
  const [favorites, setFavorites] = useState<number[]>(() => readLocal('favorites', []));
  const [selectedNumber, setSelectedNumber] = useState(() => {
    if (params.number) return Number(params.number);
    return readLocal<number>('lastChannel', 101);
  });
  const [digitEntry, setDigitEntry] = useState('');
  const [startOver, setStartOver] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [barVisible, setBarVisible] = useState(true);
  const [muted, setMuted] = useState(() => readLocal('settings', { startMuted: false }).startMuted);
  const [playerMounted, setPlayerMounted] = useState(false);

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

  // Squeeze-back: bar slides in on activity, out after 4s idle (player resizes via layout).
  const wakeBar = () => {
    setBarVisible(true);
    if (idleTimer.current) window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => {
      if (barHeld.current) { wakeBar(); return; }
      setBarVisible(false);
    }, 4000);
  };

  // Guide over Watch is a squeeze-back panel (grid column / bottom row). If there is no room
  // for a >=200x200 player beside/above it, fall back to the full-screen guide route.
  const toggleGuide = () => {
    if (guideOpen) { setGuideOpen(false); return; }
    const wideLayout = window.innerWidth >= 1024;
    const phoneLayout = window.innerWidth <= 767;
    const availableWidth = window.innerWidth - (wideLayout ? 360 + 96 : 16);
    const availableHeight = wideLayout
      ? window.innerHeight - 204
      : window.innerHeight * 0.62 - (phoneLayout ? 224 : 204);
    if (availableWidth < 200 || availableHeight < 200) { navigate('/guide'); return; }
    setGuideOpen(true);
  };

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen();
  };

  useEffect(() => {
    wakeBar();
    return () => { if (idleTimer.current) window.clearTimeout(idleTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNumber]);

  useEffect(() => {
    const stage = stageRef.current?.querySelector('.player-stage');
    if (!stage) return;
    const updatePlayerPresence = () => setPlayerMounted(Boolean(stage.querySelector('iframe')));
    const observer = new MutationObserver(updatePlayerPresence);
    observer.observe(stage, { childList: true, subtree: true });
    updatePlayerPresence();
    return () => observer.disconnect();
  }, [onboarded]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      wakeBar();
      if (event.key === 'Escape' && guideOpen) { setGuideOpen(false); return; }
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
      if (event.key.toLowerCase() === 'g') toggleGuide();
      if (event.key.toLowerCase() === 'f') toggleFavorite();
      if (event.key.toLowerCase() === 'l') setStartOver(false);
      if (event.key.toLowerCase() === 'r') setStartOver(true);
      if (event.key.toLowerCase() === 't') toggleFullscreen();
    };
    window.addEventListener('keydown', onKeyDown);
    const onMouseMove = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('.player-stage')) return;
      wakeBar();
    };
    window.addEventListener('mousemove', onMouseMove);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove);
    };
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
    <section className={`watch-layout ${guideOpen ? 'has-guide' : ''}`}>
      <div className={`watch-stage ${barVisible ? 'bar-visible' : ''}`} ref={stageRef} data-testid="watch-stage">
        <div className="watch-stage__player">
          <div className="player-stage" data-testid="player-stage" aria-label="Video player stage">
            {isFixtureMode() && !playerMounted && <div className="fixture-stage-label">Fixture preview · Player engine pending</div>}
          </div>
        </div>
        <div className="now-bar-slot">
          <div
            className="now-bar"
            onPointerEnter={() => { barHeld.current = true; }}
            onPointerLeave={() => { barHeld.current = false; }}
            onFocus={() => { barHeld.current = true; wakeBar(); }}
            onBlur={() => { barHeld.current = false; }}
            onPointerDown={(event) => { swipeStart.current = event.clientY; }}
            onPointerCancel={() => { swipeStart.current = null; }}
            onPointerUp={(event) => {
              if (swipeStart.current === null) return;
              const delta = event.clientY - swipeStart.current;
              if (Math.abs(delta) > 48) surf(delta < 0 ? 1 : -1);
              swipeStart.current = null;
            }}
          >
          <ChannelBadge number={channel.number} title={channel.title} accent={genre.color} avatarUrl={channel.avatarUrl} />
          <div className="now-bar__info">
            {digitEntry && <div className="channel-entry" role="status" aria-live="polite">{digitEntry.padEnd(3, '–')}</div>}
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
            <IconButton label="Open guide" onClick={toggleGuide}>▦</IconButton>
            <IconButton label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted((value) => !value)}>{muted ? '◉' : '♪'}</IconButton>
            <IconButton label="Enter fullscreen" onClick={toggleFullscreen}>⛶</IconButton>
          </div>
          </div>
        </div>
      </div>
      {guideOpen && (
      <aside className="mini-guide" aria-label="Guide">
        <div className="mini-guide__header">
          <h2>Guide</h2><Chip accent={genre.color}>{genre.name}</Chip>
          <Button variant="ghost" size="sm" onClick={() => navigate('/guide')}>Full guide</Button>
          <IconButton label="Close guide" onClick={() => setGuideOpen(false)}>×</IconButton>
        </div>
        {fixtureChannels.map((item) => (
          <button className={`mini-guide__channel ${item.number === channel.number ? 'is-active' : ''}`} key={item.id} onClick={() => tune(item.number)}>
            <ChannelBadge number={item.number} title={item.title} accent={fixtureGenres.find((g) => g.slug === item.primaryGenre)?.color ?? '#7c5cff'} avatarUrl={item.avatarUrl} />
            <span><strong>{item.title}</strong><small>{fixtureSlot(item).title}</small></span>
          </button>
        ))}
      </aside>
      )}
    </section>
  );
}
