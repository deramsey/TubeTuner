import { useState, type FormEvent } from 'react';
import type { AdminChannel, Genre } from '../../shared/contract';
import { apiJson, jsonBody } from '../lib/api';
import { Button, Card, ChannelBadge } from './index';

export interface AdminGenre extends Genre {
  channelCount: number;
  liveChannelCount: number;
  mixStatus: string;
}

const icons = ['atom', 'cpu', 'chip', 'gamepad', 'gamepad-2', 'smile', 'laugh', 'fork', 'utensils', 'compass', 'hammer', 'landmark', 'car', 'palette'];

interface GenreDraft {
  name: string;
  slug: string;
  color: string;
  icon: string;
  numberBlock: string;
}

function nextBlock(genres: AdminGenre[], channels: AdminChannel[]): number {
  for (let block = 100; block < 9000; block += 100) {
    if (!genres.some((genre) => Math.abs(genre.numberBlock - block) < 100)
      && !channels.some((channel) => channel.number >= block && channel.number < block + 100)) return block;
  }
  let block = 9100;
  while (genres.some((genre) => Math.abs(genre.numberBlock - block) < 100)
    || channels.some((channel) => channel.number >= block && channel.number < block + 100)) block += 100;
  return block;
}

function slugFor(name: string): string {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/g, '');
}

function pickerColor(color: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color)) return `#${[...color.slice(1)].map((digit) => digit + digit).join('')}`;
  return '#7c5cff';
}

function initialDraft(block: number): GenreDraft {
  return { name: '', slug: '', color: '#7c5cff', icon: 'atom', numberBlock: String(block) };
}

function GenreFields({ draft, setDraft, prefix, editing, blockLocked }: {
  draft: GenreDraft;
  setDraft: (draft: GenreDraft) => void;
  prefix: string;
  editing: boolean;
  blockLocked: boolean;
}) {
  const [slugEdited, setSlugEdited] = useState(editing);
  const update = (patch: Partial<GenreDraft>) => setDraft({ ...draft, ...patch });
  return (
    <>
      <div className="admin-genre-fields">
        <label htmlFor={`${prefix}-name`}>Name
          <input id={`${prefix}-name`} value={draft.name} maxLength={100} required onChange={(event) => {
            const name = event.target.value;
            update({ name, ...(!slugEdited ? { slug: slugFor(name) } : {}) });
          }} />
        </label>
        <label htmlFor={`${prefix}-slug`}>Slug
          <input id={`${prefix}-slug`} value={draft.slug} required maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" readOnly={editing} onChange={(event) => { setSlugEdited(true); update({ slug: event.target.value }); }} />
        </label>
        <label htmlFor={`${prefix}-color`}>Color (hex)
          <span className="admin-genre-color">
            <input id={`${prefix}-color`} value={draft.color} pattern="#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?" required onChange={(event) => update({ color: event.target.value })} />
            <input type="color" aria-label="Choose color" value={pickerColor(draft.color)} onChange={(event) => update({ color: event.target.value })} />
          </span>
        </label>
        <label htmlFor={`${prefix}-icon`}>Icon
          <select id={`${prefix}-icon`} value={draft.icon} onChange={(event) => update({ icon: event.target.value })}>
            {icons.map((icon) => <option key={icon} value={icon}>{icon}</option>)}
          </select>
        </label>
        <label htmlFor={`${prefix}-block`}>Number block
          <input id={`${prefix}-block`} type="number" min={100} step={100} value={draft.numberBlock} required disabled={blockLocked} aria-describedby={blockLocked ? `${prefix}-locked` : undefined} onChange={(event) => update({ numberBlock: event.target.value })} />
        </label>
      </div>
      {blockLocked && <p id={`${prefix}-locked`} className="admin-genre-hint">Move assigned channels before changing this block.</p>}
      <div className="admin-genre-preview"><ChannelBadge number={Number(draft.numberBlock) || 0} title={draft.name || 'Category'} accent={pickerColor(draft.color)} mix genreIcon={draft.icon} /><span>Mix badge preview</span></div>
    </>
  );
}

