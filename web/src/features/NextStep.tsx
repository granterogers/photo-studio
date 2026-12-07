import { Link } from 'react-router-dom';
import { Button, Icon } from '../components/ui';
import { useBootstrap } from '../lib/queries';

/** What to do next, worked out from where the user has got to. Null once there's nothing to prompt. */
export function useNextStep() {
  const b = useBootstrap().data;
  if (!b) return null;
  const { photos, setup } = b;
  const steps = [
    { id: 'add', label: 'Add photos of yourself', done: setup.photos > 0 },
    { id: 'check', label: 'Check them', done: photos.awaiting === 0 && photos.approved > 0 },
    { id: 'engine', label: 'Choose how images are made', done: setup.keys > 0 || ['ready', 'queued', 'installing'].includes(setup.local_ai) },
    { id: 'gallery', label: 'Make your first gallery', done: setup.galleries > 0 },
  ] as const;
  const current = steps.find((s) => !s.done)?.id ?? (photos.awaiting > 0 ? 'check' : null);
  return { steps, current, photos, setup, onboarding: steps.some((s) => !s.done) };
}

/**
 * The card at the top of Reference photos that always says what to do next, in plain words, with one button
 * for it. While getting started it shows the four steps; afterwards it appears only when new photos need
 * checking.
 */
export function NextStep({ onCheck, onAdd, onNewGallery }: { onCheck: () => void; onAdd: () => void; onNewGallery: () => void }) {
  const n = useNextStep();
  if (!n?.current) return null;
  const { steps, current, photos, setup, onboarding } = n;
  const index = steps.findIndex((s) => s.id === current);
  const few = photos.approved > 0 && photos.approved < 10;
  return (
    <section className="next-step" aria-labelledby="next-step-title">
      {onboarding && (
        <ol className="next-step-steps" aria-label="Getting started">
          {steps.map((s, i) => (
            <li key={s.id} className={s.done ? 'done' : s.id === current ? 'current' : ''} aria-current={s.id === current ? 'step' : undefined}>
              <span className="dot" aria-hidden="true">{s.done ? <Icon name="check" size={14} /> : i + 1}</span>
              <span>{s.label}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="next-step-body">
        {current === 'add' && (
          <>
            <h2 id="next-step-title">{onboarding ? `Step 1 of 4: ` : ''}Add 10–20 photos of yourself</h2>
            <p>
              Recent, unfiltered photos where your face is clear: some close-ups and some showing more of you. Photo Studio uses them to make new
              photos that look like you. They stay on this PC.
            </p>
          </>
        )}
        {current === 'check' && (
          <>
            <h2 id="next-step-title">
              {onboarding ? `Step ${index + 1} of 4: ` : ''}Check your {photos.awaiting} new photo{photos.awaiting === 1 ? '' : 's'}
            </h2>
            <p>
              Look at each one and say whether it's a good, recent photo of you. <strong>Only the ones you say yes to are used</strong> to make
              images, so nothing goes out that you haven't checked. It takes a few seconds per photo.
            </p>
            <div className="btn-row">
              <Button variant="primary" icon="check" onClick={onCheck}>Check them now</Button>
            </div>
          </>
        )}
        {current === 'engine' && (
          <>
            <h2 id="next-step-title">Step 3 of 4: Choose how images are made</h2>
            <p>
              Two ways, and you can use both. <strong>Free on this PC</strong> learns your face and body on your own graphics card (NVIDIA): no cost
              per image, your photos never leave the PC, but it's a one-off 50 GB download and slower. <strong>Online engines</strong> (OpenAI,
              Google and others) start straight away; you pay the provider a few cents per image with your own API key.
            </p>
            <div className="btn-row">
              <Link className="btn primary" to="/settings/local">Set up Free on this PC</Link>
              <Link className="btn" to="/settings/keys">Add an API key</Link>
            </div>
            {few && (
              <p className="small muted">
                Tip: 10–20 approved photos work best, and you have {photos.approved}.{' '}
                <button className="link-btn" onClick={onAdd}>Add more</button>
              </p>
            )}
          </>
        )}
        {current === 'gallery' && (
          <>
            <h2 id="next-step-title">Step 4 of 4: Make your first gallery</h2>
            <p>
              A gallery is a set of photos made from one description. Paste a prompt (for example a numbered list of the shots you want for your
              website) and Photo Studio makes one photo per item, using your approved photos{setup.local_ai === 'ready' ? ' or your learned model' : ''}.
            </p>
            <div className="btn-row"><Button variant="primary" icon="plus" onClick={onNewGallery}>Make a gallery</Button></div>
          </>
        )}
      </div>
    </section>
  );
}
