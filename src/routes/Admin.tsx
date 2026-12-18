import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { AdminChannel } from '../../shared/contract';
import { Button, Card, ChannelBadge, Chip, ProgressBar } from '../components';
import { AdminGenres, type AdminGenre } from '../components/AdminGenres';
import { AdminPicks } from '../components/AdminPicks';
import { IngestWarning } from '../components/IngestWarning';
import { ApiRequestError, apiJson, apiRequest, jsonBody } from '../lib/api';

interface ResolvePreview {
  id: string;
  title: string;
  handle: string | null;
  avatarUrl: string;
  uploadsPlaylistId: string;
  madeForKids: boolean;
}

interface IngestLogEntry {
  id: number;
  at: number;
  channelId: string | null;
  job: string;
  units: number;
  ok: boolean | number;
  message: string | null;
}

interface FlaggedVideo {
  videoId: string;
  channelId: string;
  title: string;
  reportCount: number;
}

interface IngestData {
  log: IngestLogEntry[];
  quota: { day: string; used: number; limit: number };
  flaggedVideos: FlaggedVideo[];
  warnings?: string[];
}

interface ChannelEdit {
  number: string;
  primaryGenre: string;
  genres: string[];
}

function messageFrom(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'The request could not be completed.';
}

function freeNumber(block: number, channels: AdminChannel[]): number {
  const occupied = new Set(channels.map((channel) => channel.number));
  for (let number = block; number < block + 100; number += 1) {
    if (!occupied.has(number)) return number;
  }
  return block;
}

