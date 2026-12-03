import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DEFAULT_SHOT_LIST, STYLE_SUGGESTIONS, applyStyle, currentStyle } from '../../../shared/constants';
import { MAX_PHOTOS, planFromPrompt } from '../../../shared/promptPlan';
import { Button, Dialog, ErrorText, Field, Segmented, errMsg } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useBootstrap, useEngines, useGalleries, useInvalidate, useLocalAi, usePeople } from '../lib/queries';

type Mode = 'prompt' | 'shots';

/** New gallery: from one pasted prompt (the usual way), or shot by shot from a template. */
export function NewGalleryDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<Mode>('prompt');
  const switcher = (
    <Segmented
      label="How to start"
      value={mode}
      onChange={setMode}
      options={[
        { id: 'prompt', label: 'From a prompt' },
        { id: 'shots', label: 'Shot by shot' },
      ]}
    />
  );
  return mode === 'prompt' ? <PromptGalleryDialog onClose={onClose} switcher={switcher} /> : <ShotListDialog onClose={onClose} switcher={switcher} />;
}

const ASPECT_LABEL = { portrait: 'Tall', landscape: 'Wide', square: 'Square' } as const;

function PromptGalleryDialog({ onClose, switcher }: { onClose: () => void; switcher: React.ReactNode }) {
  const nav = useNavigate();
  const inv = useInvalidate();
  const boot = useBootstrap();
  const engines = useEngines();
  const local = useLocalAi();
  const people = usePeople();
  const [d, setD] = useState<{ text: string; name: string; count: number; engineId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const enabled = (engines.data ?? []).filter((e) => e.config.enabled);
  const learned = people.data?.find((p) => p.is_self)?.models.some((m) => m.in_use);
  const preferred =
    enabled.find((e) => e.provider === 'local' && local.data?.status === 'ready' && learned)?.id ?? boot.data?.settings.default_engine ?? enabled[0]?.id ?? '';

  useEffect(() => {
    get('/api/drafts/new-gallery-prompt')
      .catch(() => ({ data: null }))
      .then((r) => setD({ text: '', name: '', count: 1, engineId: '', ...(r.data ?? {}) }));
  }, []);
  const change = (patch: Partial<NonNullable<typeof d>>) =>
    setD((cur) => {
      const next = { ...cur!, ...patch };
      clearTimeout(timer.current);
      timer.current = setTimeout(() => put('/api/drafts/new-gallery-prompt', { data: next }).catch(() => {}), 500);
      return next;
    });

  const engineId = d?.engineId && enabled.some((e) => e.id === d.engineId) ? d.engineId : preferred;
  const engine = enabled.find((e) => e.id === engineId);
  const free = engine?.provider === 'local';
  const plan = useMemo(() => (d?.text.trim() ? planFromPrompt(d.text, d.count) : null), [d?.text, d?.count]);
  const n = plan?.shots.length ?? 0;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      clearTimeout(timer.current);
      const r = await post('/api/galleries/from-prompt', { text: d!.text, name: d!.name, count: d!.count, engineId });
      await put('/api/drafts/new-gallery-prompt', { data: null }).catch(() => {});
      await inv(['galleries'], ['bootstrap']);
      onClose();
      nav(`/galleries/${r.gallery.id}?make=1`);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="New gallery"
      onClose={onClose}
      footer={
        <>
          <span className="small muted num">{n ? `${n} photo${n === 1 ? '' : 's'} · ${free ? 'free' : 'cost shown before anything is sent'}` : ' '}</span>
          <div className="btn-row">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" busy={busy} disabled={!n || !engine} onClick={create}>
              {n ? `Create and make ${n} photo${n === 1 ? '' : 's'}` : 'Create'}
            </Button>
          </div>
        </>
      }
    >
      {switcher}
      {!d ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <Field label="Prompt" htmlFor="g-text" hint="Describe the photos you want. A numbered list makes one photo per item; name, shape (tall, wide, square) and “no people” are read from each item.">
            <textarea
              id="g-text"
              className="textarea"
              rows={10}
              value={d.text}
              placeholder={'Photos of me for my coaching website: natural light, real places, plain clothes…\n\n1. about-portrait (tall): me from the chest up, smiling…\n2. texture-water (wide): no people. Calm water at dusk…'}
              onChange={(e) => change({ text: e.target.value })}
            />
          </Field>
          <div className="row-2">
            <Field label="Gallery name" htmlFor="g-pname">
              <input id="g-pname" className="input" maxLength={120} value={d.name} placeholder={plan?.name ?? 'Named from the prompt'} onChange={(e) => change({ name: e.target.value })} />
            </Field>
            <Field label="Engine" htmlFor="g-engine">
              <select id="g-engine" className="select" value={engineId} onChange={(e) => change({ engineId: e.target.value })}>
                {enabled.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.label}
                    {e.provider === 'local' || e.provider === 'stub' ? '' : e.provider === 'website' ? ' (free)' : e.keyConfigured ? ' (paid per image)' : ' (no key)'}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {plan && !plan.fromList && (
            <Field label="How many photos" htmlFor="g-count" hint="Each one is a fresh take on the prompt.">
              <input id="g-count" className="input num" type="number" min={1} max={MAX_PHOTOS} value={d.count} style={{ maxWidth: 120 }} onChange={(e) => change({ count: Math.max(1, Math.min(MAX_PHOTOS, Number(e.target.value) || 1)) })} />
            </Field>
          )}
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
          {engine && !free && !engine.keyConfigured && <ErrorText>{engine.label} has no API key yet. Add it in Settings → API keys, or choose another engine.</ErrorText>}
          {error && <ErrorText>{error}</ErrorText>}
        </>
      )}
    </Dialog>
  );
}

