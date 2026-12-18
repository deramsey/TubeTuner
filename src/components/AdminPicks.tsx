import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PicksAdminChannel, PicksVideo, PicksVideoReason, PicksVideoResult, ReplacePicksVideosResponse } from '../../shared/contract';
import { apiJson, apiRequest, jsonBody } from '../lib/api';
import { channelIconOptions, pickerColor } from '../lib/presentation';
import { Button, Card, ChannelBadge } from './index';

interface PicksDraft {
  name: string;
  number: string;
  color: string;
  icon: string;
  enabled: boolean;
  starts_on: string;
  ends_on: string;
}

interface VideoDraft {
  key: number;
  input: string;
  video?: PicksVideo;
}

const emptyDraft = (): PicksDraft => ({ name: '', number: '', color: '#7c5cff', icon: 'atom', enabled: false, starts_on: '', ends_on: '' });
const draftFor = (channel: PicksAdminChannel): PicksDraft => ({
  ...channel, number: String(channel.number), starts_on: channel.starts_on ?? '', ends_on: channel.ends_on ?? '',
});
const reasonText: Record<PicksVideoReason, string> = {
  invalid_url: 'Invalid YouTube link', duplicate: 'Duplicate', not_found: 'Not found',
  not_embeddable: 'Not embeddable', live: 'Live or upcoming', private: 'Private',
  duration_unknown: 'Duration unavailable', metadata_expired: 'Validation expired',
};
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : 'The request could not be completed.';

function statusFor(channel: PicksAdminChannel): string {
  const today = new Date().toISOString().slice(0, 10);
  if (!channel.enabled) return 'Disabled';
  if (channel.starts_on && today < channel.starts_on) return 'Scheduled';
  if (channel.ends_on && today > channel.ends_on) return 'Ended';
  return channel.active ? 'Active' : 'Needs eligible videos';
}

function durationLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${remaining}s`;
}

function ChannelForm({ initial, channel, onSaved, onCancel }: {
  initial: PicksDraft;
  channel?: PicksAdminChannel;
  onSaved: (channel: PicksAdminChannel) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prefix = channel ? `picks-${channel.id}` : 'new-picks';
  const update = (patch: Partial<PicksDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        name: draft.name.trim(), color: draft.color, icon: draft.icon, enabled: draft.enabled,
        starts_on: draft.starts_on || null, ends_on: draft.ends_on || null,
        ...(draft.number ? { number: Number(draft.number) } : {}),
      };
      const result = await apiJson<PicksAdminChannel>(channel ? `/api/admin/picks/${encodeURIComponent(channel.id)}` : '/api/admin/picks',
        jsonBody(channel ? 'PATCH' : 'POST', body));
      onSaved(result);
      if (!channel) setDraft(emptyDraft());
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="admin-genre-form" onSubmit={(event) => void save(event)}>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="admin-genre-fields">
        <label htmlFor={`${prefix}-name`}>Name<input id={`${prefix}-name`} required maxLength={100} value={draft.name} onChange={(event) => update({ name: event.target.value })} /></label>
        <label htmlFor={`${prefix}-number`}>Channel number<input id={`${prefix}-number`} type="number" min={9001} max={9099} placeholder="Auto (9001–9099)" value={draft.number} onChange={(event) => update({ number: event.target.value })} /></label>
        <label htmlFor={`${prefix}-color`}>Color (hex)<span className="admin-genre-color"><input id={`${prefix}-color`} required pattern="#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?" value={draft.color} onChange={(event) => update({ color: event.target.value })} /><input type="color" aria-label="Choose color" value={pickerColor(draft.color)} onChange={(event) => update({ color: event.target.value })} /></span></label>
        <label htmlFor={`${prefix}-icon`}>Icon<select id={`${prefix}-icon`} value={draft.icon} onChange={(event) => update({ icon: event.target.value })}>{channelIconOptions.map((icon) => <option key={icon.id} value={icon.id}>{icon.label}</option>)}</select></label>
        <label htmlFor={`${prefix}-start`}>Start date (UTC)<input id={`${prefix}-start`} type="date" value={draft.starts_on} onChange={(event) => update({ starts_on: event.target.value })} /></label>
        <label htmlFor={`${prefix}-end`}>End date (UTC)<input id={`${prefix}-end`} type="date" min={draft.starts_on || undefined} value={draft.ends_on} onChange={(event) => update({ ends_on: event.target.value })} /></label>
      </div>
      <label className="toggle-label"><input type="checkbox" checked={draft.enabled} onChange={(event) => update({ enabled: event.target.checked })} /> Enabled</label>
      <div className="admin-genre-preview"><ChannelBadge number={Number(draft.number) || 9001} title={draft.name || 'Picks'} accent={pickerColor(draft.color)} mix genreIcon={draft.icon} /><span>Channel badge preview</span></div>
      <div className="admin-form-actions"><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : channel ? 'Save channel' : 'Create Picks channel'}</Button>{onCancel && <Button type="button" onClick={onCancel}>Cancel</Button>}</div>
    </form>
  );
}

function VideosEditor({ channel, onSaved }: { channel: PicksAdminChannel; onSaved: (channel: PicksAdminChannel) => void }) {
  const nextKey = useRef(channel.videos.length);
  const fromVideos = (videos: PicksVideo[]): VideoDraft[] => videos.map((video) => ({ key: nextKey.current++, input: video.videoId, video }));
  const [draft, setDraft] = useState<VideoDraft[]>(() => channel.videos.map((video, key) => ({ key, input: video.videoId, video })));
  const [paste, setPaste] = useState('');
  const [results, setResults] = useState<PicksVideoResult[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const total = draft.reduce((sum, item) => sum + (item.video?.durationSec ?? 0), 0);
  const incomplete = draft.some((item) => !item.video?.durationSec || !item.video.embeddable);
  const add = () => {
    const lines = paste.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) { setError('Paste at least one YouTube link.'); return; }
    if (draft.length + lines.length > 100) { setError('A loop can contain at most 100 videos.'); return; }
    const additions = lines.map((input) => ({ key: nextKey.current++, input }));
    setDraft((current) => [...current, ...additions]);
    setPaste('');
    setError(null);
    setResults(null);
    setDirty(true);
  };
  const move = (index: number, delta: number) => {
    setDraft((current) => {
      const next = current.slice();
      const target = index + delta;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
    setDirty(true);
  };
  const save = async () => {
    const pending = paste.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const inputs = [...draft.map((item) => item.input), ...pending];
    if (inputs.length > 100) { setError('A loop can contain at most 100 videos.'); return; }
    if (!inputs.length && !window.confirm('Clear every video from this Picks channel?')) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await apiJson<ReplacePicksVideosResponse>(`/api/admin/picks/${encodeURIComponent(channel.id)}/videos`,
        jsonBody('PUT', { videos: inputs }));
      setResults(result.results);
      if (result.applied) {
        onSaved(result.channel);
        setDraft(fromVideos(result.channel.videos));
        setPaste('');
        setDirty(false);
        setMessage('Loop saved. Accepted videos now play in this order.');
      } else {
        setMessage('No videos were accepted. The existing loop was not changed.');
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="admin-picks-videos">
      <h4>Loop videos</h4>
      <p>Changes are staged until validation. Saving replaces the loop with accepted videos and restarts it; rejected links are omitted.</p>
      <label htmlFor={`videos-${channel.id}`}>YouTube links, one per line</label>
      <textarea id={`videos-${channel.id}`} rows={4} value={paste} onChange={(event) => setPaste(event.target.value)} />
      <Button type="button" onClick={add} disabled={busy}>Add links to draft</Button>
      <p>{draft.length} videos · {incomplete ? 'Known duration' : 'Total loop length'}: {durationLabel(total)}{dirty ? ' · Unsaved changes' : ''}</p>
      <ol className="admin-picks-video-list">
        {draft.map((item, index) => {
          const label = item.video?.title ?? item.input;
          return <li key={item.key}><span><strong>{label}</strong><small>{item.video ? item.video.reason ? reasonText[item.video.reason] : `${item.video.creatorTitle ?? 'YouTube creator'} · ${item.video.durationSec ? durationLabel(item.video.durationSec) : 'Duration unavailable'}` : 'Not yet validated'}</small></span>
            <div className="admin-form-actions"><Button type="button" aria-label={`Move ${label} up`} disabled={busy || index === 0} onClick={() => move(index, -1)}>Up</Button><Button type="button" aria-label={`Move ${label} down`} disabled={busy || index === draft.length - 1} onClick={() => move(index, 1)}>Down</Button><Button type="button" aria-label={`Remove ${label}`} disabled={busy} onClick={() => { setDraft((current) => current.filter((entry) => entry.key !== item.key)); setDirty(true); }}>Remove</Button></div>
          </li>;
        })}
      </ol>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {results && <ul className="admin-picks-results" aria-label="Validation results">{results.map((result, index) => <li key={`${index}-${result.input}`}>{result.input}: {result.ok ? 'OK' : result.reason ? reasonText[result.reason] : 'Rejected'}</li>)}</ul>}
      <Button type="button" variant="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Validating…' : 'Validate and save loop'}</Button>
    </div>
  );
}

function PicksItem({ channel, onSaved, onDeleted }: { channel: PicksAdminChannel; onSaved: (channel: PicksAdminChannel) => void; onDeleted: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!window.confirm(`Delete ${channel.name} and its loop?`)) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/picks/${encodeURIComponent(channel.id)}`, { method: 'DELETE' });
      onDeleted(channel.id);
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };
  return (
    <Card className="admin-genre-item">
      <div className="admin-genre-summary">
        <ChannelBadge number={channel.number} title={channel.name} accent={channel.color} mix genreIcon={channel.icon} />
        <div><h3>{channel.name}</h3><p>Channel {channel.number} · <span className="status-pill">{statusFor(channel)}</span></p><p>{channel.starts_on ?? 'No start'} to {channel.ends_on ?? 'No end'} (UTC)</p></div>
        <div className="admin-form-actions"><Button onClick={() => setEditing((current) => !current)} aria-expanded={editing} aria-label={`Edit ${channel.name}`}>Edit</Button><Button variant="ghost" disabled={busy} onClick={() => void remove()} aria-label={`Delete ${channel.name}`}>Delete</Button></div>
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {editing && <ChannelForm initial={draftFor(channel)} channel={channel} onSaved={(updated) => { onSaved(updated); setEditing(false); }} onCancel={() => setEditing(false)} />}
      <details className="admin-picks-details">
        <summary>Manage loop ({channel.videos.length} videos)</summary>
        <VideosEditor channel={channel} onSaved={onSaved} />
      </details>
    </Card>
  );
}

