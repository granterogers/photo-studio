import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ZoomFrame } from '../components/ZoomFrame';
import { Button, Confirm, ErrorText, IconButton, ImgBox, errMsg, useToast } from '../components/ui';
import { ago, bytes, del, downloadTicket, get, money, openUrl, post } from '../lib/api';
import { useEngines, useGalleries, useInvalidate } from '../lib/queries';

export interface FinishedImage {
  id: string;
  candidate_id: string;
  gallery_id: string;
  gallery_name: string;
  shot_id: string;
  shot_name: string;
  engine_id: string;
  model_id: string;
  version: number;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  sha256: string;
  filename: string;
  cost_usd: number;
  public_url: string | null;
  published_at: string | null;
  created_at: string;
  url: string;
}

export function FinishedPage() {
  const { finishedId } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const galleries = useGalleries();
  const engines = useEngines();
  const filters = { galleryId: params.get('gallery') ?? '', engineId: params.get('engine') ?? '', from: params.get('from') ?? '', to: params.get('to') ?? '' };
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const list = useQuery({ queryKey: ['finished', qs], queryFn: async () => (await get<{ images: FinishedImage[] }>(`/api/finished${qs ? `?${qs}` : ''}`)).images });
  const images = list.data ?? [];
  const selected = images.find((i) => i.id === finishedId);
  const groups = useMemo(() => {
    const m = new Map<string, { id: string; name: string; items: FinishedImage[] }>();
    for (const i of images) {
      if (!m.has(i.gallery_id)) m.set(i.gallery_id, { id: i.gallery_id, name: i.gallery_name, items: [] });
      m.get(i.gallery_id)!.items.push(i);
    }
    return [...m.values()];
  }, [images]);
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };
  const filtered = !!qs;
  const label = (id: string) => engines.data?.find((e) => e.id === id)?.label ?? id;

  return (
    <div className={`split ${selected ? 'with-panel' : ''}`}>
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="page-title">Finished</h1>
            <p className="page-sub num">{list.data ? `${images.length} approved image${images.length === 1 ? '' : 's'}${filtered ? ' match' : ''}` : ' '} · originals, never re-encoded</p>
          </div>
          <div className="btn-row">
            <Button icon="download" disabled={!images.length} onClick={() => downloadTicket({ kind: 'all' })}>Download all</Button>
          </div>
        </div>

        <div className="toolbar" role="search" aria-label="Filter finished images">
          <select className="select" aria-label="Gallery" value={filters.galleryId} onChange={(e) => set('gallery', e.target.value)} style={{ width: 'auto' }}>
            <option value="">All galleries</option>
            {galleries.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select className="select" aria-label="Engine" value={filters.engineId} onChange={(e) => set('engine', e.target.value)} style={{ width: 'auto' }}>
            <option value="">All engines</option>
            {engines.data?.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
          <label className="small muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            From <input type="date" className="input" value={filters.from} onChange={(e) => set('from', e.target.value)} style={{ width: 'auto' }} />
          </label>
          <label className="small muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            To <input type="date" className="input" value={filters.to} onChange={(e) => set('to', e.target.value)} style={{ width: 'auto' }} />
          </label>
          {filtered && <button className="link-btn small" onClick={() => setParams({}, { replace: true })}>Clear filters</button>}
        </div>

        {list.isLoading && <div className="grid">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '2/3' }} />)}</div>}
        {list.isError && <ErrorText>{errMsg(list.error)}</ErrorText>}
        {list.isSuccess && images.length === 0 && (
          <div className="empty">
            <h2>{filtered ? 'Nothing matches these filters' : 'Approved images land here'}</h2>
            <p className="muted">
              {filtered
                ? 'Try another gallery, engine or date range.'
                : 'When a generated image really looks like you, choose Approve likeness in the loupe. The exact file is copied here, ready to download or publish.'}
            </p>
            {!filtered && <Link to="/library">Start from your core photos</Link>}
          </div>
        )}

        {groups.map((g) => (
          <section key={g.id} style={{ marginBottom: 36 }} aria-labelledby={`fg-${g.id}`}>
            <div className="section-head">
              <h2 id={`fg-${g.id}`} className="section-title">
                <Link to={`/galleries/${g.id}`} style={{ color: 'inherit' }}>{g.name}</Link> <span className="muted num" style={{ fontWeight: 400 }}>{g.items.length}</span>
              </h2>
              <Button size="small" variant="quiet" icon="download" onClick={() => downloadTicket({ kind: 'gallery', galleryId: g.id })}>Download gallery</Button>
            </div>
            <div className="grid">
              {g.items.map((i) => (
                <Link key={i.id} to={`/finished/${i.id}${qs ? `?${qs}` : ''}`} className="tile" style={{ color: 'inherit', textDecoration: 'none' }} aria-current={i.id === finishedId ? 'true' : undefined}>
                  <ImgBox src={i.url} alt={`${i.shot_name}, version ${i.version}`} ratio={i.width / i.height} className={i.id === finishedId ? 'selected' : ''}>
                    {i.published_at && <span className="badge-public"><span aria-hidden>●</span> Public</span>}
                  </ImgBox>
                  <div className="tile-meta"><span className="tile-name">{i.shot_name}</span><span className="xs muted num">v{i.version}</span></div>
                  <div className="tile-sub"><span>{label(i.engine_id)}</span><span className="num">{ago(i.created_at)}</span></div>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
      {selected && <FinishedPanel image={selected} engineLabel={label(selected.engine_id)} onClose={() => nav(`/finished${qs ? `?${qs}` : ''}`)} />}
    </div>
  );
}

function FinishedPanel({ image: i, engineLabel, onClose }: { image: FinishedImage; engineLabel: string; onClose: () => void }) {
  const inv = useInvalidate();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'publish' | 'delete' | null>(null);
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ message: `${what} copied.` });
    } catch {
      setError("Couldn't reach the clipboard. Select the link below and copy it.");
    }
  };
  return (
    <aside className="side-panel" aria-label="Finished image">
      <div className="side-head">
        <h2>{i.shot_name} · v{i.version}</h2>
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      <div className="side-body">
        <ZoomFrame src={i.url} alt={`${i.shot_name}, version ${i.version}`} ratio={i.width / i.height} />
        <div className="btn-row">
          <Button variant="primary" icon="download" onClick={async () => {
            try { openUrl((await get<{ url: string }>(`/api/finished/${i.id}/download`)).url); } catch (e) { setError(errMsg(e)); }
          }}>Download</Button>
          <Button icon="link" onClick={async () => {
            try {
              const r = await post<{ url: string; expiresAt: string }>(`/api/finished/${i.id}/link`, { days: 7 });
              setLink(r);
              await copy(r.url, 'Private link (works for 7 days)');
            } catch (e) { setError(errMsg(e)); }
          }}>Copy link</Button>
          <Link className="btn quiet" to={`/review/${i.candidate_id}`}>Open in loupe</Link>
        </div>
        {link && (
          <div className="hint">
            Private link, expires {new Date(link.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.
            <input className="input" readOnly value={link.url} onFocus={(e) => e.target.select()} style={{ marginTop: 6 }} aria-label="Private link" />
          </div>
        )}
        {error && <ErrorText>{error}</ErrorText>}

        <dl className="kv">
          <dt>File name</dt><dd>{i.filename}</dd>
          <dt>Gallery</dt><dd>{i.gallery_name}</dd>
          <dt>Engine</dt><dd>{engineLabel} · {i.model_id}</dd>
          <dt>Size</dt><dd>{i.width} × {i.height} · {bytes(i.bytes)}</dd>
          <dt>Cost</dt><dd>{money(i.cost_usd)}</dd>
          <dt>Approved</dt><dd>{new Date(i.created_at).toLocaleString()}</dd>
          <dt>SHA-256</dt><dd className="xs" title={i.sha256}>{i.sha256.slice(0, 16)}…</dd>
        </dl>

        <div className="card" style={{ background: 'var(--surround)' }}>
          <div className="card-head">
            <h3 style={{ fontSize: 'var(--t-md)' }}>Website</h3>
            <span className={`small ${i.published_at ? '' : 'muted'}`}>{i.published_at ? <strong style={{ color: 'var(--pending)' }}>Public</strong> : 'Private'}</span>
          </div>
          {i.published_at && i.public_url ? (
            <>
              <p className="small muted">Anyone with this address can see the image. Unpublish to make it private again.</p>
              <input className="input" readOnly value={i.public_url} onFocus={(e) => e.target.select()} aria-label="Public address" />
              <div className="btn-row">
                <Button size="small" onClick={() => copy(i.public_url!, 'Public address')}>Copy public address</Button>
                <Button size="small" variant="quiet" onClick={async () => {
                  try { await del(`/api/finished/${i.id}/publish`); await inv(['finished']); toast({ message: 'Unpublished. The public copy is gone.' }); } catch (e) { setError(errMsg(e)); }
                }}>Unpublish</Button>
              </div>
            </>
          ) : (
            <>
              <p className="small muted">Only you can see this image. Publishing copies the exact file to a public address for your website.</p>
              <div className="btn-row"><Button size="small" icon="globe" onClick={() => setConfirm('publish')}>Publish for website</Button></div>
            </>
          )}
        </div>

        <hr className="divider" />
        <div className="btn-row">
          <Button variant="quiet" className="danger" icon="trash" onClick={() => setConfirm('delete')}>Delete</Button>
        </div>
      </div>
      {confirm === 'publish' && (
        <Confirm title="Make this image public?" confirmLabel="Publish for website" onClose={() => setConfirm(null)} onConfirm={async () => {
          await post(`/api/finished/${i.id}/publish`);
          await inv(['finished']);
        }}>
          <p className="muted">A copy of <strong>{i.filename}</strong> goes to a public address anyone can open. You can unpublish at any time.</p>
        </Confirm>
      )}
      {confirm === 'delete' && (
        <Confirm title="Delete this finished image?" confirmLabel="Move to trash" danger onClose={() => setConfirm(null)} onConfirm={async () => {
          await del(`/api/items/finished/${i.id}`);
          await inv(['finished'], ['bootstrap']);
          onClose();
          toast({ message: 'Moved to trash. Restore it from Settings within 30 days.' });
        }}>
          <p className="muted">It moves to the trash for 30 days, then is deleted for good. {i.published_at ? 'Unpublish it first.' : ''}</p>
        </Confirm>
      )}
    </aside>
  );
}
