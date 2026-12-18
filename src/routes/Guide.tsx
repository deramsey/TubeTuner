import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import type { GuideResponse, Lineup } from '../../shared/contract';
import { Button, ChannelBadge, Chip } from '../components';
import { ChannelFinder } from '../components/ChannelFinder';
import { useServerNow } from '../hooks/useServerNow';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useApiResource } from '../lib/api';
import { fixtureGuideChannels, fixtureGuideRows, fixtureLineup, isFixtureMode } from '../lib/fixtures';
import { readLocal } from '../lib/storage';
import type { GuideContext } from './guideContext';

const ROW_HEIGHT = 72;
const PHONE_ROW_HEIGHT = 124;
const TV_ROW_HEIGHT = 144;
const PERIOD_COUNT = 7;
const PERIOD_MS = 30 * 60 * 1000;
const WINDOW_START_MS = 30 * 60 * 1000;
const WINDOW_END_MS = 3 * 60 * 60 * 1000;
const PERIOD_WIDTH_DESKTOP = 300;
const PERIOD_WIDTH_MOBILE = 220;

export default function Guide() {
  useDocumentTitle('Guide');
  const navigate = useNavigate();
  const location = useLocation();
  const guideContext = useOutletContext<GuideContext | null>();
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
  const [phoneGrid, setPhoneGrid] = useState(false);
  const [focusCell, setFocusCell] = useState({ row: 0, col: 0 });
  const pendingFocus = useRef(false);
  const focusTime = useRef<number | null>(null);
  const preserveFocusTime = useRef(false);
  const [localFavorites] = useState<number[]>(() => readLocal('favorites', []));
  const favorites = guideContext?.favorites ?? localFavorites;
  const localServerTime = useServerNow(fixtureMode, !guideContext);
  const serverTime = guideContext?.serverTime ?? localServerTime;
  const localLineupResult = useApiResource<Lineup>('/api/lineup', !fixtureMode && !guideContext);
  const lineupResult = guideContext?.lineupResult ?? localLineupResult;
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
    return new Map(rows.map((row) => [row.channelNumber, row.slots
      .filter((slot) => slot.end > from && slot.start < to && slot.end > slot.start)
      .slice().sort((a, b) => a.start - b.start)]));
  }, [channels, fixtureMode, from, guideResult.data, to]);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const observer = new ResizeObserver(() => {
      grid.style.setProperty('--guide-viewport-width', `${grid.clientWidth}px`);
    });
    observer.observe(grid);
    return () => observer.disconnect();
  }, [channels.length]);
  const startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - 4);
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + 8;
  const visibleChannels = channels.slice(startIndex, startIndex + visibleCount);
  const ticks = Array.from({ length: PERIOD_COUNT }, (_, index) => index);
  const currentTime = serverTime.synced ? serverTime.now : 0;
  const nowOffset = currentTime ? WINDOW_START_MS + currentTime - windowStart : WINDOW_START_MS;

  const slotsFor = (channelNumber: number) => rowByNumber.get(channelNumber) ?? [];
  const columnCount = Math.max(PERIOD_COUNT + 1, ...channels.map((channel) => slotsFor(channel.number).length + 1));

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

  const moveFocus = (row: number, col: number, keepTime = false) => {
    if (!channels.length) return;
    const nextRow = Math.min(Math.max(row, 0), channels.length - 1);
    const nextSlots = slotsFor(channels[nextRow]!.number);
    const nextCol = Math.min(Math.max(col, 0), nextSlots.length);
    const view = gridRef.current;
    if (view) {
      if (nextRow * rowHeight < view.scrollTop) view.scrollTop = nextRow * rowHeight;
      else if ((nextRow + 1) * rowHeight + 48 > view.scrollTop + view.clientHeight) {
        view.scrollTop = (nextRow + 1) * rowHeight + 48 - view.clientHeight;
      }
      setScrollTop(view.scrollTop);
    }
    pendingFocus.current = true;
    preserveFocusTime.current = keepTime;
    setFocusCell({ row: nextRow, col: nextCol });
  };

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    const cell = gridRef.current?.querySelector<HTMLElement>(`[data-row="${focusCell.row}"][data-col="${focusCell.col}"]`);
    const grid = gridRef.current;
    if (!cell || !grid) return;
    cell.focus({ preventScroll: true });
    preserveFocusTime.current = false;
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
    const vertical: Record<string, number> = {
      ArrowUp: -1, ArrowDown: 1, PageUp: -page, PageDown: page,
    };
    const delta = vertical[event.key];
    if (delta !== undefined) {
      const targetRow = Math.min(Math.max(row + delta, 0), channels.length - 1);
      const targetSlots = slotsFor(channels[targetRow]!.number);
      let targetCol = 0;
      if (col > 0 && targetSlots.length && focusTime.current !== null) {
        const time = focusTime.current;
        const overlapping = targetSlots.findIndex((slot) => slot.start <= time && time < slot.end);
        const nearest = targetSlots.reduce((best, slot, index) => {
          const distance = Math.max(slot.start - time, time - slot.end, 0);
          const previous = targetSlots[best]!;
          return distance < Math.max(previous.start - time, time - previous.end, 0) ? index : best;
        }, 0);
        targetCol = (overlapping >= 0 ? overlapping : nearest) + 1;
      }
      event.preventDefault();
      moveFocus(targetRow, targetCol, col > 0);
      return;
    }
    const currentSlots = slotsFor(channels[row]?.number ?? -1);
    const target = event.key === 'ArrowLeft' ? col - 1
      : event.key === 'ArrowRight' ? col + 1
        : event.key === 'Home' ? 0
          : event.key === 'End' ? currentSlots.length : null;
    if (target === null) return;
    event.preventDefault();
    moveFocus(row, target);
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
        <button className="cw-button cw-button--secondary cw-button--md guide-view-toggle" aria-pressed={phoneGrid} onClick={() => setPhoneGrid((show) => !show)}>{phoneGrid ? 'Now / Next' : 'Grid'}</button>
        <button className="guide-now" onClick={() => {
          setPhoneGrid(true);
          requestAnimationFrame(() => gridRef.current?.scrollTo({ top: 0, left: periodWidth }));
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
      {channels.length > 0 && <div className={`guide-cards ${phoneGrid ? 'guide-cards--hidden' : ''}`} aria-label="Now and next">
        {channels.map((channel) => {
          const slots = slotsFor(channel.number);
          const current = slots.find((slot) => slot.start <= currentTime && currentTime < slot.end) ?? null;
          const next = slots.find((slot) => slot.start >= (current?.end ?? currentTime)) ?? null;
          const channelGenre = lineup?.genres.find((item) => item.slug === channel.primaryGenre) ?? fixtureLineup.genres[0]!;
          const selected = guideContext?.selection?.channel.number === channel.number;
          const playing = guideContext?.playingChannelNumber === channel.number;
          return (
            <button className={`guide-card ${playing ? 'is-playing' : ''}`} key={channel.id} aria-pressed={selected}
              onFocus={() => guideContext?.select({ channel, slot: current })}
              onClick={() => guideContext?.select({ channel, slot: current })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') { event.preventDefault(); guideContext?.tune(channel.number); }
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                const buttons = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.guide-card') ?? []);
                const index = buttons.indexOf(event.currentTarget);
                buttons[Math.min(Math.max(index + (event.key === 'ArrowDown' ? 1 : -1), 0), buttons.length - 1)]?.focus();
              }}>
              <ChannelBadge number={channel.number} title={channel.title} accent={channel.color ?? channelGenre.color} avatarUrl={channel.avatarUrl} mix={channel.kind === 'mix' || channel.kind === 'picks'} genreIcon={channel.icon ?? channelGenre.icon} />
              <span className="guide-card__content">
                <strong>{channel.title}</strong>{' '}
                <span>Now: {current?.title ?? 'No program'}</span>{' '}
                <span>Next: {next?.title ?? 'No program'}</span>
              </span>
              {playing && <span className="guide-card__playing">Playing</span>}
            </button>
          );
        })}
      </div>}
      {channels.length > 0 && <div className={`guide-grid-shell ${phoneGrid ? '' : 'guide-grid-shell--phone-hidden'}`}>
        <div ref={(element) => {
          gridRef.current = element;
          if (element && phoneGrid && !initializedGrid.current && window.matchMedia('(max-width: 767px)').matches) {
            element.scrollLeft = PERIOD_WIDTH_MOBILE;
            initializedGrid.current = true;
          }
        }} className="guide-grid" role="grid" aria-label="Channel guide" tabIndex={0} aria-rowcount={channels.length + 1} aria-colcount={columnCount} onKeyDown={onGridKeyDown} onScroll={(event) => {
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
                const rowSelected = guideContext?.selection?.channel.number === channel.number;
                const rowSlots = slotsFor(channel.number);
                const nextStart = rowSlots.find((candidate) => candidate.start >= currentTime)?.start;
                return (
                  <div className={`guide-row ${rowSelected ? 'is-selected' : ''}`} role="row" aria-rowindex={rowIndex + 2} key={channel.id} style={{ transform: `translateY(${rowIndex * rowHeight}px)` }}>
                    <div className="guide-channel-cell" style={channel.kind === 'mix' ? { boxShadow: `inset 3px 0 ${channelGenre.color}` } : undefined} role="rowheader" aria-label={`${channel.title}, channel ${channel.number}`} aria-colindex={1}>
                      <div className="guide-channel-content" aria-hidden="true">
                        <ChannelBadge number={channel.number} title={channel.title} accent={channel.color ?? channelGenre.color} avatarUrl={channel.avatarUrl} mix={channel.kind === 'mix' || channel.kind === 'picks'} genreIcon={channel.icon ?? channelGenre.icon} />
                        <span className="guide-channel-name"><strong>{channel.title}</strong><small>{channel.kind === 'mix' && <b className="mix-pill">MIX</b>} {channel.kind === 'picks' ? 'Picks' : channelGenre.name}</small></span>
                      </div>
                      <button className="guide-channel-button" aria-label={`${channel.title}, channel ${channel.number}`} data-row={rowIndex} data-col={0} tabIndex={focusCell.row === rowIndex && focusCell.col === 0 ? 0 : -1} onFocus={() => {
                        setFocusCell({ row: rowIndex, col: 0 });
                        guideContext?.select({ channel, slot: slotsFor(channel.number).find((slot) => slot.start <= currentTime && currentTime < slot.end) ?? null });
                      }} onClick={() => guideContext?.select({ channel, slot: slotsFor(channel.number).find((slot) => slot.start <= currentTime && currentTime < slot.end) ?? null })}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); guideContext?.tune(channel.number); } }} />
                    </div>
                    <div className="guide-programs" role="presentation">
                    {rowSlots.map((slot, index) => {
                      const col = index + 1;
                      const clippedStart = Math.max(slot.start, from);
                      const clippedEnd = Math.min(slot.end, to);
                      const left = (clippedStart - from) / PERIOD_MS * periodWidth;
                      const width = (clippedEnd - clippedStart) / PERIOD_MS * periodWidth;
                      const isNow = currentTime >= slot.start && currentTime < slot.end;
                      const startTime = new Date(slot.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                      const credit = slot.creator ? `From ${slot.creator.title}` : '';
                      const label = [`${channel.title}${channel.kind === 'mix' ? ' · MIX' : ''}`, slot.title, credit, `${isNow ? 'Live · ' : ''}${startTime}`].filter(Boolean).join(' ');
                      const selected = rowSelected && guideContext?.selection?.slot?.videoId === slot.videoId && guideContext.selection.slot.start === slot.start;
                      const playing = guideContext?.playingChannelNumber === channel.number && guideContext.playingVideoId === slot.videoId && isNow;
                      const style: CSSProperties & { '--slot-start': string; '--slot-end': string } = {
                        left, width, '--slot-start': `${left}px`, '--slot-end': `${left + width}px`,
                      };
                      return (
                        <button
                          className={`guide-slot ${isNow ? 'is-now' : ''} ${slot.start === nextStart ? 'is-next' : ''} ${selected ? 'is-selected' : ''} ${playing ? 'is-playing' : ''} ${slot.end <= currentTime ? 'is-past' : ''} ${width < 64 ? 'guide-slot--sliver' : width <= 120 ? 'guide-slot--compact' : ''}`}
                          style={style}
                          role="gridcell"
                          aria-colindex={col + 1}
                          aria-selected={Boolean(selected)}
                          aria-label={label}
                          title={width < 64 ? label : undefined}
                          data-tooltip={width < 64 ? label : undefined}
                          data-row={rowIndex}
                          data-col={col}
                          tabIndex={focusCell.row === rowIndex && focusCell.col === col ? 0 : -1}
                          onFocus={() => {
                            if (!preserveFocusTime.current) focusTime.current = (clippedStart + clippedEnd) / 2;
                            preserveFocusTime.current = false;
                            setFocusCell({ row: rowIndex, col });
                            guideContext?.select({ channel, slot });
                          }}
                          key={`${slot.videoId}-${slot.start}`}
                          onClick={() => guideContext?.select({ channel, slot })}
                          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); guideContext?.tune(channel.number); } }}
                        >
                          <span className="guide-slot__content">
                            <span className="guide-slot__channel">{channel.title}{channel.kind === 'mix' && ' · MIX'}</span>{' '}
                            <strong>{slot.title}</strong>{' '}
                            {credit && <><small>{credit}</small>{' '}</>}
                            <small>{isNow ? `Live · ${startTime}` : startTime}</small>
                          </span>
                        </button>
                      );
                    })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>}
    </section>
  );
}
