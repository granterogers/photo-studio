import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DEFAULT_SHOT_LIST, STYLE_SUGGESTIONS, applyStyle, currentStyle } from '../../../shared/constants';
import { Button, Dialog, ErrorText, Field, errMsg } from '../components/ui';
import { get, post, put } from '../lib/api';
import { useGalleries, useInvalidate } from '../lib/queries';

interface Draft {
  name: string;
  template: string; // 'default' | 'empty' | galleryId
  prompt: string;
  templatePrompt: string;
}

export function NewGalleryDialog({ onClose }: { onClose: () => void }) {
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
