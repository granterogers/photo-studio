import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { STYLE_SUGGESTIONS, applyStyle, currentStyle } from '../../../shared/constants';
import { Button, Dialog, ErrorText, Icon, OnlyMe, Segmented, errMsg } from '../components/ui';
import { onlyMeByDefault } from '../../../shared/looks';
import { get, post, put } from '../lib/api';
import { useInvalidate } from '../lib/queries';

type RefPhoto = {
  id: string;
  thumb_url: string | null;
  original_filename: string;
  uses: number;
  excluded: boolean;
};

/**
 * Update a whole gallery: change its prompt (Prompt) and choose which of your photos it's made from
 * (Reference photos), then remake every photo from that. Saving alone changes nothing that's made.
 */
export function UpdateGallery({
  gallery,
  photoCount,
  onClose,
  onRemake,
}: {
  gallery: { id: string; prompt: string; source_prompt?: string | null; only_me?: boolean | null };
  photoCount: number;
  onClose: () => void;
  onRemake: () => Promise<void>;
}) {
  const inv = useInvalidate();
  const [tab, setTab] = useState<'prompt' | 'photos'>('prompt');
  const fromPrompt = !!gallery.source_prompt;
  const original = gallery.source_prompt || gallery.prompt;
  const [text, setText] = useState(original);
  // A gallery made from a prompt keeps its style apart from what you wrote; any other has it in the text.
  const styleBefore = currentStyle(gallery.prompt);
  const [style, setStyle] = useState<string | null>(styleBefore);
  // "Only me in the photos": as saved, or (galleries from before it) from your words.
  const onlyMeBefore = gallery.only_me ?? onlyMeByDefault(original);
  const [onlyMe, setOnlyMe] = useState(onlyMeBefore);
  const shownStyle = fromPrompt ? style : currentStyle(text);
  const pickStyle = (id: string) => {
    const next = shownStyle === id ? null : id;
    if (fromPrompt) setStyle(next);
    else setText(applyStyle(text, STYLE_SUGGESTIONS.find((x) => x.id === next)?.text ?? null));
  };
  const refs = useQuery({
    queryKey: ['gallery-refs', gallery.id],
    queryFn: () => get<{ photos: RefPhoto[]; portraitCount: number }>(`/api/galleries/${gallery.id}/references`),
  });
  const [excluded, setExcluded] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (refs.data && !excluded) setExcluded(new Set(refs.data.photos.filter((p) => p.excluded).map((p) => p.id)));
  }, [refs.data]);
  const [busy, setBusy] = useState<'save' | 'remake' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const photos = refs.data?.photos ?? [];
  const before = new Set(photos.filter((p) => p.excluded).map((p) => p.id));
  const refsChanged = !!excluded && (excluded.size !== before.size || [...excluded].some((id) => !before.has(id)));
  const promptChanged = text.trim() !== original.trim() || (fromPrompt && style !== styleBefore) || onlyMe !== onlyMeBefore;
  const ticked = photos.filter((p) => !excluded?.has(p.id)).length;

  const toggle = (id: string) => {
    const next = new Set(excluded ?? []);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExcluded(next);
  };

  const save = async (remake: boolean) => {
    setBusy(remake ? 'remake' : 'save');
    setError(null);
    try {
      // Remaking every photo of a gallery made from a prompt reads the prompt again, changed or not, so each
      // photo gets what the current version makes of it.
      // Remaking also saves the tick box, so the gallery keeps it.
      if (promptChanged || remake) await post(`/api/galleries/${gallery.id}/reprompt`, { text, style, onlyMe });
      if (refsChanged)
        await put(`/api/galleries/${gallery.id}/references`, {
          excluded: [...excluded!],
        });
      await inv(['gallery', gallery.id], ['gallery-refs', gallery.id], ['prompt-history'], ['galleries']);
      if (remake) await onRemake();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(null);
  };

  return (
    <Dialog
      title="Update gallery"
      size="large"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <div className="btn-row">
            <Button busy={busy === 'save'} disabled={!!busy || (!promptChanged && !refsChanged)} onClick={() => save(false)}>
              Save only
            </Button>
            <Button variant="primary" icon="retry" busy={busy === 'remake'} disabled={!!busy || !text.trim()} onClick={() => save(true)}>
              Save and remake all photos
            </Button>
          </div>
        </>
      }
    >
      <div className="update-gallery">
        <div>
          <Segmented
            label="Update"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'prompt', label: 'Prompt' },
              {
                id: 'photos',
                label: 'Reference photos',
                count: photos.length ? ticked : undefined,
              },
            ]}
          />
        </div>

        {tab === 'prompt' ? (
          <div>
            <label htmlFor="update-prompt" className="label">
              {fromPrompt ? 'Your prompt for this gallery' : 'Gallery prompt'}
            </label>
            <textarea id="update-prompt" className="textarea" rows={12} value={text} onChange={(e) => setText(e.target.value)} />
            <OnlyMe checked={onlyMe} onChange={setOnlyMe} />
            <div className="chips" style={{ marginTop: 8 }}>
              {STYLE_SUGGESTIONS.map((x) => (
                <button key={x.id} type="button" className="chip" aria-pressed={shownStyle === x.id} title={`Adds: ${x.text}`} onClick={() => pickStyle(x.id)}>
                  {x.label}
                </button>
              ))}
            </div>
            <p className="hint">
              {fromPrompt
                ? 'Change anything, such as the haircut or the setting. Numbered items are the photos: each keeps its place, new items are added and removed items are taken out.'
                : 'Change anything, such as the haircut or the setting. It applies to every photo in this gallery.'}
            </p>
          </div>
        ) : (
          <div>
            <p className="muted small" style={{ marginTop: 0 }}>
              The photos of you this gallery is made from. Untick any you don't want used: they're never sent for this gallery, and its photos that used one get another
              of your photos instead.
            </p>
            {refs.isError && <ErrorText>{errMsg(refs.error)}</ErrorText>}
            {refs.data && photos.length === 0 && <p className="muted">This gallery isn't made from any of your photos.</p>}
            <div className="ref-ticks" role="group" aria-label="Reference photos for this gallery">
              {photos.map((p) => {
                const on = !excluded?.has(p.id);
                return (
                  <label key={p.id} className={`ref-tick ${on ? '' : 'off'}`}>
                    <input type="checkbox" checked={on} onChange={() => toggle(p.id)} aria-label={`Use ${p.original_filename}`} />
                    {p.thumb_url ? <img src={p.thumb_url} alt="" /> : <span className="ref-tick-empty" />}
                    <span className="ref-tick-mark" aria-hidden>
                      <Icon name={on ? 'check' : 'close'} size={14} />
                    </span>
                    <span className="ref-tick-uses small">{on ? `Used in ${p.uses}` : 'Left out'}</span>
                  </label>
                );
              })}
            </div>
            {photos.length > 0 && ticked === 0 && (
              <p className="small" style={{ color: 'var(--waiting)' }}>
                Every photo here is unticked, so other photos of you are chosen instead.
              </p>
            )}
          </div>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        <p className="small muted">
          Remaking makes all {photoCount} photo{photoCount === 1 ? '' : 's'} again. If it costs anything, you see the cost first. Each current image stays until its new one is ready, then goes
          to the trash.
        </p>
      </div>
    </Dialog>
  );
}
