import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MAX_ACTIVE_PHOTOS, PHOTO_TAGS } from '../../../shared/constants';
import { SELF_PERSON_ID } from '../../../shared/people';
import { Button, Confirm, ErrorText, Icon, IconButton, ImgBox, Segmented, Status, Toggle, errMsg, useToast } from '../components/ui';
import { ZoomFrame } from '../components/ZoomFrame';
import { bytes, del, get, openUrl, patch } from '../lib/api';
import { useBootstrap, useInvalidate, usePhotos, type Photo } from '../lib/queries';
import { isAcceptable, uploadFile, type UploadItem } from '../lib/upload';
import { NextStep } from './NextStep';
import { PhotoCheck } from './PhotoCheck';

type Filter = 'all' | 'uploaded' | 'approved' | 'active';

/** Reference photos: the real photos every image is made from. Shown as the left half of the main screen. */
export function LibraryPage({ onNewGallery, embedded }: { onNewGallery: () => void; embedded?: boolean }) {
  const { photoId } = useParams();
  const nav = useNavigate();
  const photos = usePhotos();
  const boot = useBootstrap();
  const [filter, setFilter] = useState<Filter>('all');
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const inv = useInvalidate();
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useSearchParams();
  const people = boot.data?.people ?? [];
  const personId = people.some((x) => x.id === search.get('person')) ? search.get('person')! : SELF_PERSON_ID;
  const personRef = useRef(personId);
  personRef.current = personId;
  const many = people.length > 1;
  const q = many ? `?person=${personId}` : '';
  const checking = search.get('check') === '1';
  const setChecking = (on: boolean) =>
    setSearch((s) => {
      const n = new URLSearchParams(s);
      if (on) n.set('check', '1');
      else n.delete('check');
      return n;
    });
  /** Opens the file picker (the same one as the Upload photos button). */
  const pickFiles = () => {
    setChecking(false);
    setTimeout(() => document.querySelector<HTMLInputElement>('input[data-upload="files"]')?.click(), 0);
  };

  const all = (photos.data ?? []).filter((p) => !many || (p.person_id ?? SELF_PERSON_ID) === personId);
  const list = useMemo(
    () =>
      all.filter((p) =>
        filter === 'all' ? p.status !== 'rejected' || true : filter === 'uploaded' ? p.status === 'uploaded' : filter === 'approved' ? p.status === 'approved' : p.active,
      ),
    [all, filter],
  );
  const selected = all.find((p) => p.id === photoId) ?? null;
  const counts = {
    all: all.length,
    uploaded: all.filter((p) => p.status === 'uploaded').length,
    approved: all.filter((p) => p.status === 'approved').length,
    active: all.filter((p) => p.active).length,
  };

  // ---------------------------------------------------------------------------------- uploads
  const running = useRef(0);
  const queue = useRef<UploadItem[]>([]);
  const update = (id: string, p: Partial<UploadItem>) => setUploads((s) => s.map((u) => (u.id === id ? { ...u, ...p } : u)));
  const pump = useCallback(() => {
    while (running.current < 3 && queue.current.length) {
      const item = queue.current.shift()!;
      running.current++;
      uploadFile(item, (progress, state) => update(item.id, { progress, ...(state ? { state } : {}) }))
        .then((r: any) => {
          update(item.id, { state: r.duplicate ? 'duplicate' : 'done', photoId: r.photo.id, warnings: r.warnings, progress: 1 });
          qc.setQueryData<Photo[]>(['photos'], (s) => (s?.some((x) => x.id === r.photo.id) ? s : [r.photo, ...(s ?? [])]));
        })
        .catch((e) => update(item.id, { state: 'error', error: errMsg(e) }))
        .finally(() => {
          running.current--;
          pump();
          if (!running.current && !queue.current.length) {
            inv(['bootstrap'], ['photos']);
            toast({ message: 'Photos added. Next, check them: say which ones to use.', action: { label: 'Check now', run: () => setChecking(true) } });
          }
        });
    }
  }, [qc, inv]);

  const addFiles = useCallback(
    (files: File[], source: UploadItem['source']) => {
      const ok = files.filter(isAcceptable);
      const skipped = files.length - ok.length;
      if (skipped) toast({ message: `${skipped} file${skipped > 1 ? 's were' : ' was'} skipped: only JPG, PNG, WebP and HEIC photos can be added.` });
      const items: UploadItem[] = ok.map((f) => ({ id: crypto.randomUUID(), file: f, name: f.name, source, progress: 0, state: 'waiting', personId: personRef.current }));
      setUploads((s) => [...items, ...s.filter((u) => u.state !== 'done' && u.state !== 'duplicate')]);
      queue.current.push(...items);
      pump();
    },
    [pump, toast],
  );

  const retry = (u: UploadItem) => {
    update(u.id, { state: 'waiting', error: undefined });
    queue.current.push(u);
    pump();
  };

  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => e.preventDefault();
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = await filesFromDrop(e.dataTransfer!);
      if (files.length) addFiles(files, 'drag-drop');
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles]);

  const activeUploads = uploads.filter((u) => u.state !== 'done' && u.state !== 'duplicate');
  const finishedUploads = uploads.filter((u) => u.state === 'done' || u.state === 'duplicate');
  const warnings = uploads.flatMap((u) => u.warnings ?? []);

  return (
    <div className={`split ${selected ? 'with-panel' : ''} ${embedded ? 'embedded' : ''}`}>
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="page-title">Reference photos{many && personId !== SELF_PERSON_ID ? ` of ${people.find((x) => x.id === personId)?.name}` : ''}</h1>
            <p className="page-sub num">
              {counts.approved} approved{counts.uploaded ? ` · ${counts.uploaded} to check` : ''} · {counts.active} used for making images
            </p>
          </div>
          {(all.length > 0 || uploads.length > 0) && <UploadButtons onFiles={addFiles} />}
        </div>

        <NextStep onCheck={() => setChecking(true)} onAdd={pickFiles} onNewGallery={onNewGallery} />
        {!boot.data?.settings.guidance_dismissed && <Guidance />}

        <div className="toolbar">
          {many && (
            <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              Photos of
              <select className="input" style={{ width: 'auto' }} value={personId} onChange={(e) => setSearch(e.target.value === SELF_PERSON_ID ? {} : { person: e.target.value })}>
                {people.map((x) => (
                  <option key={x.id} value={x.id}>{x.id === SELF_PERSON_ID ? 'Me' : x.name}</option>
                ))}
              </select>
            </label>
          )}
          <Segmented
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { id: 'all', label: 'All', count: counts.all },
              { id: 'uploaded', label: 'To check', count: counts.uploaded },
              { id: 'approved', label: 'Approved', count: counts.approved },
              { id: 'active', label: 'In use', count: counts.active },
            ]}
          />
          {finishedUploads.length > 0 && !activeUploads.length && (
            <span className="small muted num">
              {finishedUploads.filter((u) => u.state === 'done').length} added
              {finishedUploads.some((u) => u.state === 'duplicate') && ` · ${finishedUploads.filter((u) => u.state === 'duplicate').length} already in your library`}
            </span>
          )}
        </div>
        {warnings.length > 0 && (
          <div className="hint" style={{ marginBottom: 16 }}>
            {warnings.slice(0, 3).map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
        )}

        {photos.isLoading && (
          <div className="grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ aspectRatio: '4/5' }} />
            ))}
          </div>
        )}

        {photos.isSuccess && all.length === 0 && !uploads.length && (
          <div className="dropzone">
            <p className="muted" style={{ maxWidth: 520, margin: 0 }}>
              Drop photos anywhere on this page, or choose them:
            </p>
            <UploadButtons onFiles={addFiles} />
          </div>
        )}

        {photos.isError && <ErrorText>Couldn't load your photos. {errMsg(photos.error)}</ErrorText>}

        <div className="grid" aria-label="Photos">
          {activeUploads.map((u) => (
            <UploadTile key={u.id} u={u} onRetry={() => retry(u)} />
          ))}
          {list.map((p) => (
            <PhotoTile key={p.id} p={p} selected={p.id === photoId} onSelect={() => nav(p.id === photoId ? `/library${q}` : `/library/${p.id}${q}`)} />
          ))}
        </div>
        {photos.isSuccess && all.length > 0 && list.length === 0 && (
          <p className="muted" style={{ marginTop: 8 }}>
            Nothing here yet. {filter === 'uploaded' ? 'Every photo has been reviewed.' : 'Approve photos to use them as references.'}
          </p>
        )}
      </div>
      {selected && <PhotoPanel p={selected} onClose={() => nav(`/library${q}`)} activeCount={counts.active} people={people} />}
      {dragging && <div className="drop-overlay">Drop photos to add them</div>}
      {checking && photos.data && (
        <PhotoCheck
          photos={all}
          onClose={() => setChecking(false)}
          next={<NextStep onCheck={() => setChecking(true)} onAdd={pickFiles} onNewGallery={() => { setChecking(false); onNewGallery(); }} />}
        />
      )}
    </div>
  );
}