export function AdminGenres({ genres, channels, onChange }: { genres: AdminGenre[]; channels: AdminChannel[]; onChange: (genres: AdminGenre[]) => void }) {
  const [draft, setDraft] = useState(() => initialDraft(nextBlock(genres, channels)));
  const [editing, setEditing] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<GenreDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTarget, setErrorTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draftVersion, setDraftVersion] = useState(0);

  const submit = async (event: FormEvent<HTMLFormElement>, current: GenreDraft, original?: AdminGenre) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setErrorTarget(original?.slug ?? 'new');
    setNotice(null);
    let saved = false;
    try {
      const body = { name: current.name.trim(), color: current.color, icon: current.icon, numberBlock: Number(current.numberBlock) };
      await apiJson<Genre>(original ? `/api/admin/genres/${encodeURIComponent(original.slug)}` : '/api/admin/genres',
        jsonBody(original ? 'PATCH' : 'POST', original ? body : { ...body, slug: current.slug }));
      saved = true;
      const updated = await apiJson<AdminGenre[]>('/api/admin/genres');
      onChange(updated);
      setEditing(null);
      setEditDraft(null);
      setDraft(initialDraft(nextBlock(updated, channels)));
      setDraftVersion((version) => version + 1);
      setNotice(original ? 'Category updated.' : 'Category created.');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'The category could not be saved.';
      setError(saved ? `Category saved, but the list could not be refreshed: ${message}` : message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-section" aria-labelledby="genres-heading">
      <div className="section-heading"><div><span className="guide-header__kicker">MIX CHANNELS</span><h2 id="genres-heading">Categories</h2></div></div>
      {notice && <p role="status">{notice}</p>}
      <div className="admin-genre-list">
        {genres.map((genre) => (
          <Card className="admin-genre-item" key={genre.slug}>
            <div className="admin-genre-summary">
              <ChannelBadge number={genre.numberBlock} title={genre.name} accent={genre.color} mix genreIcon={genre.icon} />
              <div><h3>{genre.name}</h3><p>Block {genre.numberBlock} · {genre.channelCount} channels · {genre.liveChannelCount} live</p>
                <p>{genre.mixStatus === 'active' ? 'Mix live' : `Mix ${genre.mixStatus}`}</p></div>
              <Button onClick={() => {
                setError(null);
                setEditing(genre.slug);
                setEditDraft({ ...genre, icon: icons.includes(genre.icon) ? genre.icon : 'atom', numberBlock: String(genre.numberBlock) });
              }} aria-label={`Edit ${genre.name}`}>Edit</Button>
            </div>
            {editing === genre.slug && editDraft && <form className="admin-genre-form" onSubmit={(event) => void submit(event, editDraft, genre)}>
              {error && errorTarget === genre.slug && <p className="inline-error" role="alert">{error}</p>}
              <GenreFields draft={editDraft} setDraft={setEditDraft} prefix={`edit-${genre.slug}`} editing blockLocked={genre.channelCount > 0} />
              <div className="admin-form-actions"><Button type="submit" variant="primary" disabled={busy}>Save category</Button><Button type="button" onClick={() => { setEditing(null); setError(null); }}>Cancel</Button></div>
            </form>}
          </Card>
        ))}
      </div>
      <Card className="admin-genre-add">
        <h3>Add category</h3>
        <form className="admin-genre-form" onSubmit={(event) => void submit(event, draft)}>
          {error && errorTarget === 'new' && <p className="inline-error" role="alert">{error}</p>}
          <GenreFields key={draftVersion} draft={draft} setDraft={setDraft} prefix="new-category" editing={false} blockLocked={false} />
          <Button type="submit" variant="primary" disabled={busy}>{busy && !editing ? 'Saving…' : 'Add category'}</Button>
        </form>
      </Card>
    </section>
  );
}
