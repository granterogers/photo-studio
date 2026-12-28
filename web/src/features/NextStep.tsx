import { Link } from 'react-router-dom';
import { Button, Icon } from '../components/ui';
import { useBootstrap } from '../lib/queries';

/** What to do next, worked out from where the user has got to. Null until the app has loaded. */
export function useNextStep() {
  const b = useBootstrap().data;
  if (!b) return null;
  const { photos, setup } = b;
  const steps = [
    { id: 'add', label: 'Add photos of yourself', done: setup.photos > 0 },
    { id: 'engine', label: 'Choose how images are made', done: setup.keys > 0 || ['ready', 'queued', 'installing'].includes(setup.local_ai) },
    { id: 'gallery', label: 'Make your first gallery', done: setup.galleries > 0 },
  ] as const;
  const current = steps.find((s) => !s.done)?.id ?? null;
  // Once you've made a gallery you know your way around, so the guide goes away.
  return { steps, current, photos, setup, onboarding: setup.galleries === 0 && steps.some((s) => !s.done) };
}

/**
 * Getting started, in the space on the right of Home until the three steps are done: what each step is, in
 * plain words, with one button for it. The step you're on is highlighted.
 */
export function GettingStarted({ onAdd, onNewGallery }: { onAdd: () => void; onNewGallery: () => void }) {
  const n = useNextStep();
  if (!n?.onboarding) return null;
  const { steps, current, photos, setup } = n;
  const state = (id: string) => (steps.find((s) => s.id === id)!.done ? 'done' : id === current ? 'current' : 'later');
  const localBusy = setup.local_ai === 'installing' || setup.local_ai === 'queued';
  return (
    <section className="getting-started" aria-labelledby="getting-started-title">
      <div>
        <h2 id="getting-started-title">How Photo Studio works</h2>
        <p className="muted">Three steps, once. After that, every gallery is just step 3.</p>
      </div>
      <ol className="gs-steps">
        <li className={`gs-step ${state('add')}`} aria-current={current === 'add' ? 'step' : undefined}>
          <span className="gs-num" aria-hidden="true">{state('add') === 'done' ? <Icon name="check" size={16} /> : 1}</span>
          <div className="gs-body">
            <h3>Add photos of yourself</h3>
            <p>
              10–20 recent, unfiltered photos where your face is clear: some close-ups, some showing more of you. They stay on this PC.
              {state('add') === 'done' && <> You have <span className="num">{photos.approved}</span>{photos.approved < 10 ? '; a few more would help.' : '.'}</>}
            </p>
            {state('add') !== 'done' && <div className="btn-row"><Button variant={current === 'add' ? 'primary' : 'default'} icon="upload" onClick={onAdd}>Upload photos</Button></div>}
          </div>
        </li>
        <li className={`gs-step ${state('engine')}`} aria-current={current === 'engine' ? 'step' : undefined}>
          <span className="gs-num" aria-hidden="true">{state('engine') === 'done' ? <Icon name="check" size={16} /> : 2}</span>
          <div className="gs-body">
            <h3>Choose how images are made</h3>
            {state('engine') === 'done' ? (
              <p>{localBusy ? 'The free AI is being set up on this PC; it carries on in the background.' : 'Done. You can change this any time in Settings.'}</p>
            ) : (
              <div className="gs-choices">
                <div className="gs-choice">
                  <strong>Free, on this PC</strong>
                  <ul>
                    <li>Needs an NVIDIA graphics card, ideally 16 GB</li>
                    <li>One download of about 50 GB, then it learns your face (a few hours, once)</li>
                    <li>No cost per photo; your photos never leave the PC</li>
                  </ul>
                  <Link className={`btn ${current === 'engine' ? 'primary' : ''}`} to="/settings/local">Set up the free AI</Link>
                </div>
                <div className="gs-choice">
                  <strong>Online</strong>
                  <ul>
                    <li>Works on any PC, starts straight away</li>
                    <li>A few cents per photo, paid to OpenAI, Google or others</li>
                    <li>Needs your own API key from them</li>
                  </ul>
                  <Link className="btn" to="/settings/keys">Add an API key</Link>
                </div>
              </div>
            )}
          </div>
        </li>
        <li className={`gs-step ${state('gallery')}`} aria-current={current === 'gallery' ? 'step' : undefined}>
          <span className="gs-num" aria-hidden="true">3</span>
          <div className="gs-body">
            <h3>Make a gallery</h3>
            <p>Describe the photos you want, for example “me walking by the sea, natural light”, or paste a numbered list. Photo Studio makes one photo per item.</p>
            <div className="btn-row"><Button variant={current === 'gallery' ? 'primary' : 'default'} icon="plus" onClick={onNewGallery}>New gallery</Button></div>
          </div>
        </li>
      </ol>
    </section>
  );
}
