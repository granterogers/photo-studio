import { useEffect, useRef, useState } from 'react';
import { websiteFor } from '../../../shared/websites';
import { Button, ErrorText, ImgBox, errMsg, useToast } from '../components/ui';
import { ApiError, post } from '../lib/api';
import { useInvalidate, usePhotos, type Job } from '../lib/queries';

/** True inside Photo Studio's own window (it opens websites in a window that can hand images back). */
const inApp = typeof navigator !== 'undefined' && /Electron\//.test(navigator.userAgent);

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

async function sendImage(jobId: string, file: Blob) {
  // The server reads the real type from the bytes; the header only has to be one it accepts.
  const type = IMAGE_TYPES.includes(file.type) ? file.type : 'image/png';
  let res: Response;
  try {
    res = await fetch(`/api/jobs/${jobId}/image`, { method: 'POST', headers: { 'Content-Type': type }, body: file });
  } catch {
    throw new ApiError(0, 'OFFLINE', "Couldn't reach Photo Studio. Is it still running?");
  }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, j.code ?? 'ERROR', j.message ?? 'That image could not be added. Try again.');
  }
}

/**
 * A shot waiting for an image made on a website (ChatGPT, Gemini, Copilot...). Everything the website
 * needs is one click away, and the image comes back by paste, drop, file, or (in the app window) the
 * website's own Download button.
 */
export function WebsiteHandoff({ job, galleryId }: { job: Job; galleryId: string }) {
  const h = job.handoff!;
  const site = websiteFor(job.engine_id);
  const name = site?.name ?? 'the website';
  const photos = usePhotos();
  const inv = useInvalidate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const refs = h.photoIds.map((id) => photos.data?.find((p) => p.id === id)).filter((p) => !!p);

  const done = async () => {
    await inv(['gallery', galleryId], ['bootstrap']);
    toast({ message: `Added the image from ${name} as a new version. Review it as usual.` });
  };
  const take = async (file: Blob | null | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await sendImage(job.id, file);
      await done();
    } catch (e) {
      setError(errMsg(e));
    }
    setBusy(false);
  };

  // Ctrl+V anywhere while this is showing: an image copied from the website ("Copy image").
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        void take(file);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const flash = (what: string) => {
    setCopied(what);
    setTimeout(() => setCopied((c) => (c === what ? null : c)), 2500);
  };
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(h.prompt);
      flash('prompt');
    } catch {
      setError("Couldn't copy. Select the prompt below and press Ctrl+C.");
    }
  };
  const copyPhoto = async (id: string) => {
    try {
      // Passing the download itself (not its result) keeps the click's permission to use the clipboard.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': fetch(`/api/photos/${id}/png`).then((r) => r.blob()) })]);
      flash(id);
    } catch {
      setError("Couldn't copy that photo. Use Open in my browser, or save the photo from Core photos.");
    }
  };
  const pasteImage = async () => {
    setError(null);
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return void (await take(await item.getType(type)));
      }
      setError(`There's no image on the clipboard. On ${name}, right-click the image and choose Copy image, then try again.`);
    } catch {
      setError('Press Ctrl+V here instead, or drop the image file on this box.');
    }
  };
  const openSite = () => {
    // In the app window this opens Photo Studio's website window (it remembers your sign-in and picks up
    // downloads); in a normal browser, a new tab.
    if (inApp) window.open(`/website-window?site=${encodeURIComponent(h.site)}&job=${encodeURIComponent(job.id)}`, '_blank');
    else window.open(h.url, '_blank', 'noopener');
  };
  const cancel = async () => {
    try {
      await post(`/api/jobs/${job.id}/cancel`);
      await inv(['gallery', galleryId]);
    } catch (e) {
      toast({ message: errMsg(e), kind: 'error' });
    }
  };

  return (
    <section className="handoff" aria-label={`Make this image on ${name}`}>
      <h3>Make it on {name}</h3>
      {site?.note && <p className="xs muted">{site.note}</p>}
      <ol>
        <li>
          {h.url ? (
            <div className="btn-row">
              <Button variant="primary" icon="globe" onClick={openSite}>Open {name}</Button>
              {inApp && <Button size="small" onClick={() => window.open(h.url, '_blank')}>Open in my browser</Button>}
            </div>
          ) : (
            <span>Open the website or app you want to use.</span>
          )}
          {inApp && h.url && <p className="xs muted">The first time, sign in there. Photo Studio's website window remembers it.</p>}
        </li>
        {refs.length > 0 && (
          <li>
            <span>Copy each photo and paste it into the chat (Ctrl+V), in this order:</span>
            <div className="handoff-photos">
              {refs.map((p, i) => (
                <div key={p!.id} className="handoff-photo">
                  <ImgBox src={p!.thumb_url} alt={p!.original_filename} ratio={1} />
                  <Button size="small" aria-label={`Copy photo ${i + 1}`} onClick={() => void copyPhoto(p!.id)}>{copied === p!.id ? 'Copied' : `Copy ${i + 1}`}</Button>
                </div>
              ))}
            </div>
          </li>
        )}
        <li>
          <div className="btn-row">
            <span>Copy the prompt, paste it in and send.</span>
            <Button size="small" onClick={() => void copyPrompt()}>{copied === 'prompt' ? 'Copied' : 'Copy the prompt'}</Button>
          </div>
          {site?.tip && <p className="xs muted">{site.tip}</p>}
          <details>
            <summary className="xs">Show the prompt</summary>
            <pre className="handoff-prompt">{h.prompt}</pre>
          </details>
        </li>
        <li>
          <span>Bring the image back here:</span>
          <div
            className={`dropzone handoff-drop ${dragging ? 'dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void take([...e.dataTransfer.files].find((f) => f.type.startsWith('image/')) ?? e.dataTransfer.files[0]);
            }}
          >
            {inApp && h.url && <span className="small">Click <strong>Download</strong> on the image in {name}'s window: Photo Studio picks it up by itself.</span>}
            <span className="small">
              {inApp && h.url ? 'Or right-click' : 'Right-click'} the image there, choose <strong>Copy image</strong>, and press Ctrl+V here. Or drop the saved file on this box.
            </span>
            <div className="btn-row">
              <Button size="small" busy={busy} onClick={() => void pasteImage()}>Paste the image</Button>
              <Button size="small" icon="upload" disabled={busy} onClick={() => fileInput.current?.click()}>Choose the file</Button>
              <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void take(e.target.files?.[0])} />
            </div>
          </div>
        </li>
      </ol>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="btn-row">
        <Button size="small" variant="quiet" onClick={() => void cancel()}>Cancel this one</Button>
      </div>
    </section>
  );
}