async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items].map((i) => (i as any).webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dt.files];
  const out: File[] = [];
  const walk = async (entry: any): Promise<void> => {
    if (entry.isFile) out.push(await new Promise<File>((res, rej) => entry.file(res, rej)));
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch: any[] = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

function UploadButtons({ onFiles }: { onFiles: (f: File[], s: UploadItem['source']) => void }) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const roll = useRef<HTMLInputElement>(null);
  const pick = (s: UploadItem['source']) => (e: React.ChangeEvent<HTMLInputElement>) => {
    onFiles([...(e.target.files ?? [])], s);
    e.target.value = '';
  };
  return (
    <div className="btn-row">
      <Button variant="primary" icon="upload" onClick={() => files.current?.click()}>
        Upload photos
      </Button>
      <Button icon="folder" onClick={() => folder.current?.click()}>
        Upload a folder
      </Button>
      <Button icon="camera" onClick={() => roll.current?.click()} className="hide-wide">
        From photo library
      </Button>
      <input ref={files} data-upload="files" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.heic,.heif,image/jpeg,image/png,image/webp,image/heic,image/heif" hidden onChange={pick('upload')} />
      <input ref={folder} type="file" multiple hidden {...({ webkitdirectory: '', directory: '' } as any)} onChange={pick('folder')} />
      <input ref={roll} type="file" multiple accept="image/*" hidden onChange={pick('camera-roll')} />
    </div>
  );
}

