import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { Channel, Genre } from '../../shared/contract';
import { Button } from './Button';

interface ChannelFinderProps {
  channels: readonly Channel[];
  genres: readonly Genre[];
  nowPlaying: ReadonlyMap<number, string>;
  onTune: (number: number) => void;
  onClose: () => void;
}

export function ChannelFinder({ channels, genres, nowPlaying, onTune, onClose }: ChannelFinderProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const term = query.trim().toLocaleLowerCase();
  const matches = channels.filter((channel) => {
    const channelGenres = genres.filter((genre) => channel.primaryGenre === genre.slug || channel.genres.includes(genre.slug));
    return [channel.title, String(channel.number), ...channelGenres.map((genre) => genre.name)]
      .some((value) => value.toLocaleLowerCase().includes(term));
  });
  const selected = Math.min(active, Math.max(0, matches.length - 1));

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    document.getElementById(`${listId}-${selected}`)?.scrollIntoView({ block: 'nearest' });
  }, [listId, selected]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (matches.length) setActive((selected + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
    }
    if (event.key === 'Enter' && matches[selected]) {
      event.preventDefault();
      onTune(matches[selected].number);
    }
  };

  return (
    <section className="channel-finder" aria-label="Find a channel">
      <div className="channel-finder__header">
        <label htmlFor={`${listId}-input`}>Find a channel</label>
        <Button size="sm" onClick={onClose}>Close</Button>
      </div>
      <input
        ref={inputRef}
        id={`${listId}-input`}
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={matches[selected] ? `${listId}-${selected}` : undefined}
        value={query}
        onChange={(event) => { setQuery(event.target.value); setActive(0); }}
        onKeyDown={onKeyDown}
        placeholder="Channel, number, or genre"
      />
      <p className="channel-finder__count" role="status" aria-live="polite">
        {matches.length} {matches.length === 1 ? 'channel' : 'channels'} found
      </p>
      <div className="channel-finder__results" id={listId} role="listbox" aria-label="Matching channels">
        {matches.map((channel, index) => (
          <button
            type="button"
            role="option"
            aria-selected={index === selected}
            id={`${listId}-${index}`}
            tabIndex={-1}
            key={channel.id}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onTune(channel.number)}
          >
            <span className="channel-number">{channel.number}</span>
            <span><strong>{channel.title}</strong>{nowPlaying.get(channel.number) && <small>Now: {nowPlaying.get(channel.number)}</small>}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