export function AdminPicks() {
  const [channels, setChannels] = useState<PicksAdminChannel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiJson<PicksAdminChannel[]>('/api/admin/picks', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) { setChannels(result); setError(null); }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(errorText(reason));
    });
    return () => controller.abort();
  }, [generation]);
  const save = (channel: PicksAdminChannel) => setChannels((current) => [...(current ?? []).filter((item) => item.id !== channel.id), channel].sort((a, b) => a.number - b.number));
  return (
    <section className="admin-section" aria-labelledby="picks-heading">
      <div className="section-heading"><div><span className="guide-header__kicker">CURATED LOOPS</span><h2 id="picks-heading">Picks channels</h2></div></div>
      {error && <div role="alert" className="inline-error"><p>{error}</p><Button onClick={() => setGeneration((current) => current + 1)}>Retry Picks</Button></div>}
      {!channels && !error && <p role="status">Loading Picks channels…</p>}
      {channels && <>
        <div className="admin-genre-list">{channels.map((channel) => <PicksItem key={channel.id} channel={channel} onSaved={save} onDeleted={(id) => setChannels((current) => current?.filter((item) => item.id !== id) ?? [])} />)}</div>
        <Card className="admin-genre-add"><h3>Create Picks channel</h3><ChannelForm initial={emptyDraft()} onSaved={save} /></Card>
      </>}
    </section>
  );
}