export default function Admin() {
  const [authenticated, setAuthenticated] = useState(false);
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [token, setToken] = useState('');
  const [channels, setChannels] = useState<AdminChannel[]>([]);
  const [genres, setGenres] = useState<AdminGenre[]>([]);
  const [ingest, setIngest] = useState<IngestData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, ChannelEdit>>({});
  const [resolveInput, setResolveInput] = useState('');
  const [preview, setPreview] = useState<ResolvePreview | null>(null);
  const [newNumber, setNewNumber] = useState('');
  const [newPrimaryGenre, setNewPrimaryGenre] = useState('');
  const [newGenres, setNewGenres] = useState<string[]>([]);

  const refreshAll = useCallback(async (isActive: () => boolean = () => true) => {
    try {
      const [nextChannels, nextGenres, nextIngest] = await Promise.all([
        apiJson<AdminChannel[]>('/api/admin/channels'),
        apiJson<AdminGenre[]>('/api/admin/genres'),
        apiJson<IngestData>('/api/admin/ingest'),
      ]);
      if (!isActive()) return;
      setChannels(nextChannels);
      setGenres(nextGenres);
      setIngest(nextIngest);
      setAuthenticated(true);
      setError(null);
    } catch (reason) {
      if (!isActive()) return;
      if (reason instanceof ApiRequestError && reason.status === 401) {
        setAuthenticated(false);
        setError(null);
      } else {
        setError(messageFrom(reason));
      }
    } finally {
      if (isActive()) {
        setLoading(false);
        setChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return refreshAll(() => active);
    });
    return () => { active = false; };
  }, [refreshAll]);

  const channelCountByGenre = useMemo(() => {
    const counts = new Map<string, number>();
    for (const channel of channels) {
      counts.set(channel.primaryGenre, (counts.get(channel.primaryGenre) ?? 0) + 1);
    }
    return counts;
  }, [channels]);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy('login');
    setError(null);
    try {
      await apiRequest('/api/admin/login', jsonBody('POST', { token }));
      setToken('');
      setLoading(true);
      await refreshAll();
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy('');
    }
  };

  const logout = async () => {
    setBusy('logout');
    try {
      await apiRequest('/api/admin/logout', { method: 'POST' });
      setAuthenticated(false);
      setChannels([]);
      setIngest(null);
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy('');
    }
  };

  const mutate = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setLoading(true);
    setError(null);
    try {
      await action();
      await refreshAll();
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy('');
    }
  };

  const resolveChannel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy('resolve');
    setError(null);
    setPreview(null);
    try {
      const result = await apiJson<ResolvePreview>('/api/admin/channels/resolve', jsonBody('POST', { input: resolveInput }));
      setPreview(result);
      const firstGenre = genres[0];
      if (firstGenre) {
        setNewPrimaryGenre(firstGenre.slug);
        setNewGenres([firstGenre.slug]);
        setNewNumber(String(freeNumber(firstGenre.numberBlock, channels)));
      }
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setBusy('');
    }
  };

  const saveResolvedChannel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!preview) return;
    await mutate('create', () => apiJson('/api/admin/channels', jsonBody('POST', {
      channelId: preview.id,
      number: Number(newNumber),
      primaryGenre: newPrimaryGenre,
      genres: [...new Set([newPrimaryGenre, ...newGenres])],
    })));
    setPreview(null);
    setResolveInput('');
  };

  const editFor = (channel: AdminChannel): ChannelEdit => edits[channel.id] ?? {
    number: String(channel.number),
    primaryGenre: channel.primaryGenre,
    genres: channel.genres,
  };

  const updateEdit = (channel: AdminChannel, patch: Partial<ChannelEdit>) => {
    const current = editFor(channel);
    setEdits((previous) => ({ ...previous, [channel.id]: { ...current, ...patch } }));
  };

  const saveEdit = async (channel: AdminChannel) => {
    const edit = editFor(channel);
    await mutate(`save-${channel.id}`, async () => {
      await apiJson<AdminChannel>(`/api/admin/channels/${encodeURIComponent(channel.id)}`, jsonBody('PATCH', {
        number: Number(edit.number),
        primaryGenre: edit.primaryGenre,
        genres: [...new Set([edit.primaryGenre, ...edit.genres])],
      }));
      setEdits((previous) => {
        const next = { ...previous };
        delete next[channel.id];
        return next;
      });
    });
  };

  if (checking) return <div className="route-loading" role="status">Checking admin session…</div>;
  if (!authenticated) {
    return (
      <section className="admin-page admin-login">
        <Card>
          <span className="guide-header__kicker">RESTRICTED</span>
          <h1>Admin sign in</h1>
          <p>Use the admin token configured by the site owner.</p>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <form onSubmit={login} className="admin-login__form">
            <label htmlFor="admin-token">Admin token</label>
            <input id="admin-token" type="password" autoComplete="current-password" value={token} onChange={(event) => setToken(event.target.value)} required />
            <Button variant="primary" type="submit" disabled={busy === 'login'}>{busy === 'login' ? 'Signing in…' : 'Sign in'}</Button>
          </form>
        </Card>
      </section>
    );
  }

  const selectedGenre = genres.find((genre) => genre.slug === newPrimaryGenre);

  return (
    <section className="admin-page">
      <header className="admin-header">
        <div><span className="guide-header__kicker">CONTROL ROOM</span><h1>Admin</h1></div>
        <div className="admin-header__actions">
          <Button onClick={() => { setLoading(true); void refreshAll(); }} disabled={loading}>Refresh data</Button>
          <Button variant="ghost" onClick={() => void logout()} disabled={busy === 'logout'}>Sign out</Button>
        </div>
      </header>
      {error && <div className="route-error" role="alert"><p>{error}</p></div>}
      {loading && <p className="loading-inline" role="status">Refreshing admin data…</p>}

      <AdminGenres genres={genres} channels={channels} onChange={setGenres} />

      <AdminPicks />

      <section className="admin-section" aria-labelledby="channels-heading">
        <div className="section-heading"><div><span className="guide-header__kicker">{channels.length} CHANNELS</span><h2 id="channels-heading">Channel lineup</h2></div></div>
        <div className="admin-table-wrap" role="region" aria-label="Channel lineup table" tabIndex={0}>
          <table className="admin-table">
            <thead><tr><th scope="col">Channel</th><th scope="col">Genres</th><th scope="col">Status</th><th scope="col">Eligible</th><th scope="col">Last ingest</th><th scope="col">Enabled</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {channels.map((channel) => {
                const edit = editFor(channel);
                const hasChanges = edit.number !== String(channel.number) || edit.primaryGenre !== channel.primaryGenre || edit.genres.join('|') !== channel.genres.join('|');
                return (
                  <tr key={channel.id}>
                    <td>
                      <div className="admin-channel">
                        <ChannelBadge number={channel.number} title={channel.title} accent={genres.find((item) => item.slug === channel.primaryGenre)?.color ?? '#7c5cff'} avatarUrl={channel.avatarUrl} />
                        <div><strong>{channel.title}</strong><small>{channel.handle ?? channel.id}</small></div>
                      </div>
                      <div className="admin-inline-fields">
                        <label>Number <input type="number" min={1} value={edit.number} onChange={(event) => updateEdit(channel, { number: event.target.value })} /></label>
                        <label>Primary genre
                          <select value={edit.primaryGenre} onChange={(event) => updateEdit(channel, { primaryGenre: event.target.value, genres: [...new Set([event.target.value, ...edit.genres])] })}>
                            {genres.map((genre) => <option key={genre.slug} value={genre.slug}>{genre.name}</option>)}
                          </select>
                        </label>
                        <label>All genres
                          <select multiple value={edit.genres} onChange={(event) => updateEdit(channel, { genres: Array.from(event.currentTarget.selectedOptions, (option) => option.value) })}>
                            {genres.map((genre) => <option key={genre.slug} value={genre.slug}>{genre.name}</option>)}
                          </select>
                        </label>
                        {hasChanges && <Button size="sm" onClick={() => void saveEdit(channel)} disabled={busy === `save-${channel.id}`}>Save</Button>}
                      </div>
                    </td>
                    <td><div className="admin-chips">{channel.genres.map((slug) => {
                      const genre = genres.find((item) => item.slug === slug);
                      return genre ? <Chip key={slug} accent={genre.color}>{genre.name}</Chip> : null;
                    })}</div></td>
                    <td><span className={`status-pill status-pill--${channel.status}`}>{channel.status}</span></td>
                    <td>{channel.eligibleCount}</td>
                    <td>{channel.lastIngestedAt ? new Date(channel.lastIngestedAt).toLocaleString() : 'Never'}</td>
                    <td><label className="toggle-label"><input type="checkbox" checked={channel.enabled} onChange={(event) => void mutate(`toggle-${channel.id}`, () => apiJson(`/api/admin/channels/${encodeURIComponent(channel.id)}`, jsonBody('PATCH', { enabled: event.target.checked })))} />{channel.enabled ? 'On' : 'Off'}</label></td>
                    <td className="admin-row-actions">
                      <Button size="sm" onClick={() => void mutate(`refresh-${channel.id}`, () => apiRequest(`/api/admin/channels/${encodeURIComponent(channel.id)}/refresh`, { method: 'POST' }))} disabled={busy === `refresh-${channel.id}`}>Refresh now</Button>
                      <Button variant="ghost" size="sm" onClick={() => {
                        if (window.confirm(`Delete ${channel.title} and its schedule?`)) {
                          void mutate(`delete-${channel.id}`, () => apiRequest(`/api/admin/channels/${encodeURIComponent(channel.id)}`, { method: 'DELETE' }));
                        }
                      }}>Delete</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="admin-section admin-add" aria-labelledby="add-channel-heading">
        <Card>
          <span className="guide-header__kicker">CHANNEL SETUP</span>
          <h2 id="add-channel-heading">Add channel</h2>
          <form className="admin-resolve-form" onSubmit={resolveChannel}>
            <label htmlFor="channel-input">Channel URL, @handle, or ID</label>
            <div className="admin-resolve-form__row">
              <input id="channel-input" type="text" autoComplete="url" value={resolveInput} onChange={(event) => setResolveInput(event.target.value)} placeholder="youtube.com/@creator" required />
              <Button variant="secondary" type="submit" disabled={busy === 'resolve'}>{busy === 'resolve' ? 'Resolving…' : 'Preview channel'}</Button>
            </div>
          </form>
          {preview && (
            <form className="admin-preview" onSubmit={saveResolvedChannel}>
              <div className="admin-channel">
                <ChannelBadge number={Number(newNumber) || 0} title={preview.title} accent={selectedGenre?.color ?? '#7c5cff'} avatarUrl={preview.avatarUrl} />
                <div><strong>{preview.title}</strong><small>{preview.handle ?? preview.id}</small></div>
              </div>
              <p>Channel resolved. Eligible-video totals will appear after ingestion.</p>
              <div className="admin-form-grid">
                <label htmlFor="new-number">Channel number<input id="new-number" type="number" min={1} max={9999} value={newNumber} onChange={(event) => setNewNumber(event.target.value)} required /></label>
                <label htmlFor="new-primary-genre">Primary genre
                  <select id="new-primary-genre" value={newPrimaryGenre} onChange={(event) => {
                    const nextGenre = genres.find((genre) => genre.slug === event.target.value);
                    setNewPrimaryGenre(event.target.value);
                    setNewGenres((current) => [...new Set([event.target.value, ...current])]);
                    if (nextGenre) setNewNumber(String(freeNumber(nextGenre.numberBlock, channels)));
                  }} required>
                    {genres.map((genre) => <option key={genre.slug} value={genre.slug}>{genre.name}</option>)}
                  </select>
                </label>
                <label htmlFor="new-genres">Genres
                  <select id="new-genres" multiple value={newGenres} onChange={(event) => setNewGenres(Array.from(event.currentTarget.selectedOptions, (option) => option.value))}>
                    {genres.map((genre) => <option key={genre.slug} value={genre.slug}>{genre.name}</option>)}
                  </select>
                </label>
              </div>
              <div className="admin-form-actions"><Button type="submit" variant="primary" disabled={!newPrimaryGenre || !newNumber || busy === 'create'}>Save channel</Button><Button type="button" variant="ghost" onClick={() => setPreview(null)}>Cancel</Button></div>
            </form>
          )}
        </Card>
      </section>

      <section className="admin-section admin-ingest" aria-labelledby="ingest-heading">
        <div className="section-heading"><div><span className="guide-header__kicker">HEALTH &amp; QUOTA</span><h2 id="ingest-heading">Ingest activity</h2></div></div>
        {ingest && (
          <>
            <IngestWarning warnings={ingest.warnings} />
            <Card className="quota-card">
              <div className="quota-card__top"><div><span>Daily YouTube API quota</span><strong>{ingest.quota.used.toLocaleString()} / {ingest.quota.limit.toLocaleString()}</strong></div><small>{ingest.quota.day} · Pacific time</small></div>
              <ProgressBar value={ingest.quota.limit ? ingest.quota.used / ingest.quota.limit * 100 : 0} label="Daily API quota used" />
            </Card>
            <div className="admin-ingest-grid">
              <Card>
                <h3>Recent ingest log</h3>
                <div className="admin-log-list">
                  {ingest.log.length ? ingest.log.map((entry) => (
                    <div className="admin-log-entry" key={entry.id}>
                      <span className={`status-pill ${(entry.ok === true || entry.ok === 1) ? 'status-pill--live' : 'status-pill--error'}`}>{entry.job}</span>
                      <span>{entry.message ?? 'No message'}</span>
                      <small>{entry.units} units · {new Date(entry.at).toLocaleString()}</small>
                    </div>
                  )) : <p className="empty-state">No ingest jobs logged yet.</p>}
                </div>
              </Card>
              <Card>
                <h3>Flagged videos</h3>
                <div className="admin-log-list">
                  {ingest.flaggedVideos.length ? ingest.flaggedVideos.map((video) => (
                    <a className="flagged-video" key={video.videoId} href={`https://www.youtube.com/watch?v=${video.videoId}`} target="_blank" rel="noopener noreferrer">
                      <span><strong>{video.title}</strong><small>{video.channelId}</small></span><Chip>{video.reportCount} reports</Chip>
                    </a>
                  )) : <p className="empty-state">No flagged videos.</p>}
                </div>
              </Card>
            </div>
          </>
        )}
      </section>
      <p className="admin-genre-note">{genres.length} genres · {Array.from(channelCountByGenre.values()).reduce((sum, count) => sum + count, 0)} assigned channels</p>
    </section>
  );
}
