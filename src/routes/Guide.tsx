import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { Channel, GuideResponse, Lineup, Slot } from '../../shared/contract';
import { Button, ChannelBadge, Chip, Sheet } from '../components';
import { ChannelFinder } from '../components/ChannelFinder';
import { useServerNow } from '../hooks/useServerNow';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useApiResource } from '../lib/api';
import { fixtureGuideChannels, fixtureGuideRows, fixtureLineup, isFixtureMode } from '../lib/fixtures';
import { readLocal } from '../lib/storage';

const ROW_HEIGHT = 72;
const PHONE_ROW_HEIGHT = 124;
const TV_ROW_HEIGHT = 144;
const COLUMN_COUNT = 8; // Channel heading plus seven 30-minute periods.
const PERIOD_MS = 30 * 60 * 1000;
const WINDOW_START_MS = 30 * 60 * 1000;
const WINDOW_END_MS = 3 * 60 * 60 * 1000;
const PERIOD_WIDTH_DESKTOP = 220;
const PERIOD_WIDTH_MOBILE = 180;

export default function Guide() {
  useDocumentTitle('Guide');
  const navigate = useNavigate();
  const location = useLocation();
  const fixtureMode = isFixtureMode();
  const gridRef = useRef<HTMLDivElement>(null);
  const finderButtonRef = useRef<HTMLButtonElement>(null);
  const initializedGrid = useRef(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  const [periodWidth, setPeriodWidth] = useState(() => (
    window.matchMedia('(max-width: 767px)').matches ? PERIOD_WIDTH_MOBILE : PERIOD_WIDTH_DESKTOP
  ));
  const tvMode = new URLSearchParams(location.search).get('tv') === '1';
  const rowHeight = tvMode ? TV_ROW_HEIGHT : periodWidth === PERIOD_WIDTH_MOBILE ? PHONE_ROW_HEIGHT : ROW_HEIGHT;
  const [genre, setGenre] = useState('all');
  const [finderOpen, setFinderOpen] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<{ slot: Slot; channel: Channel } | null>(null);
  const [focusCell, setFocusCell] = useState({ row: 0, col: 0 });
  const pendingFocus = useRef(false);
  const [favorites] = useState<number[]>(() => readLocal('favorites', []));
  const serverTime = useServerNow(fixtureMode);
  const lineupResult = useApiResource<Lineup>('/api/lineup', !fixtureMode);
  const lineup = fixtureMode ? fixtureLineup : lineupResult.data;
  const windowStart = Math.floor(serverTime.now / (5 * 60 * 1000)) * (5 * 60 * 1000);
  const from = windowStart - WINDOW_START_MS;
  const to = windowStart + WINDOW_END_MS;
  const apiGenre = genre === 'all' || genre === 'favorites' ? '' : `&genre=${encodeURIComponent(genre)}`;
  const guidePath = `/api/guide?from=${Math.floor(from)}&to=${Math.floor(to)}${apiGenre}`;
  const hasLiveChannels = Boolean(lineup?.channels.length);
  const liveGenres = (lineup?.genres ?? []).filter((item) => lineup?.channels.some(
    (channel) => channel.primaryGenre === item.slug || channel.genres.includes(item.slug),
  ));
  const guideResult = useApiResource<GuideResponse>(guidePath, !fixtureMode && hasLiveChannels && serverTime.synced);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const updatePeriodWidth = () => setPeriodWidth(media.matches ? PERIOD_WIDTH_MOBILE : PERIOD_WIDTH_DESKTOP);
    const updateHeight = () => setViewportHeight(window.innerHeight);
    media.addEventListener('change', updatePeriodWidth);
    window.addEventListener('resize', updateHeight);
    return () => {
      media.removeEventListener('change', updatePeriodWidth);
      window.removeEventListener('resize', updateHeight);
    };
  }, []);

  const channels = useMemo(() => {
    const source = fixtureMode ? fixtureGuideChannels : [...(lineup?.channels ?? [])].sort((a, b) => a.number - b.number);
    if (genre === 'favorites') return source.filter((channel) => favorites.includes(channel.number));
    if (genre !== 'all') return source.filter((channel) => channel.primaryGenre === genre || channel.genres.includes(genre));
    return source;
  }, [favorites, fixtureMode, genre, lineup]);

  const rowByNumber = useMemo(() => {
    const rows = fixtureMode
      ? fixtureGuideRows(channels, from, to)
      : (guideResult.data?.rows ?? []);
    return new Map(rows.map((row) => [row.channelNumber, row.slots]));
  }, [channels, fixtureMode, from, guideResult.data, to]);
  const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - 4);
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + 8;
  const visibleChannels = channels.slice(startIndex, startIndex + visibleCount);
  const ticks = Array.from({ length: 7 }, (_, index) => index);
  const currentTime = serverTime.synced ? serverTime.now : 0;
  const nowOffset = currentTime ? WINDOW_START_MS + currentTime - windowStart : WINDOW_START_MS;

  const slotsFor = (channelNumber: number) => rowByNumber.get(channelNumber) ?? [];
  const slotForPeriod = (channelNumber: number, period: number): Slot | null => {
    const sampleAt = period === 1 ? serverTime.now : from + period * PERIOD_MS + PERIOD_MS / 2;
    return slotsFor(channelNumber).find((slot) => sampleAt >= slot.start && sampleAt < slot.end) ?? null;
  };

  const closeFinder = () => {
    setFinderOpen(false);
    requestAnimationFrame(() => finderButtonRef.current?.focus());
  };

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !(event.target instanceof HTMLElement)) return;
      if (event.target.isContentEditable || event.target.matches('input, textarea, select')) return;
      if (event.key === '/') { event.preventDefault(); setFinderOpen(true); }
      if (event.key === 'Escape' && finderOpen) closeFinder();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [finderOpen]);

  const moveFocus = (row: number, col: number) => {
    if (!channels.length) return;
    const nextRow = Math.min(Math.max(row, 0), channels.length - 1);
    const nextCol = Math.min(Math.max(col, 0), COLUMN_COUNT - 1);
    const view = gridRef.current;
    if (view) {
      if (nextRow * rowHeight < view.scrollTop) view.scrollTop = nextRow * rowHeight;
      else if ((nextRow + 1) * rowHeight + 48 > view.scrollTop + view.clientHeight) {
        view.scrollTop = (nextRow + 1) * rowHeight + 48 - view.clientHeight;
      }
      setScrollTop(view.scrollTop);
    }
    pendingFocus.current = true;
    setFocusCell({ row: nextRow, col: nextCol });
  };

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    const cell = gridRef.current?.querySelector<HTMLElement>(`[data-row="${focusCell.row}"][data-col="${focusCell.col}"]`);
    const grid = gridRef.current;
    if (!cell || !grid) return;
    cell.focus({ preventScroll: true });
    if (focusCell.col > 0) {
      const rect = cell.getBoundingClientRect();
      const gridRect = grid.getBoundingClientRect();
      const stickyWidth = grid.querySelector<HTMLElement>('.guide-channel-column')?.getBoundingClientRect().width ?? 0;
      const left = gridRect.left + stickyWidth;
      if (rect.width > gridRect.right - left || rect.left < left) grid.scrollLeft += rect.left - left;
      else if (rect.right > gridRect.right) grid.scrollLeft += rect.right - gridRect.right;
    }
  });

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element) || !event.target.closest('[data-row][data-col]')) return;
    const { row, col } = focusCell;
    const page = Math.max(1, Math.floor(((gridRef.current?.clientHeight ?? 560) - 48) / rowHeight) - 1);
    const moves: Record<string, [number, number]> = {
      ArrowUp: [row - 1, col],
      ArrowDown: [row + 1, col],
      ArrowLeft: [row, col - 1],
      ArrowRight: [row, col + 1],
      PageUp: [row - page, col],
      PageDown: [row + page, col],
      Home: [row, 0],
      End: [row, COLUMN_COUNT - 1],
    };
    const target = moves[event.key];
    if (!target) return;
    event.preventDefault();
    moveFocus(target[0], target[1]);
  };

  const isLoading = !fixtureMode && (
    lineupResult.loading ||
    (hasLiveChannels && (
      (serverTime.synced && guideResult.loading) ||
      (!serverTime.synced && !serverTime.error)
    ))
  );
  const error = !fixtureMode ? (lineupResult.error ?? (hasLiveChannels ? serverTime.error ?? guideResult.error : null)) : null;

  return (
    <section className="guide-page">
      <header className="guide-header">
        <div><span className="guide-header__kicker">EPG</span><h1>Guide</h1></div>
        <div className="guide-header__actions"><button className="cw-button cw-button--secondary cw-button--md" ref={finderButtonRef} aria-expanded={finderOpen} onClick={() => finderOpen ? closeFinder() : setFinderOpen(true)}>Find</button>
        <button className="guide-now" onClick={() => {
          gridRef.current?.scrollTo({ top: 0, left: periodWidth });
        }}>Now</button></div>
      </header>
      {finderOpen && lineup && <ChannelFinder channels={lineup.channels} genres={lineup.genres} nowPlaying={new Map(lineup.channels.flatMap((channel) => {
        const slot = slotsFor(channel.number).find((item) => serverTime.now >= item.start && serverTime.now < item.end);
        return slot ? [[channel.number, slot.title] as const] : [];
      }))} onClose={closeFinder} onTune={(number) => navigate(`/c/${number}${location.search}`)} />}
      <div className="guide-chips" aria-label="Genre filters">
        <Chip active={genre === 'all'} onClick={() => setGenre('all')}>All</Chip>
        <Chip active={genre === 'favorites'} onClick={() => setGenre('favorites')}>★ Favorites</Chip>
        {liveGenres.map((item) => (
          <Chip key={item.slug} active={genre === item.slug} accent={item.color} onClick={() => setGenre(item.slug)}>{item.name}</Chip>
        ))}
      </div>
      {error && (
        <div className="route-error" role="alert">
          <p>{error.message}</p>
          {serverTime.error && <Button onClick={serverTime.retry}>Retry time sync</Button>}
          {lineupResult.error && <Button onClick={lineupResult.refresh}>Retry lineup</Button>}
          {guideResult.error && <Button onClick={guideResult.refresh}>Retry guide</Button>}
        </div>
      )}
      {isLoading && <p className="loading-inline" role="status">Loading program guide…</p>}
      {!isLoading && !error && !channels.length && (
        <div className="empty-state">
          {hasLiveChannels
            ? <p>No channels match this filter yet.</p>
            : <><p>Channels are still warming up — check back soon.</p><Link className="cw-button cw-button--secondary cw-button--md" to={{ pathname: '/browse', search: location.search }}>Browse channels</Link></>}
        </div>
      )}
      {channels.length > 0 && <div className="guide-grid-shell">
        <div ref={(element) => {
          gridRef.current = element;
          if (element && !initializedGrid.current && window.matchMedia('(max-width: 767px)').matches) {
            element.scrollLeft = PERIOD_WIDTH_MOBILE;
            initializedGrid.current = true;
          }
        }} className="guide-grid" role="grid" aria-label="Channel guide" tabIndex={0} aria-rowcount={channels.length + 1} aria-colcount={COLUMN_COUNT} onKeyDown={onGridKeyDown} onScroll={(event) => {
          event.currentTarget.style.setProperty('--guide-scroll-left', `${event.currentTarget.scrollLeft}px`);
          setScrollTop(event.currentTarget.scrollTop);
        }}>
          <div className="guide-time-header" role="row" aria-rowindex={1}>
            <div className="guide-channel-column" role="columnheader">Channel</div>
            {ticks.map((tick) => (
              <div className="guide-time-cell" role="columnheader" key={tick}>
                {tick === 0 ? '−30m' : tick === 1 ? 'Now' : `+${(tick - 1) * 30}m`}
              </div>
            ))}
          </div>
          <div className="guide-viewport" role="rowgroup" aria-label="Channel guide rows">
            <div role="presentation" style={{ height: channels.length * rowHeight, position: 'relative' }}>
              {currentTime > 0 && (
                <span
                  className="guide-now-line"
                  aria-hidden="true"
                  style={{
                    left: `calc(var(--guide-channel-width) + ${(nowOffset / PERIOD_MS) * periodWidth}px)`,
                    clipPath: `inset(0 0 0 clamp(0px, calc(var(--guide-scroll-left, 0px) - ${(nowOffset / PERIOD_MS) * periodWidth}px), 2px))`,
                  }}
                />
              )}
              {visibleChannels.map((channel, visibleIndex) => {
                const rowIndex = startIndex + visibleIndex;
                const channelGenre = lineup?.genres.find((item) => item.slug === channel.primaryGenre) ?? fixtureLineup.genres[0]!;
                return (
                  <div className="guide-row" role="row" aria-rowindex={rowIndex + 2} key={channel.id} style={{ transform: `translateY(${rowIndex * rowHeight}px)` }}>
                    <div className="guide-channel-cell" style={channel.kind === 'mix' ? { boxShadow: `inset 3px 0 ${channelGenre.color}` } : undefined} role="rowheader" aria-label={`${channel.title}, channel ${channel.number}`} aria-colindex={1}>
                      <div className="guide-channel-content" aria-hidden="true">
                        <ChannelBadge number={channel.number} title={channel.title} accent={channelGenre.color} avatarUrl={channel.avatarUrl} mix={channel.kind === 'mix'} genreIcon={channelGenre.icon} />
                        <span className="guide-channel-name"><strong>{channel.title}</strong><small>{channel.kind === 'mix' && <b className="mix-pill">MIX</b>} {channelGenre.name}</small></span>
                      </div>
                      <button className="guide-channel-button" aria-label={`${channel.title}, channel ${channel.number}`} data-row={rowIndex} data-col={0} tabIndex={focusCell.row === rowIndex && focusCell.col === 0 ? 0 : -1} onFocus={() => setFocusCell({ row: rowIndex, col: 0 })} onClick={() => navigate(`/c/${channel.number}${location.search}`)} />
                    </div>
                    {ticks.map((tick) => {
                      const col = tick + 1;
                      const slot = slotForPeriod(channel.number, tick);
                      const isNow = tick === 1;
                      return (
                        <button
                          className={`guide-slot ${isNow ? 'is-now' : ''}`}
                          role="gridcell"
                          aria-colindex={col + 1}
                          data-row={rowIndex}
                          data-col={col}
                          tabIndex={focusCell.row === rowIndex && focusCell.col === col ? 0 : -1}
                          onFocus={() => setFocusCell({ row: rowIndex, col })}
                          key={tick}
                          disabled={!slot}
                          onClick={() => {
                            if (!slot) return;
                            if (isNow) navigate(`/c/${channel.number}${location.search}`);
                            else setSelectedSlot({ slot, channel });
                          }}
                        >
                          <span className="guide-slot__channel">{channel.title}{channel.kind === 'mix' && ' · MIX'}</span>
                          <strong>{slot?.title ?? 'No program'}</strong>
                          {channel.kind === 'mix' && slot?.creator && <small>From {slot.creator.title}</small>}
                          <small>{isNow ? 'Live' : slot ? new Date(slot.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—'}</small>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>}
      <Sheet open={Boolean(selectedSlot)} title="Program details" onClose={() => setSelectedSlot(null)}>
        {selectedSlot && (
          <div className="slot-details">
            {selectedSlot.slot.thumbnailUrl && <img src={selectedSlot.slot.thumbnailUrl} alt="" width="480" height="270" />}
            <h3>{selectedSlot.slot.title}</h3>
            <p>{selectedSlot.channel.title} · {new Date(selectedSlot.slot.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
            {!fixtureMode && (
              <a className="cw-button cw-button--secondary cw-button--md" href={`https://www.youtube.com/watch?v=${selectedSlot.slot.videoId}`} target="_blank" rel="noopener noreferrer">
                <img className="youtube-icon" src="/youtube-icon-16-white.svg" alt="" aria-hidden="true" />
                Watch on YouTube
              </a>
            )}
          </div>
        )}
      </Sheet>
    </section>
  );
}
