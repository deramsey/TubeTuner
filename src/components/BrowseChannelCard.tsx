import { Link } from 'react-router-dom';
import type { Channel, Genre, NowNext } from '../../shared/contract';
import { Card } from './Card';
import { ChannelBadge } from './ChannelBadge';
import { IconButton } from './IconButton';
import { ProgressBar } from './ProgressBar';
import { WatchIcon } from './WatchIcon';

interface BrowseChannelCardProps {
  channel: Channel;
  genre?: Genre;
  nowNext?: NowNext;
  nowMs: number;
  loading: boolean;
  search: string;
  onRemoveFavorite?: () => void;
}

function progress(airing: NowNext, nowMs: number) {
  const duration = airing.now.end - airing.now.start;
  return duration > 0 ? Math.min(100, Math.max(0, ((nowMs - airing.now.start) / duration) * 100)) : 0;
}

export function BrowseChannelCard({ channel, genre, nowNext, nowMs, loading, search, onRemoveFavorite }: BrowseChannelCardProps) {
  const customChannel = channel.kind === 'mix' || channel.kind === 'picks';
  const showThumbnail = !onRemoveFavorite && !customChannel && nowNext?.now.thumbnailUrl;

  return (
    <Card className="browse-card">
      <Link className="browse-card__tune" to={{ pathname: `/c/${channel.number}`, search }}
        state={onRemoveFavorite ? { tune: true } : undefined}>
        <div className="browse-card__image">
          {showThumbnail
            ? <img src={showThumbnail} alt="" width="480" height="270" loading="lazy" />
            : <div aria-hidden="true"><ChannelBadge number={channel.number} title={channel.title}
              accent={channel.color ?? genre?.color ?? '#7c5cff'} avatarUrl={channel.avatarUrl} mix={customChannel}
              genreIcon={channel.icon ?? genre?.icon} /></div>}
          {nowNext && <span className="live-pill">LIVE</span>}
        </div>
        <div className="browse-card__body">
          <div className="browse-card__channel">
            <span className="channel-number">{channel.number}</span>
            <strong>{channel.title}</strong>
          </div>
          <p>{nowNext?.now.title ?? (loading ? 'Loading schedule…' : 'No current schedule')}</p>
          {nowNext && <ProgressBar value={progress(nowNext, nowMs)} label={`${channel.title} program progress`} />}
          {nowNext ? <small>Up next: {nowNext.next.title}</small> : !onRemoveFavorite && <small>{channel.primaryGenre}</small>}
        </div>
      </Link>
      {onRemoveFavorite
        ? <IconButton className="browse-card__remove" label={`Remove ${channel.title} from favorites`} onClick={onRemoveFavorite}>
          <WatchIcon name="star" filled />
        </IconButton>
        : !customChannel && channel.youtubeUrl && <a className="browse-card__youtube" href={channel.youtubeUrl} target="_blank" rel="noopener noreferrer">
          <img className="youtube-icon" src="/youtube-icon-16-white.svg" alt="" aria-hidden="true" />
          <span>Open channel on YouTube ↗</span>
        </a>}
    </Card>
  );
}
