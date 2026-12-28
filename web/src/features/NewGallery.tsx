import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { STYLE_SUGGESTIONS } from '../../../shared/constants';
import { MAX_PHOTOS, planFromPrompt } from '../../../shared/promptPlan';
import { Button, ErrorText, Field, Icon, OnlyMe, errMsg } from '../components/ui';
import { onlyMeByDefault } from '../../../shared/looks';
import { ago, del, get, post, put } from '../lib/api';
import { useBootstrap, useEngines, useInvalidate, useLocalAi, usePeople } from '../lib/queries';

/**
 * New gallery, a page in the window: describe the photos you want and Photo Studio makes them. (Shots
 * can still be added or changed one by one inside the gallery.)
 */
export function NewGalleryPage() {
  const nav = useNavigate();
  return <PromptGallery onClose={() => nav('/')} />;
}

const ASPECT_LABEL = { portrait: 'Tall', landscape: 'Wide', square: 'Square' } as const;

function PromptGallery({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const inv = useInvalidate();
  const boot = useBootstrap();
  const engines = useEngines();
  const local = useLocalAi();
  const people = usePeople();
  // count: how many photos you chose; null means as many as the prompt asks for ("6 photos of me…"), or 1.
  // onlyMe: null until you change it, then it follows your prompt (unticked once it mentions other people).
  type Draft = { text: string; name: string; count: number | null; engineId: string; style: string | null; onlyMe?: boolean | null };
  const [d, setD] = useState<Draft | null>(null);
  // A prompt left unfinished last time is offered, never filled in by itself: a new gallery starts empty.
  const [saved, setSaved] = useState<{ draft: Draft; at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // What's typed in How many photos, so it can be cleared and retyped; it's tidied up when you leave the box.
  const [countText, setCountText] = useState<string | null>(null);

  // Only engines that can make images right now: the virtual model once it's built, and the ones set up.
  const learned = !!people.data?.find((p) => p.is_self)?.models.some((m) => m.in_use);
  const usable = (engines.data ?? []).filter((e) =>
    !e.config.enabled ? false : e.provider === 'local' ? local.data?.status === 'ready' && learned : e.keyConfigured,
  );
  const groups = [
    { label: 'On this PC (free)', items: usable.filter((e) => e.provider === 'local') },
    { label: 'Online (paid per image)', items: usable.filter((e) => e.provider !== 'local' && e.provider !== 'website') },
    { label: 'On a website (free, you make them there)', items: usable.filter((e) => e.provider === 'website') },
  ].filter((g) => g.items.length);
  const preferred =
    usable.find((e) => e.provider === 'local')?.id ?? usable.find((e) => e.id === boot.data?.settings.default_engine)?.id ?? usable[0]?.id ?? '';
  const paidMissing = !usable.some((e) => e.provider !== 'local' && e.provider !== 'website' && e.provider !== 'stub');

  useEffect(() => {
    get('/api/drafts/new-gallery-prompt')
      .catch(() => ({ data: null, updated_at: null }))
      .then((r) => {
        const blank: Draft = { text: '', name: '', count: null, engineId: '', style: null };
        setD(blank);
        // Drafts from before the count was read from the prompt saved 1 when nothing was chosen.
        if (r.data?.text?.trim()) setSaved({ draft: { ...blank, ...r.data, count: r.data.count > 1 ? r.data.count : null }, at: r.updated_at });
      });
  }, []);
  const carryOn = () => {
    setD(saved!.draft);
    setSaved(null);
  };
  const discard = () => {
    setSaved(null);
    void put('/api/drafts/new-gallery-prompt', { data: null }).catch(() => {});
  };
  const change = (patch: Partial<Draft>) => {
    // Starting something new replaces the unfinished prompt.
    if (patch.text?.trim()) setSaved(null);
    setD((cur) => {
      const next = { ...cur!, ...patch };
      clearTimeout(timer.current);
      timer.current = setTimeout(() => put('/api/drafts/new-gallery-prompt', { data: next }).catch(() => {}), 500);
      return next;
    });
  };

  const engineId = d?.engineId && usable.some((e) => e.id === d.engineId) ? d.engineId : preferred;
  const engine = usable.find((e) => e.id === engineId);
  const free = engine?.provider === 'local' || engine?.provider === 'website';
  const plan = useMemo(() => (d?.text.trim() ? planFromPrompt(d.text, d.count) : null), [d?.text, d?.count]);
  const n = plan?.shots.length ?? 0;
  const onlyMe = d?.onlyMe ?? onlyMeByDefault(d?.text ?? '');

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      clearTimeout(timer.current);
      const r = await post('/api/galleries/from-prompt', { text: d!.text, name: d!.name, count: d!.count ?? undefined, engineId, style: d!.style, onlyMe });
      await put('/api/drafts/new-gallery-prompt', { data: null }).catch(() => {});
      await inv(['galleries'], ['bootstrap'], ['overview'], ['prompt-history']);
      nav(`/galleries/${r.gallery.id}?make=1`, { replace: true });
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  const actions = (
    <div className="new-gallery-actions">
      <span className="small muted num">{n ? `${n} photo${n === 1 ? '' : 's'} · ${free ? 'free' : 'cost shown before anything is sent'}` : 'Describe the photos to make'}</span>
      <div className="btn-row">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon="image" busy={busy} disabled={!n || !engine} onClick={create}>
          Make images
        </Button>
      </div>
    </div>
  );

  return (
    <section className="page new-gallery-page" aria-labelledby="new-gallery-title">
      <div className="page-head">
        <div>
          <h1 id="new-gallery-title" className="page-title">New gallery</h1>
          <p className="page-sub">Describe the photos you want, in your own words. Photo Studio makes them.</p>
        </div>
        {d && actions}
      </div>
      {!d ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="new-gallery">
          <div className="new-gallery-main">
            {saved && !d.text.trim() && (
              <section className="draft-offer" aria-label="Unfinished prompt">
                <div>
                  <div className="small"><b>You didn't finish a prompt</b>{saved.at ? ` (${ago(saved.at)})` : ''}</div>
                  <div className="small muted draft-offer-text">“{saved.draft.text.trim().slice(0, 160)}{saved.draft.text.trim().length > 160 ? '…' : ''}”</div>
                </div>
                <div className="btn-row">
                  <Button size="small" onClick={carryOn}>Carry on with it</Button>
                  <Button size="small" variant="quiet" onClick={discard}>Discard</Button>
                </div>
              </section>
            )}
            <div className="prompt-field">
            <PastPrompts
              onPick={(p) => {
                setSaved(null);
                change({ text: p.text, style: p.style && STYLE_SUGGESTIONS.some((x) => x.id === p.style) ? p.style : null });
              }}
            />
            <Field label="What photos do you want?" htmlFor="g-text" hint="A numbered list makes one photo per item. Each item can say tall, wide or square, and “no people”.">
              <textarea
                id="g-text"
               
                className="textarea new-gallery-text"
                autoFocus
                value={d.text}
                placeholder={'Photos of me for my coaching website: natural light, real places, plain clothes…\n\n1. about-portrait (tall): me from the chest up, smiling…\n2. texture-water (wide): no people. Calm water at dusk…'}
                onChange={(e) => change({ text: e.target.value })}
              />
            </Field>
            </div>
            {plan && plan.fromList && (
              <section aria-label="Photos in this gallery" className="field">
                <span className="label">{n} photos, in this order</span>
                <ol className="plan-list">
                  {plan.shots.map((s, i) => (
                    <li key={i}>
                      <span className="plan-name">{s.name}</span>
                      <span className="plan-tags xs muted">{ASPECT_LABEL[s.aspect]}{s.kind === 'no_person' ? ' · no people' : ''}</span>
                      <span className="plan-prompt small muted">{s.prompt}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {plan && plan.dropped.length > 0 && (
              <p className="xs muted">Left out, as they're instructions rather than part of the picture: “{plan.dropped.join(' ')}”</p>
            )}
          </div>
          <div className="new-gallery-side">
            <Field label="Name" htmlFor="g-pname">
              <input id="g-pname" className="input" maxLength={120} value={d.name} placeholder={plan?.name ?? 'Named from what you write'} onChange={(e) => change({ name: e.target.value })} />
            </Field>
            <OnlyMe checked={onlyMe} onChange={(v) => change({ onlyMe: v })} />
            <Field label="Made with" htmlFor="g-engine" hint={paidMissing ? 'Add an API key in Settings to make them online too.' : undefined}>
              <select id="g-engine" className="select" value={engineId} onChange={(e) => change({ engineId: e.target.value })}>
                {groups.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.items.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </Field>
            {plan && !plan.fromList && (
              <Field
                label="How many photos"
                htmlFor="g-count"
                hint={`Any number from 1 to ${MAX_PHOTOS}. ${d.count === null && plan.asked ? 'As your prompt says now. ' : ''}Each one is a fresh take on what you wrote.`}
              >
                <input
                  id="g-count"
                  className="input num"
                  type="text"
                  inputMode="numeric"
                  value={countText ?? String(d.count ?? plan.shots.length)}
                  style={{ maxWidth: 120 }}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^0-9]/g, '');
                    setCountText(v);
                    const k = Number(v);
                    if (v && k >= 1) change({ count: Math.min(MAX_PHOTOS, k) });
                  }}
                  onBlur={() => {
                    // Empty goes back to what the prompt asks for; past the most there can be, to the most.
                    if (!countText) change({ count: null });
                    setCountText(null);
                  }}
                />
              </Field>
            )}
            <div className="field">
              <span className="label">Style (optional)</span>
              <div className="style-options">
                {STYLE_SUGGESTIONS.map((s) => (
                  <button key={s.id} type="button" className="style-option" aria-pressed={d.style === s.id} title={s.text.slice(s.label.length + 2)} onClick={() => change({ style: d.style === s.id ? null : s.id })}>
                    <span className="style-label">{s.label}</span>
                  </button>
                ))}
              </div>
              <div className="hint">Goes with every photo. Choose it again to remove it.</div>
            </div>
            {!usable.length && <ErrorText>Nothing can make images yet. Add an API key in Settings → API keys, or build your virtual model in Settings → Virtual model.</ErrorText>}
            {error && <ErrorText>{error}</ErrorText>}
          </div>
        </div>
      )}
    </section>
  );
}

interface PastPrompt {
  id: string;
  text: string;
  style: string | null;
  gallery_name: string;
  used_count: number;
  last_used_at: string;
}

/** "Past prompts": every prompt a gallery was made from, newest first. Picking one puts it in the box. */
function PastPrompts({ onPick }: { onPick: (p: PastPrompt) => void }) {
  const q = useQuery({ queryKey: ['prompt-history'], queryFn: () => get<{ prompts: PastPrompt[] }>('/api/prompt-history') });
  const inv = useInvalidate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const list = q.data?.prompts ?? [];
  if (!list.length) return null;
  return (
    <div className="past-prompts" ref={ref}>
      <button type="button" className="past-prompts-btn small" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
        Past prompts <span className="num muted">({list.length})</span>
        <Icon name="chevron" size={14} />
      </button>
      {open && (
        <ul className="past-prompts-menu" aria-label="Past prompts">
          {list.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="past-prompt"
                onClick={() => {
                  onPick(p);
                  setOpen(false);
                }}
              >
                <span className="past-prompt-text small">{p.text.trim().replace(/\s+/g, ' ').slice(0, 220)}</span>
                <span className="xs muted">
                  {p.gallery_name ? `${p.gallery_name} · ` : ''}
                  {ago(p.last_used_at)}
                  {p.used_count > 1 ? ` · used ${p.used_count} times` : ''}
                </span>
              </button>
              <button
                type="button"
                className="btn quiet icon-btn small past-prompt-remove"
                aria-label="Remove from past prompts"
                title="Remove from past prompts"
                onClick={async () => {
                  await del(`/api/prompt-history/${p.id}`).catch(() => {});
                  await inv(['prompt-history']);
                }}
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
