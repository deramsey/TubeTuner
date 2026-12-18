import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Lineup, Slot, SlotCreator } from '../../shared/contract';
import { Button, ChannelBadge, Chip, IconButton, ProgressBar, Toast } from '../components';
import { ChannelFinder } from '../components/ChannelFinder';
import { WatchIcon } from '../components/WatchIcon';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useServerNow } from '../hooks/useServerNow';
import { useWatchFinder } from '../hooks/useWatchFinder';
import { fixtureGenres, fixtureLineup, fixtureSlot, isFixtureMode } from '../lib/fixtures';
import { useApiResource } from '../lib/api';
import { readLocal, writeLocal } from '../lib/storage';
import { lastChannel, recordTune, scheduleSleepExpiry, sleepMinutes, surpriseChannel, type SleepMinutes } from '../lib/viewerShortcuts';
import { createPlayerEngine, type CouchWavePlayerEngine, type PlaybackState } from '../player';
import type { GuideSelection } from './guideContext';

export default function Watch() {
  const params = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isFullGuide = /^\/guide\/?$/.test(location.pathname);
  const fixtureMode = isFixtureMode();
  const stageRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const lastFocusedControl = useRef<HTMLElement | null>(null);
  const { finderOpen, finderRequested, finderButtonRef, openFinder, closeFinder } = useWatchFinder();
  const engineRef = useRef<CouchWavePlayerEngine | null>(null);
  const swipeStart = useRef<number | null>(null);
  const idleTimer = useRef<number | null>(null);
  const barFocused = useRef(false);
  const digitTimer = useRef<number | null>(null);
  const sleepEndedRef = useRef(false);
  const [onboarded, setOnboarded] = useState(() => readLocal('onboarded', false) || location.state?.tune === true);
  const [favorites, setFavorites] = useState<number[]>(() => readLocal('favorites', []));
  const [recents, setRecents] = useState<number[]>(() => {
    const saved = readLocal<number[]>('recents', []);
    const last = readLocal<number | null>('lastChannel', null);
    return last !== null && !saved.includes(last) ? [last, ...saved] : saved;
  });
  const [storedNumber, setStoredNumber] = useState(() => {
    if (params.number && Number.isSafeInteger(Number(params.number))) return Number(params.number);
    return readLocal<number>('lastChannel', 101);
  });
  const [digitEntry, setDigitEntry] = useState('');
  const [fixtureStartOver, setFixtureStartOver] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sleepChoice, setSleepChoice] = useState<SleepMinutes>(0);
  const [sleepDeadline, setSleepDeadline] = useState<number | null>(null);
  const [sleepRemaining, setSleepRemaining] = useState(0);
  const [sleepEnded, setSleepEnded] = useState(false);
  const [barVisible, setBarVisible] = useState(true);
  const [playback, setPlayback] = useState<(PlaybackState & { creator?: SlotCreator }) | null>(null);
  const [guidePreview, setGuidePreview] = useState<{ key: string; selection: GuideSelection } | null>(null);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [fixtureMuted, setFixtureMuted] = useState(() => readLocal('settings', { startMuted: false }).startMuted);
  const [fixtureVolume, setFixtureVolume] = useState(() => {
    const saved = readLocal<{ volume?: number }>('settings', {}).volume;
    return typeof saved === 'number' && Number.isFinite(saved) ? Math.min(100, Math.max(0, Math.round(saved))) : 100;
  });
  const fixtureLastVolume = useRef(fixtureVolume > 0 ? fixtureVolume : 100);
  const lineupResult = useApiResource<Lineup>('/api/lineup', !fixtureMode);
  const lineup = fixtureMode ? fixtureLineup : lineupResult.data;
  const channelList = [...(lineup?.channels ?? [])].sort((a, b) => a.number - b.number);
  const channelNumbers = channelList.map((item) => item.number);
  const playerReady = fixtureMode || Boolean(lineup?.channels.length);
  const serverTime = useServerNow(fixtureMode, onboarded || isFullGuide);

  const routeNumber = params.number ? Number(params.number) : NaN;
  const requestedNumber = Number.isSafeInteger(routeNumber) ? routeNumber : storedNumber;
  const selectedNumber = lineup?.channels.some((item) => item.number === requestedNumber)
    ? requestedNumber
    : (lineup?.channels[0]?.number ?? requestedNumber);
  const selectedNumberRef = useRef(selectedNumber);
  const recentsRef = useRef(recents);
  const channel = lineup?.channels.find((item) => item.number === selectedNumber) ?? lineup?.channels[0];
  useDocumentTitle(isFullGuide ? 'Guide' : onboarded && channel ? channel.title : '');
  const genre = channel
    ? (lineup?.genres.find((item) => item.slug === channel.primaryGenre) ?? fixtureGenres[0]!)
    : null;
  const fixtureNow = channel ? fixtureSlot(channel) : null;
  const fixtureNext = channel ? fixtureSlot(channel, 1) : null;
  const activeSlot: Slot | null = fixtureMode
    ? fixtureNow
    : playback?.videoId
      ? {
          videoId: playback.videoId,
          title: playback.title,
          thumbnailUrl: '',
          start: playback.slotStart,
          end: playback.slotEnd,
          creator: playback.channelNumber === selectedNumber ? playback.creator : undefined,
        }
      : null;
  const progress = fixtureMode && fixtureNow
    ? (fixtureStartOver ? 8 : 38)
    : playback && playback.slotEnd > playback.slotStart
      ? Math.min(100, Math.max(0, playback.position / ((playback.slotEnd - playback.slotStart) / 1000) * 100))
      : 0;
  const activeNext = fixtureMode
    ? fixtureNext
    : playback?.channelNumber === selectedNumber && playback.upNext
      ? { ...playback.upNext, thumbnailUrl: '', end: playback.upNext.start }
      : null;
  const activeChannel = channel ?? null;
  const currentMuted = fixtureMode
    ? fixtureMuted || fixtureVolume === 0
    : (playback?.muted ?? readLocal('settings', { startMuted: false }).startMuted);
  const currentVolume = fixtureMode ? fixtureVolume : (playback?.volume ?? fixtureVolume);
  const previousNumber = lastChannel(recents, selectedNumber, channelNumbers);
  const guideSelection = guidePreview?.key === location.key ? guidePreview.selection : null;
  const previewChannel = guideSelection ? guideSelection.channel : activeChannel;
  const previewSlot = guideSelection ? guideSelection.slot : (fixtureMode || playback?.channelNumber === selectedNumber ? activeSlot : null);
  const previewProgress = previewSlot && previewSlot.end > previewSlot.start
    ? Math.max(0, Math.min(100, (serverTime.now - previewSlot.start) / (previewSlot.end - previewSlot.start) * 100))
    : 0;
  const previewTime = previewSlot
    ? serverTime.now < previewSlot.start ? `Starts in ${Math.ceil((previewSlot.start - serverTime.now) / 60_000)} min`
      : serverTime.now < previewSlot.end ? `${Math.ceil((previewSlot.end - serverTime.now) / 60_000)} min left` : 'Ended'
    : '';

  const changeVolume = (volume: number) => {
    const next = Math.min(100, Math.max(0, Math.round(volume)));
    if (!fixtureMode) {
      engineRef.current?.setVolume(next);
      return;
    }
    if (next > 0) fixtureLastVolume.current = next;
    setFixtureVolume(next);
    setFixtureMuted(next === 0);
    const settings = readLocal('settings', { startMuted: false });
    writeLocal('settings', { ...settings, volume: next });
  };

  const currentSelection = () => {
    const match = window.location.pathname.match(/^\/c\/(\d+)\/?$/);
    const route = match ? Number(match[1]) : null;
    return route !== null && channelNumbers.includes(route) ? route : selectedNumberRef.current;
  };

  const rememberChannel = (number: number, current: number) => {
    writeLocal('lastChannel', number);
    const updated = recordTune(recentsRef.current, current, number);
    recentsRef.current = updated;
    selectedNumberRef.current = number;
    setRecents(updated);
    writeLocal('recents', updated);
  };

  const tune = (number: number) => {
    const nextChannel = lineup?.channels.find((item) => item.number === number);
    if (!nextChannel) return;
    const current = currentSelection();
    if (nextChannel.number === current) { setGuideOpen(false); return; }
    setStoredNumber(nextChannel.number);
    setFixtureStartOver(false);
    rememberChannel(nextChannel.number, current);
    setGuideOpen(false);
    navigate(`/c/${nextChannel.number}${location.search}`, { replace: true });
    setPlayerError(null);
  };

  const surprise = () => {
    const number = surpriseChannel(channelNumbers, currentSelection());
    if (number !== undefined) tune(number);
  };

  const chooseSleep = (minutes: SleepMinutes) => {
    setSleepChoice(minutes);
    const duration = minutes * 60_000;
    setSleepRemaining(duration);
    setSleepDeadline(minutes ? Date.now() + duration : null);
  };

  const rejoinLive = () => {
    sleepEndedRef.current = false;
    setSleepEnded(false);
    setFixtureStartOver(false);
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.getState().channelNumber === selectedNumber) engine.resume();
    else void engine.tune(selectedNumber).catch((reason: unknown) => {
      setPlayerError(reason instanceof Error ? reason.message : 'The channel could not be tuned.');
    });
  };

  const surf = (delta: number) => {
    if (!channelList.length) return;
    const current = channelList.findIndex((item) => item.number === selectedNumber);
    const index = Math.max(0, current);
    tune(channelList[(index + delta + channelList.length) % channelList.length]!.number);
  };

  const toggleFavorite = (number = channel?.number) => {
    if (number === undefined) return;
    const nextFavorites = favorites.includes(number)
      ? favorites.filter((favorite) => favorite !== number)
      : [...favorites, number];
    setFavorites(nextFavorites);
    writeLocal('favorites', nextFavorites);
  };

  const tuneFromGuide = (number: number) => {
    if (!channelNumbers.includes(number)) return;
    stageRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const current = currentSelection();
      if (number !== current) {
        setStoredNumber(number);
        setFixtureStartOver(false);
        rememberChannel(number, current);
        setPlayerError(null);
      } else if (onboarded && !sleepEndedRef.current) {
        setFixtureStartOver(false);
        engineRef.current?.goLive();
      }
      if (sleepEndedRef.current) {
        sleepEndedRef.current = false;
        setSleepEnded(false);
        if (number === current) engineRef.current?.resume();
      }
      if (!onboarded) {
        setOnboarded(true);
        writeLocal('onboarded', true);
      }
    }));
  };

  const wakeBar = () => {
    setBarVisible(true);
    if (idleTimer.current) window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => {
      if (barFocused.current) { wakeBar(); return; }
      setBarVisible(false);
    }, 4000);
  };

  const toggleGuide = () => {
    if (guideOpen) { setGuideOpen(false); return; }
    const wideLayout = window.innerWidth >= 1024;
    const phoneLayout = window.innerWidth <= 767;
    const availableWidth = window.innerWidth - (wideLayout ? 360 + 96 : 16);
    const availableHeight = wideLayout
      ? window.innerHeight - 204
      : window.innerHeight * 0.62 - (phoneLayout ? 224 : 204);
    if (availableWidth < 200 || availableHeight < 200) {
      navigate(`/guide${location.search}`);
      return;
    }
    setGuideOpen(true);
    wakeBar();
  };

  const toggleFullscreen = () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.requestFullscreen();
  };

  useEffect(() => {
    if (finderRequested || !lineup?.channels.length) return;
    if (lineup.channels.some((item) => item.number === requestedNumber)) return;
    const fallback = lineup.channels[0]!;
    if (params.number) navigate(`/c/${fallback.number}${location.search}`, { replace: true });
  }, [finderRequested, lineup, location.search, navigate, params.number, requestedNumber]);

  useEffect(() => { if (onboarded) writeLocal('onboarded', true); }, [onboarded]);

  useEffect(() => {
    if (!onboarded || !playerReady || fixtureMode || !playerRef.current) return;
    let active = true;
    const settings = readLocal('settings', { startMuted: false });
    const engine = createPlayerEngine({
      startMuted: settings.startMuted,
      clock: serverTime.clock,
      onToast: (message) => {
        setToast(message);
        window.setTimeout(() => setToast(null), 4000);
      },
    });
    engineRef.current = engine;
    const unsubscribe = engine.subscribe((state) => {
      if (sleepEndedRef.current && (state.status === 'playing' || state.status === 'loading')) {
        engine.pause();
        return;
      }
      setPlayback(state);
    });
    void engine.mount(playerRef.current).catch((reason: unknown) => {
      if (active) {
        setPlayerError(reason instanceof Error ? reason.message : 'The video player could not be initialized.');
      }
    });

    return () => {
      active = false;
      unsubscribe();
      engine.destroy();
      engineRef.current = null;
    };
  }, [fixtureMode, onboarded, playerReady, serverTime.clock]);

  useEffect(() => {
    if (!onboarded || fixtureMode || !channel || !engineRef.current || sleepEndedRef.current) return;
    let active = true;
    void engineRef.current.tune(channel.number).catch((reason: unknown) => {
      if (active) {
        setPlayerError(reason instanceof Error ? reason.message : 'The channel could not be tuned.');
      }
    });
    return () => { active = false; };
  }, [channel, fixtureMode, onboarded]);

  useEffect(() => {
    if (sleepDeadline === null) return;
    const update = () => setSleepRemaining(Math.max(0, sleepDeadline - Date.now()));
    const interval = window.setInterval(update, 1000);
    const cancel = scheduleSleepExpiry(sleepDeadline, () => {
      sleepEndedRef.current = true;
      engineRef.current?.pause();
      setSleepRemaining(0);
      setSleepDeadline(null);
      setSleepChoice(0);
      setSleepEnded(true);
      setBarVisible(true);
    });
    return () => { window.clearInterval(interval); cancel(); };
  }, [sleepDeadline]);

  useEffect(() => {
    selectedNumberRef.current = selectedNumber;
    wakeBar();
    return () => {
      if (idleTimer.current) window.clearTimeout(idleTimer.current);
    };
    // wakeBar intentionally resets only when channel selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNumber]);

  useEffect(() => () => {
    if (digitTimer.current) window.clearTimeout(digitTimer.current);
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const onChange = () => {
      const active = document.activeElement === document.body ? lastFocusedControl.current : document.activeElement;
      if (active instanceof HTMLElement) {
        const container = active.closest('.watch-controls');
        if (container && !active.getClientRects().length) {
          Array.from(container.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input[type="range"]:not(:disabled)'))
            .find((control) => control.getClientRects().length > 0)?.focus();
        }
      }
      if (!media.matches) setMoreOpen(false);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isFullGuide) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input, textarea'))) return;
      const moveControlFocus = (target: HTMLElement, key: string) => {
        const container = target.closest('.watch-controls');
        if (!container) return;
        const controls = Array.from(container.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input[type="range"]:not(:disabled)'))
          .filter((control) => control.getClientRects().length > 0);
        const index = controls.indexOf(target);
        const step = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
        if (index >= 0) { event.preventDefault(); controls[(index + step + controls.length) % controls.length]?.focus(); }
      };
      if (event.target instanceof HTMLSelectElement) {
        if (event.key.toLowerCase() === 'z') {
          event.preventDefault();
          chooseSleep(sleepMinutes[(sleepMinutes.indexOf(sleepChoice) + 1) % sleepMinutes.length]!);
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') moveControlFocus(event.target, event.key);
        return;
      }
      if (event.key === 'Escape' && helpOpen) { setHelpOpen(false); return; }
      if (event.key === 'Escape' && guideOpen) { setGuideOpen(false); return; }
      if (event.key === 'Escape' && finderOpen) { closeFinder(); return; }
      if (event.target instanceof HTMLElement && event.target.closest('.channel-finder')) return;
      if (event.key === '/') { event.preventDefault(); openFinder(); return; }
      if (event.key === '[' || event.key === ']') {
        event.preventDefault();
        changeVolume(currentVolume + (event.key === ']' ? 5 : -5));
        wakeBar();
        return;
      }
      wakeBar();
      if (event.target instanceof HTMLElement && event.target.closest('.watch-controls') && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        moveControlFocus(event.target, event.key);
        return;
      }
      if (/^[0-9]$/.test(event.key)) {
        const nextEntry = `${digitEntry}${event.key}`.slice(-4);
        setDigitEntry(nextEntry);
        if (digitTimer.current) window.clearTimeout(digitTimer.current);
        digitTimer.current = window.setTimeout(() => {
          const number = Number(nextEntry);
          if (lineup?.channels.some((item) => item.number === number)) tune(number);
          setDigitEntry('');
        }, 1500);
      }
      if (event.key === 'ArrowUp') { event.preventDefault(); surf(1); }
      if (event.key === 'ArrowDown') { event.preventDefault(); surf(-1); }
      if (event.key.toLowerCase() === 'g') toggleGuide();
      if (event.key.toLowerCase() === 'f') toggleFavorite();
      if (event.key.toLowerCase() === 's') surprise();
      if (event.key.toLowerCase() === 'b' || event.key === 'Backspace' || event.key === 'Last') {
        event.preventDefault();
        const previous = lastChannel(recentsRef.current, currentSelection(), channelNumbers);
        if (previous !== undefined) tune(previous);
      }
      if (event.key.toLowerCase() === 'z') chooseSleep(sleepMinutes[(sleepMinutes.indexOf(sleepChoice) + 1) % sleepMinutes.length]!);
      if (event.key === '?') setHelpOpen((open) => !open);
      if (event.key.toLowerCase() === 'l' && !sleepEnded) { setFixtureStartOver(false); engineRef.current?.goLive(); }
      if (event.key.toLowerCase() === 'r' && !sleepEnded) { setFixtureStartOver(true); engineRef.current?.startOver(); }
      if (event.key.toLowerCase() === 't') toggleFullscreen();
    };
    const onMouseMove = (event: MouseEvent) => {
      if (isFullGuide) return;
      if (event.movementX === 0 && event.movementY === 0) return;
      if (event.target instanceof Element && event.target.closest('.player-stage')) return;
      wakeBar();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousemove', onMouseMove);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousemove', onMouseMove);
    };
  });

  const enterWatch = () => {
    setOnboarded(true);
    wakeBar();
  };

  if (!onboarded && !isFullGuide) {
    return (
      <section className="tune-splash">
        <div className="tune-splash__glow" aria-hidden="true" />
        <div className="tune-splash__content">
          <span className="tune-splash__eyebrow">CouchWave</span>
          <h1>Tune In...{' '}<br />Sit Back</h1>
          {!fixtureMode && lineupResult.error && (
            <div className="route-error" role="alert">
              <p>{lineupResult.error.message}</p>
              <Button onClick={lineupResult.refresh}>Retry lineup</Button>
            </div>
          )}
          {!fixtureMode && lineupResult.loading && <p role="status">Loading channel lineup…</p>}
          {!fixtureMode && lineup && !lineup.channels.length && <p>Channels are still warming up — check back soon.</p>}
          <Button variant="primary" size="lg" onClick={enterWatch} disabled={!fixtureMode && !lineup?.channels.length}>
            Tune In
          </Button>
          {finderOpen && <div className="tune-splash__finder">
            <ChannelFinder channels={channelList} genres={lineup?.genres ?? []} nowPlaying={new Map()}
              onClose={closeFinder} onTune={(number) => { tune(number); closeFinder(); enterWatch(); }} />
          </div>}
        </div>
      </section>
    );
  }

  if (isFullGuide && !lineup?.channels.length) {
    return <Outlet context={{
      selection: guideSelection,
      select: (selection: GuideSelection) => setGuidePreview({ key: location.key, selection }),
      tune: tuneFromGuide,
      serverTime,
      lineupResult,
      favorites,
    }} />;
  }
  if (!fixtureMode && lineupResult.loading && !lineup) {
    return <div className="route-loading" role="status">Loading live channel lineup…</div>;
  }
  if (!fixtureMode && lineupResult.error && !lineup) {
    return <section className="route-error" role="alert"><p>{lineupResult.error.message}</p><Button onClick={lineupResult.refresh}>Retry</Button></section>;
  }
  if (!lineup?.channels.length) {
    return <section className="empty-state"><h1>No channels are live yet</h1><p>Check back after channels finish ingesting.</p></section>;
  }

  return (
    <section className={`watch-layout ${guideOpen && !isFullGuide ? 'has-guide' : ''} ${isFullGuide ? 'is-full-guide' : ''}`}>
      {!isFullGuide && <h1 className="sr-only">Now Watching: {activeChannel?.title}</h1>}
      <div className={`watch-stage ${barVisible || sleepEnded || helpOpen || moreOpen || finderOpen ? 'bar-visible' : ''}`} ref={stageRef} data-testid="watch-stage">
        <div className="watch-stage__player" data-testid="yt-player">
          <div
            className="player-stage"
            ref={playerRef}
            data-testid="player-stage"
            role="region"
            aria-label="Video player stage"
          >
            {fixtureMode && <div className="fixture-stage-label">Fixture preview · player playback disabled</div>}
          </div>
        </div>
        <div className="now-bar-slot">
          {isFullGuide ? (
            <div className="guide-player-info">
              {previewChannel && <p className="guide-player-info__channel">Channel {previewChannel.number} · {previewChannel.title}</p>}
              <h2>{previewSlot?.title ?? 'Ready to tune in'}</h2>
              {previewSlot?.creator && <p>From {previewSlot.creator.title}</p>}
              {previewSlot && <p>{new Date(previewSlot.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – {new Date(previewSlot.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {previewTime}</p>}
              {previewSlot && <ProgressBar value={previewProgress} label="Program progress" />}
              <div className="guide-player-info__actions">
                <Button variant="primary" disabled={!previewChannel || !channelNumbers.includes(previewChannel.number)} onClick={() => { if (previewChannel) tuneFromGuide(previewChannel.number); }}>Tune In</Button>
                {previewChannel && <IconButton label={favorites.includes(previewChannel.number) ? 'Remove favorite' : 'Add favorite'} pressed={favorites.includes(previewChannel.number)} onClick={() => toggleFavorite(previewChannel.number)}><WatchIcon name="star" filled={favorites.includes(previewChannel.number)} /></IconButton>}
              </div>
              {playback?.status === 'blocked-autoplay' && (
                playback.needsUserPlay
                  ? <Button variant="primary" onClick={() => engineRef.current?.resume()}>Tap to play</Button>
                  : <Button variant="secondary" onClick={() => engineRef.current?.setMuted(false)}>Tap for sound</Button>
              )}
              {playerError && <p className="inline-error" role="alert">{playerError}</p>}
            </div>
          ) : (
          <div
            className="now-bar"
            onFocus={() => { barFocused.current = true; wakeBar(); }}
            onBlur={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) barFocused.current = false;
            }}
            onPointerDown={(event) => { swipeStart.current = event.clientY; }}
            onPointerCancel={() => { swipeStart.current = null; }}
            onPointerUp={(event) => {
              if (swipeStart.current === null) return;
              const delta = event.clientY - swipeStart.current;
              if (Math.abs(delta) > 48) surf(delta < 0 ? 1 : -1);
              swipeStart.current = null;
            }}
          >
            {activeChannel && genre && (
              <ChannelBadge number={activeChannel.number} title={activeChannel.title} accent={genre.color} avatarUrl={activeChannel.avatarUrl} mix={activeChannel.kind === 'mix'} genreIcon={genre.icon} />
            )}
            <div className="now-bar__info">
              {digitEntry && <div className="channel-entry" role="status" aria-live="polite">{digitEntry.padEnd(3, '–')}</div>}
              <div className="now-bar__title">
                <strong>{activeChannel?.title}</strong>
                <span>{activeSlot?.title ?? (playback?.status === 'loading' ? 'Tuning in…' : 'Ready to tune')}</span>
                {activeSlot?.creator && <span>From {activeSlot.creator.title}</span>}
              </div>
              <ProgressBar value={progress} label="Program progress" />
                {sleepDeadline !== null && <span className="sleep-status">Sleep in {Math.ceil(sleepRemaining / 60_000)} min</span>}
                {sleepEnded && <div className="sleep-ended" role="status"><span>Sleep timer ended — press play to rejoin live</span><Button variant="primary" onClick={rejoinLive}>Play live</Button></div>}
              <div className="now-bar__next">
                <span>Up next</span><strong>{activeNext?.title ?? '—'}</strong>
                {activeChannel?.kind === 'mix' && activeNext?.creator && <small>From {activeNext.creator.title}</small>}
              </div>
              {playback?.status === 'blocked-autoplay' && (
                playback.needsUserPlay ? (
                  <Button variant="primary" onClick={() => engineRef.current?.resume()}>Tap to play</Button>
                ) : (
                  <Button className="tap-for-sound" variant="secondary" onClick={() => engineRef.current?.setMuted(false)}>Tap for sound</Button>
                )
              )}
              {playerError && <p className="inline-error" role="alert">{playerError}</p>}
              {playback?.status === 'error' && playback.errorMessage && <p className="inline-error" role="alert">{playback.errorMessage}</p>}
              {toast && <Toast message={toast} />}
            </div>
            <div className={`watch-controls ${moreOpen ? 'is-expanded' : ''}`} aria-label="Playback controls" onFocusCapture={(event) => {
              if (event.target instanceof HTMLElement) lastFocusedControl.current = event.target;
            }} onBlurCapture={(event) => {
              if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) lastFocusedControl.current = null;
            }}>
              <Button variant="ghost" size="sm" disabled={sleepEnded} onClick={() => { setFixtureStartOver(true); engineRef.current?.startOver(); }}>Start Over</Button>
              <Button variant={fixtureStartOver || playback?.mode === 'startover' ? 'secondary' : 'primary'} size="sm" disabled={sleepEnded} onClick={() => { setFixtureStartOver(false); engineRef.current?.goLive(); }}>
                {fixtureStartOver || playback?.mode === 'startover' ? 'Back to Live' : '● Live'}
              </Button>
              <IconButton label="Channel up" onClick={() => surf(1)}><WatchIcon name="up" /></IconButton>
              <IconButton label="Channel down" onClick={() => surf(-1)}><WatchIcon name="down" /></IconButton>
              <Button className="watch-controls__phone-surprise" onClick={surprise} disabled={channelList.length < 2}>Surprise me</Button>
              <Button className="watch-controls__more" aria-expanded={moreOpen} aria-controls="watch-secondary-actions watch-secondary-settings" onClick={() => setMoreOpen((open) => !open)}>More</Button>
              <div className="watch-controls__secondary" id="watch-secondary-actions">
              <IconButton label={activeChannel && favorites.includes(activeChannel.number) ? 'Remove favorite' : 'Add favorite'} pressed={Boolean(activeChannel && favorites.includes(activeChannel.number))} onClick={() => toggleFavorite()}><WatchIcon name="star" filled={Boolean(activeChannel && favorites.includes(activeChannel.number))} /></IconButton>
              <IconButton label="Open guide" onClick={toggleGuide}><WatchIcon name="guide" /></IconButton>
              <IconButton
                label={currentMuted ? 'Unmute' : 'Mute'}
                onClick={() => {
                  if (fixtureMode) {
                    const next = !currentMuted;
                    setFixtureMuted(next);
                    const settings = readLocal('settings', { startMuted: false });
                    const restoredVolume = !next && fixtureVolume === 0 ? fixtureLastVolume.current : fixtureVolume;
                    setFixtureVolume(restoredVolume);
                    writeLocal('settings', { ...settings, startMuted: next, volume: restoredVolume });
                    return;
                  }
                  engineRef.current?.setMuted(!currentMuted);
                }}
              >
                <WatchIcon name={currentMuted ? 'muted' : 'sound'} />
              </IconButton>
              <label className="volume-control">
                <span>Volume</span>
                <input type="range" min="0" max="100" step="5" value={currentVolume} aria-label="Volume"
                  aria-valuetext={`${currentVolume}%${currentMuted ? ', muted' : ''}`}
                  onChange={(event) => changeVolume(Number(event.target.value))} />
              </label>
              <IconButton label="Toggle fullscreen" onClick={toggleFullscreen}><WatchIcon name="fullscreen" /></IconButton>
              </div>
              <button className="cw-button cw-button--secondary cw-button--md" ref={finderButtonRef} aria-expanded={finderOpen} onClick={() => finderOpen ? closeFinder() : openFinder()}>Find</button>
              <Button className="watch-controls__desktop-surprise" onClick={surprise} disabled={channelList.length < 2}>Surprise me</Button>
              <div className="watch-controls__secondary" id="watch-secondary-settings">
              <Button onClick={() => { if (previousNumber !== undefined) tune(previousNumber); }} disabled={previousNumber === undefined}>Last channel</Button>
              <label className="sleep-control">Sleep
                <select aria-label="Sleep timer" value={sleepChoice} onChange={(event) => {
                  const choice = sleepMinutes.find((minutes) => minutes === Number(event.target.value));
                  if (choice !== undefined) chooseSleep(choice);
                }}>
                  {sleepMinutes.map((minutes) => <option key={minutes} value={minutes}>{minutes ? `${minutes} min` : 'Off'}</option>)}
                </select>
              </label>
              <Button onClick={() => setHelpOpen((open) => !open)} aria-expanded={helpOpen} aria-controls={helpOpen ? 'watch-shortcuts' : undefined}>Help</Button>
              </div>
            </div>
            {finderOpen && <ChannelFinder channels={channelList} genres={lineup.genres} nowPlaying={new Map(activeChannel && activeSlot && (fixtureMode || playback?.channelNumber === selectedNumber) ? [[activeChannel.number, activeSlot.title]] : [])} onClose={closeFinder} onTune={(number) => { tune(number); closeFinder(); }} />}
            {helpOpen && <div className="watch-help" id="watch-shortcuts" role="region" aria-label="Keyboard shortcuts">
              <strong>Keyboard shortcuts</strong>
              <p>↑/↓ Channel · [ / ] Volume · Digits Tune · / Find · G Guide · F Favorite · S Surprise me · B / Backspace Last channel · Z Sleep timer · L Live · R Start over · T Fullscreen · ? Help</p>
            </div>}
          </div>
          )}
        </div>
      </div>
      {!isFullGuide && !guideOpen && (
        <aside className="phone-channel-list" aria-label="Channels">
          <h2>Channels</h2>
          <div className="phone-channel-list__rows">
            {channelList.map((item) => (
              <button type="button" className="phone-channel-list__channel" key={item.id} aria-current={item.number === activeChannel?.number ? 'true' : undefined} onClick={() => tune(item.number)}>
                <span className="channel-number">{item.number}</span><span>{item.title}</span>
              </button>
            ))}
          </div>
        </aside>
      )}
      {!isFullGuide && guideOpen && (
        <aside className="mini-guide" aria-label="Guide">
          <div className="mini-guide__header">
            <h2>Guide</h2>
            {genre && <Chip accent={genre.color}>{genre.name}</Chip>}
            <Button variant="ghost" size="sm" onClick={() => navigate(`/guide${location.search}`)}>Full guide</Button>
            <IconButton label="Close guide" onClick={() => setGuideOpen(false)}>×</IconButton>
          </div>
          {channelList.map((item) => (
            <button className={`mini-guide__channel ${item.number === activeChannel?.number ? 'is-active' : ''}`} key={item.id} onClick={() => tune(item.number)}>
              <ChannelBadge number={item.number} title={item.title} accent={lineup.genres.find((itemGenre) => itemGenre.slug === item.primaryGenre)?.color ?? '#7c5cff'} avatarUrl={item.avatarUrl} mix={item.kind === 'mix'} genreIcon={lineup.genres.find((itemGenre) => itemGenre.slug === item.primaryGenre)?.icon} />
              <span><strong>{item.title}</strong><small>{item.primaryGenre}</small></span>
            </button>
          ))}
        </aside>
      )}
      {isFullGuide && <Outlet context={{
        selection: guideSelection,
        select: (selection: GuideSelection) => setGuidePreview({ key: location.key, selection }),
        tune: tuneFromGuide,
        serverTime,
        lineupResult,
        playingChannelNumber: onboarded ? (fixtureMode ? selectedNumber : playback?.channelNumber) : undefined,
        playingVideoId: onboarded ? (fixtureMode ? activeSlot?.videoId : playback?.videoId) : undefined,
        favorites,
      }} />}
    </section>
  );
}
