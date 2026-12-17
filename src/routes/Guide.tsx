import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChannelBadge, Chip, Sheet } from '../components';
import { fixtureChannels, fixtureGenres, fixtureSlot } from '../lib/fixtures';
import { readLocal } from '../lib/storage';

const ROW_HEIGHT = 72;
const COLS = 9; // 1 row header + 8 time slots

export default function Guide() {
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [genre, setGenre] = useState('all');
  const [selectedSlot, setSelectedSlot] = useState<{ title: string; start: number; videoId: string } | null>(null);
  const [focusCell, setFocusCell] = useState({ row: 0, col: 0 });
  const pendingFocus = useRef(false);
  const favorites = readLocal<number[]>('favorites', []);

  const channels = useMemo(() => {
    const base = Array.from({ length: 250 }, (_, index) => {
      const source = fixtureChannels[index % fixtureChannels.length];
      return index < fixtureChannels.length
        ? source
        : { ...source, id: `${source.id}-${index}`, number: source.number + ((index - fixtureChannels.length + 1) * 10) };
    });
    if (genre === 'favorites') return base.filter((channel) => favorites.includes(channel.number));
    if (genre !== 'all') return base.filter((channel) => channel.primaryGenre === genre);
    return base;
  }, [genre, favorites]);

  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 4);
  const visibleCount = Math.ceil(560 / ROW_HEIGHT) + 8;
  const visibleChannels = channels.slice(startIndex, startIndex + visibleCount);
  const moveFocus = (row: number, col: number) => {
    const r = Math.min(Math.max(row, 0), channels.length - 1);
    const c = Math.min(Math.max(col, 0), COLS - 1);
    const view = scrollRef.current;
    if (view) {
      if (r * ROW_HEIGHT < view.scrollTop) view.scrollTop = r * ROW_HEIGHT;
      else if ((r + 1) * ROW_HEIGHT > view.scrollTop + view.clientHeight) view.scrollTop = (r + 1) * ROW_HEIGHT - view.clientHeight;
      setScrollTop(view.scrollTop);
    }
    pendingFocus.current = true;
    setFocusCell({ row: r, col: c });
  };

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-row="${focusCell.row}"][data-col="${focusCell.col}"]`)
      ?.focus({ preventScroll: true });
  });

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const { row, col } = focusCell;
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 560) / ROW_HEIGHT) - 1);
    const moves: Record<string, [number, number]> = {
      ArrowUp: [row - 1, col], ArrowDown: [row + 1, col], ArrowLeft: [row, col - 1], ArrowRight: [row, col + 1],
      PageUp: [row - page, col], PageDown: [row + page, col],
      Home: [row, 0], End: [row, COLS - 1],
    };
    const target = moves[event.key];
    if (!target) return;
    event.preventDefault();
    moveFocus(target[0], target[1]);
  };

  const ticks = Array.from({ length: 8 }, (_, index) => index);

  return (
    <section className="guide-page">
      <header className="guide-header">
        <div><span className="guide-header__kicker">EPG</span><h1>Guide</h1></div>
        <button className="guide-now" onClick={() => scrollRef.current?.scrollTo({ top: 0 })}>Now</button>
      </header>
      <div className="guide-chips" aria-label="Genre filters">
        <Chip active={genre === 'all'} onClick={() => setGenre('all')}>All</Chip>
        <Chip active={genre === 'favorites'} onClick={() => setGenre('favorites')}>★ Favorites</Chip>
        {fixtureGenres.map((item) => (
          <Chip key={item.slug} active={genre === item.slug} accent={item.color} onClick={() => setGenre(item.slug)}>{item.name}</Chip>
        ))}
      </div>
      <div className="guide-grid-shell">
        <div className="guide-grid" role="grid" aria-label="Channel guide" aria-rowcount={channels.length + 1} aria-colcount={COLS} onKeyDown={onGridKeyDown}>
          <div className="guide-time-header" role="row" aria-rowindex={1}>
            <div className="guide-channel-column" role="columnheader">Channel</div>
            {ticks.map((tick) => (
              <div className="guide-time-cell" role="columnheader" key={tick}>{tick === 0 ? 'Now' : `+${tick * 30}m`}</div>
            ))}
          </div>
          <div
            className="guide-viewport"
            ref={scrollRef}
            role="rowgroup"
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          >
            <div role="presentation" style={{ height: channels.length * ROW_HEIGHT, position: 'relative' }}>
              {visibleChannels.map((channel, visibleIndex) => {
                const rowIndex = startIndex + visibleIndex;
                const genre = fixtureGenres.find((item) => item.slug === channel.primaryGenre) ?? fixtureGenres[0];
                const slot = fixtureSlot(channel);
                return (
                  <div className="guide-row" role="row" aria-rowindex={rowIndex + 2} key={channel.id} style={{ transform: `translateY(${rowIndex * ROW_HEIGHT}px)` }}>
                    <button className="guide-channel-cell" role="rowheader" aria-colindex={1} data-row={rowIndex} data-col={0} tabIndex={focusCell.row === rowIndex && focusCell.col === 0 ? 0 : -1} onFocus={() => setFocusCell({ row: rowIndex, col: 0 })} onClick={() => navigate(`/c/${channel.number}`)}>
                      <ChannelBadge number={channel.number} title={channel.title} accent={genre.color} avatarUrl={channel.avatarUrl} />
                      <span><strong>{channel.title}</strong><small>{genre.name}</small></span>
                    </button>
                    {ticks.map((tick) => {
                      const col = tick + 1;
                      const cellProps = {
                        className: `guide-slot ${tick === 0 ? 'is-now' : ''}`,
                        role: 'gridcell',
                        'aria-colindex': col + 1,
                        'data-row': rowIndex,
                        'data-col': col,
                        tabIndex: focusCell.row === rowIndex && focusCell.col === col ? 0 : -1,
                        onFocus: () => setFocusCell({ row: rowIndex, col }),
                      };
                      return (
                        <button
                          {...cellProps}
                          key={tick}
                          onClick={() => tick === 0 ? navigate(`/c/${channel.number}`) : setSelectedSlot({ title: `${slot.title} · ${tick * 30}m`, start: slot.start + tick * 30 * 60 * 1000, videoId: slot.videoId })}
                        >
                          <strong>{slot.title}</strong>
                          <small>{tick === 0 ? 'Live' : `In ${tick * 30} min`}</small>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <Sheet open={Boolean(selectedSlot)} title="Program details" onClose={() => setSelectedSlot(null)}>
        {selectedSlot && (
          <div className="slot-details">
            <h3>{selectedSlot.title}</h3>
            <p>{new Date(selectedSlot.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
            <a className="cw-button cw-button--secondary cw-button--md" href={`https://www.youtube.com/watch?v=${selectedSlot.videoId}`} target="_blank" rel="noopener noreferrer">Watch on YouTube</a>
          </div>
        )}
      </Sheet>
    </section>
  );
}