interface Draft {
  name: string;
  template: string; // 'default' | 'empty' | galleryId
  prompt: string;
  templatePrompt: string;
}

function ShotListDialog({ onClose, switcher }: { onClose: () => void; switcher: React.ReactNode }) {
  const galleries = useGalleries();
  const nav = useNavigate();
  const inv = useInvalidate();
  const [d, setD] = useState<Draft | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<string | null>(null);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Load the server-side draft (it follows you across devices), else the default template.
  useEffect(() => {
    (async () => {
      const draft = await get('/api/drafts/new-gallery').catch(() => ({ data: null }));
      if (draft.data?.prompt !== undefined) return setD(draft.data);
      const t = await get('/api/gallery-template?template=default');
      setD({ name: '', template: 'default', prompt: t.prompt, templatePrompt: t.prompt });
    })();
  }, []);

  const change = (patch: Partial<Draft>) => {
    setD((cur) => {
      const next = { ...cur!, ...patch };
      clearTimeout(timer.current);
      setSaved('saving');
      timer.current = setTimeout(async () => {
        await put('/api/drafts/new-gallery', { data: next }).catch(() => {});
        setSaved('saved');
      }, 500);
      return next;
    });
  };

  const loadTemplate = async (template: string) => {
    const t = await get(`/api/gallery-template?template=${encodeURIComponent(template)}`);
    change({ template, prompt: t.prompt, templatePrompt: t.prompt });
    setPendingTemplate(null);
  };

  const edited = d && d.prompt !== d.templatePrompt;
  const style = d ? currentStyle(d.prompt) : null;
  const templateCount =
    d?.template === 'default' ? DEFAULT_SHOT_LIST.length : d?.template === 'empty' ? 0 : galleries.data?.find((g) => g.id === d?.template)?.shot_count ?? 0;

  return (
    <Dialog
      title="New gallery"
      onClose={onClose}
      footer={
        <>
          <span className="small muted" aria-live="polite">
            {saved === 'saving' ? 'Saving draft…' : saved === 'saved' ? 'Draft saved' : ' '}
          </span>
          <div className="btn-row">
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              busy={busy}
              disabled={!d}
              onClick={async () => {
                if (!d!.name.trim()) {
                  setNameError('Give the gallery a name.');
                  return;
                }
                setBusy(true);
                setError(null);
                try {
                  clearTimeout(timer.current);
                  const r = await post('/api/galleries', { name: d!.name, prompt: d!.prompt, template: d!.template });
                  await inv(['galleries'], ['bootstrap']);
                  onClose();
                  nav(`/galleries/${r.gallery.id}`);
                } catch (e) {
                  setError(errMsg(e));
                  setBusy(false);
                }
              }}
            >
              Create gallery
            </Button>
          </div>
        </>
      }
    >
      {switcher}
      {!d ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <Field label="Name" htmlFor="g-name" error={nameError}>
            <input
              id="g-name"
              className="input"
              value={d.name}
              placeholder="Website — Spring"
              maxLength={120}
              onChange={(e) => {
                setNameError(null);
                change({ name: e.target.value });
              }}
            />
          </Field>

          <div className="field">
            <span className="label" id="start-label">
              Start from
            </span>
            <div className="segmented" role="radiogroup" aria-labelledby="start-label">
              {[
                { id: 'default', label: 'Website shot list' },
                { id: 'empty', label: 'Empty gallery' },
              ].map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={d.template === o.id}
                  onClick={() => (d.template === o.id ? null : edited ? setPendingTemplate(o.id) : loadTemplate(o.id))}
                >
                  {o.label}
                </button>
              ))}
              {(galleries.data?.length ?? 0) > 0 && (
                <select
                  className="select"
                  aria-label="Copy an existing gallery"
                  style={{ height: 30, minHeight: 30, width: 'auto', padding: '0 28px 0 10px', background: d.template.length > 10 ? 'var(--raised)' : 'transparent', border: 0 }}
                  value={d.template.length > 10 ? d.template : ''}
                  onChange={(e) => e.target.value && (edited ? setPendingTemplate(e.target.value) : loadTemplate(e.target.value))}
                >
                  <option value="">Copy a gallery…</option>
                  {galleries.data!.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="hint num">
              {d.template === 'empty'
                ? 'No shots yet; add them after creating the gallery.'
                : d.template === 'default'
                  ? `${templateCount} shots: homepage, coaching, movement, breathwork, meditation, coastal walk, about page and one with no person.`
                  : `${templateCount} shots copied as fresh shots with no history.`}
            </div>
          </div>

          {pendingTemplate && (
            <div className="inline-confirm" role="alertdialog" aria-label="Replace edited prompt">
              <span>You've edited the prompt. Replace your edits with the template's prompt?</span>
              <div className="btn-row">
                <Button size="small" onClick={() => setPendingTemplate(null)}>
                  Keep my edits
                </Button>
                <Button size="small" variant="primary" onClick={() => loadTemplate(pendingTemplate)}>
                  Replace
                </Button>
              </div>
            </div>
          )}

          <div className="field">
            <div className="section-label">
              <label htmlFor="g-prompt">Gallery prompt</label>
              <button className="link-btn" onClick={() => (edited ? setPendingTemplate(d.template) : loadTemplate(d.template))}>
                Reload template prompt
              </button>
            </div>
            <textarea id="g-prompt" className="textarea" rows={7} value={d.prompt} onChange={(e) => change({ prompt: e.target.value })} />
            <div className="hint">Sent with every shot in this gallery, after the likeness instruction.</div>
          </div>

          <div className="field">
            <span className="label">Style suggestions</span>
            <div className="style-options">
              {STYLE_SUGGESTIONS.map((s) => (
                <button
                  key={s.id}
                  className="style-option"
                  aria-pressed={style === s.id}
                  onClick={() => change({ prompt: applyStyle(d.prompt, style === s.id ? null : s.text) })}
                >
                  <span className="style-label">{s.label}</span>
                  <span className="style-text">Adds: “{s.text.slice(s.label.length + 2)}”</span>
                </button>
              ))}
            </div>
            <div className="hint">Choosing another suggestion replaces the first; your other edits stay. Choose it again to remove it.</div>
          </div>
          {error && <ErrorText>{error}</ErrorText>}
        </>
      )}
    </Dialog>
  );
}