function Guidance() {
  const inv = useInvalidate();
  return (
    <section className="guidance" aria-labelledby="guidance-title">
      <div className="guidance-head">
        <h2 id="guidance-title" style={{ fontSize: 'var(--t-md)', fontWeight: 600 }}>
          What makes a good reference
        </h2>
        <button
          className="link-btn muted"
          onClick={async () => {
            await patch('/api/settings', { guidance_dismissed: true });
            inv(['bootstrap']);
          }}
        >
          Hide
        </button>
      </div>
      <ul className="small">
        <li>10–20 approved photos from the last 12 months, showing your current hair and beard.</li>
        <li>A mix of front, three-quarter and profile views; neutral and smiling; indoor and outdoor light.</li>
        <li>No filters, beauty mode, sunglasses or hats.</li>
        <li>Photo Studio picks which of your approved photos to use for each image; you don't have to.</li>
      </ul>
    </section>
  );
}

function UploadTile({ u, onRetry }: { u: UploadItem; onRetry: () => void }) {
  return (
    <div className="tile">
      <div className="tile-img" style={{ aspectRatio: '4/5', cursor: 'default' }}>
        <div className="placeholder">
          {u.state === 'error' ? (
            <span style={{ color: 'var(--rejected)' }}>Upload failed</span>
          ) : u.state === 'processing' ? (
            'Checking and saving…'
          ) : u.state === 'waiting' ? (
            'Waiting…'
          ) : (
            <span className="num">{Math.round(u.progress * 100)}%</span>
          )}
        </div>
        {u.state !== 'error' && (
          <div className={`progress-line ${u.state === 'processing' ? 'indeterminate' : ''}`}>
            <i style={{ width: `${u.progress * 100}%` }} />
          </div>
        )}
      </div>
      <div className="tile-name small">{u.name}</div>
      {u.state === 'error' && (
        <>
          <ErrorText>{u.error}</ErrorText>
          <button className="link-btn" onClick={onRetry} style={{ justifySelf: 'start' }}>
            Retry
          </button>
        </>
      )}
    </div>
  );
}

function PhotoTile({ p, selected, onSelect }: { p: Photo; selected: boolean; onSelect: () => void }) {
  return (
    <div className="tile">
      <button className={`tile-img ${selected ? 'selected' : ''}`} onClick={onSelect} aria-pressed={selected} aria-label={`${p.original_filename}, ${p.status}${p.active ? ', active' : ''}`}>
        <ImgBox src={p.thumb_url} alt="" ratio={4 / 5} />
      </button>
      <div className="tile-meta">
        <Status kind={p.status === 'uploaded' ? 'uploaded' : p.status}>{p.status === 'rejected' ? 'Not used' : undefined}</Status>
        {p.active && <Status kind="active" />}
      </div>
    </div>
  );
}

function PhotoPanel({ p, onClose, activeCount, people }: { p: Photo; onClose: () => void; activeCount: number; people: { id: string; name: string }[] }) {
  const inv = useInvalidate();
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [activeError, setActiveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nav = useNavigate();
  useEffect(() => {
    setError(null);
    setActiveError(null);
  }, [p.id]);

  const save = async (body: Record<string, unknown>, onErr = setError) => {
    onErr(null);
    try {
      const r = await patch<{ photo: Photo }>(`/api/photos/${p.id}`, body);
      qc.setQueryData<Photo[]>(['photos'], (s) => s?.map((x) => (x.id === p.id ? { ...x, ...r.photo } : x)));
      inv(['bootstrap']);
    } catch (e) {
      onErr(errMsg(e));
    }
  };

  return (
    <aside className="side-panel" aria-label="Photo details">
      <div className="side-head">
        <h2 title={p.original_filename}>{p.original_filename}</h2>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      <div className="side-body">
        <ZoomFrame src={p.preview_url} alt={`Preview of ${p.original_filename}`} ratio={p.width / p.height} />
        <dl className="kv">
          <dt>Size</dt>
          <dd>
            {p.width}×{p.height} · {bytes(p.bytes)} · {p.mime.replace('image/', '').toUpperCase()}
          </dd>
          <dt>Added</dt>
          <dd>{new Date(p.created_at).toLocaleString()}</dd>
          <dt>Status</dt>
          <dd>
            <Status kind={p.status} />
          </dd>
        </dl>
        {p.low_resolution && <p className="hint">This photo's short edge is under 1024 px, so engines get less facial detail from it.</p>}

        <div className="btn-row">
          {p.status !== 'approved' && (
            <Button variant="primary" icon="check" onClick={() => save({ status: 'approved' })}>
              Yes, use this photo
            </Button>
          )}
          {p.status !== 'rejected' && (
            <Button onClick={() => save({ status: 'rejected' })}>{p.status === 'approved' ? "Don't use it any more" : "No, don't use it"}</Button>
          )}
          {p.status === 'rejected' && <Button onClick={() => save({ status: 'uploaded' })}>Review again</Button>}
        </div>
        {error && <ErrorText>{error}</ErrorText>}

        <div style={{ display: 'grid', gap: 8 }}>
          <Toggle
            checked={p.active}
            disabled={p.status !== 'approved'}
            onChange={(v) => save({ active: v }, setActiveError)}
            label={<span>Use for making images <span className="muted num">· {activeCount}/{MAX_ACTIVE_PHOTOS}</span></span>}
            describedBy="active-help"
          />
          <div id="active-help" className="hint">
            {p.status !== 'approved' ? 'Approve this photo first. Only approved real photos are used.' : 'Photo Studio picks from these when it makes an image of you.'}
          </div>
          {activeError && (
            <ErrorText>
              <span>
                {activeError}{' '}
                <Link to="/library" onClick={() => setTimeout(() => document.querySelector<HTMLButtonElement>('[aria-label="Show"] button:last-child')?.click(), 0)}>
                  See active photos
                </Link>
              </span>
            </ErrorText>
          )}
        </div>

        {people.length > 1 && (
          <label className="field">
            <span className="small">Who is in this photo</span>
            <select className="input" value={p.person_id ?? SELF_PERSON_ID} onChange={(e) => save({ person_id: e.target.value })}>
              {people.map((x) => (
                <option key={x.id} value={x.id}>{x.id === SELF_PERSON_ID ? 'Me' : x.name}</option>
              ))}
            </select>
          </label>
        )}

        <div style={{ display: 'grid', gap: 8 }}>
          <div className="section-label">
            Tags <span className="xs">Used to choose the right photos for each shot, and to learn your face and body.</span>
          </div>
          <div className="chips">
            {PHOTO_TAGS.map((t) => {
              const on = p.tags.includes(t.id);
              return (
                <button key={t.id} className="chip" aria-pressed={on} onClick={() => save({ tags: on ? p.tags.filter((x) => x !== t.id) : [...p.tags, t.id] })}>
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <hr className="divider" />
        <div className="btn-row">
          <Button
            icon="download"
            onClick={async () => {
              try {
                openUrl((await get(`/api/photos/${p.id}/original`)).url);
              } catch (e) {
                toast({ message: errMsg(e), kind: 'error' });
              }
            }}
          >
            Download original
          </Button>
          <Button variant="danger" icon="trash" onClick={() => setConfirmDelete(true)}>
            Delete
          </Button>
        </div>
      </div>
      {confirmDelete && (
        <Confirm
          title="Delete this photo?"
          confirmLabel="Move to trash"
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await del(`/api/items/photo/${p.id}`);
            await inv(['photos'], ['bootstrap']);
            nav('/library');
            toast({ message: 'Photo moved to trash. It stays there for 30 days.' });
          }}
        >
          <p className="muted">It moves to the trash for 30 days, then the original file is removed permanently. Images already generated from it are kept.</p>
        </Confirm>
      )}
    </aside>
  );
}
