import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, money } from '../lib/api';

// ------------------------------------------------------------------------------------------ icons
const paths: Record<string, ReactNode> = {
  home: <><path d="M3 9.5 10 3.5l7 6" /><path d="M5 8v8.5h10V8" /><path d="M8.5 16.5v-4.5h3v4.5" /></>,
  upload: <><path d="M10 13V3M6 7l4-4 4 4" /><path d="M3 13v3h14v-3" /></>,
  folder: <path d="M2.5 5.5h5l1.5 2h8.5v8.5h-15z" />,
  camera: <><path d="M3 6.5h3l1.5-2h5l1.5 2h3v9.5H3z" /><circle cx="10" cy="11" r="3" /></>,
  gear: <><path d="M15.8 8.11L17.81 8.29L17.81 11.71L15.8 11.89L15.44 12.77L16.74 14.31L14.31 16.74L12.77 15.44L11.89 15.8L11.71 17.81L8.29 17.81L8.11 15.8L7.23 15.44L5.69 16.74L3.26 14.31L4.56 12.77L4.2 11.89L2.19 11.71L2.19 8.29L4.2 8.11L4.56 7.23L3.26 5.69L5.69 3.26L7.23 4.56L8.11 4.2L8.29 2.19L11.71 2.19L11.89 4.2L12.77 4.56L14.31 3.26L16.74 5.69L15.44 7.23z" /><circle cx="10" cy="10" r="2.5" /></>,
  sun: <><circle cx="10" cy="10" r="3.2" /><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3" /></>,
  moon: <path d="M16 12.5A6.5 6.5 0 017.5 4a6.5 6.5 0 108.5 8.5z" />,
  refresh: <><path d="M16 10a6 6 0 01-10.5 4M4 10a6 6 0 0110.5-4" /><path d="M14.5 2.5v3.5H11M5.5 17.5V14H9" /></>,
  download: <><path d="M10 3v10M6 9l4 4 4-4" /><path d="M3 15v2h14v-2" /></>,
  link: <><path d="M8.5 11.5l3-3" /><path d="M7 9.5l-2 2a2.5 2.5 0 003.5 3.5l2-2M13 10.5l2-2A2.5 2.5 0 0011.5 5l-2 2" /></>,
  chevron: <path d="M5 7.5l5 5 5-5" />,
  left: <path d="M12.5 4.5L7 10l5.5 5.5" />,
  right: <path d="M7.5 4.5L13 10l-5.5 5.5" />,
  plus: <path d="M10 4v12M4 10h12" />,
  minus: <path d="M4 10h12" />,
  check: <path d="M4 10.5l4 4 8-9" />,
  close: <path d="M5 5l10 10M15 5L5 15" />,
  undo: <><path d="M7 5L3.5 8.5 7 12" /><path d="M3.5 8.5H12a4.5 4.5 0 010 9H9" /></>,
  flip: <><path d="M10 3v14" /><path d="M7 6l-4 4 4 4M13 6l4 4-4 4" /></>,
  compare: <><rect x="2.5" y="4" width="6" height="12" /><rect x="11.5" y="4" width="6" height="12" /></>,
  trash: <><path d="M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l1 11h8l1-11" /></>,
  globe: <><circle cx="10" cy="10" r="7" /><path d="M3 10h14M10 3c2 2 3 4.5 3 7s-1 5-3 7c-2-2-3-4.5-3-7s1-5 3-7z" /></>,
  menu: <path d="M3 6h14M3 10h14M3 14h14" />,
  info: <><circle cx="10" cy="10" r="7" /><path d="M10 9v5M10 6.5v.5" /></>,
  more: <><circle cx="5" cy="10" r=".8" /><circle cx="10" cy="10" r=".8" /><circle cx="15" cy="10" r=".8" /></>,
  bell: <><path d="M5 14V9a5 5 0 0110 0v5l1.5 1.5h-13z" /><path d="M8.5 17.5h3" /></>,
  image: <><rect x="3" y="3.5" width="14" height="13" /><path d="M3 13l4-4 4 4 2-2 4 4" /></>,
  retry: <><path d="M15.5 8A6 6 0 104 11" /><path d="M16 3.5V8h-4.5" /></>,
  user: <><circle cx="10" cy="7" r="3.2" /><path d="M3.5 17c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" /></>,
  star: <path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z" />,
  pencil: <><path d="M13.5 3.5l3 3L7 16H4v-3z" /><path d="M11.5 5.5l3 3" /></>,
  flag: <><path d="M4.5 17.5V3" /><path d="M4.5 3.5h10l-2 3.5 2 3.5h-10" /></>,
  copy: <><rect x="7" y="7" width="9.5" height="9.5" rx="1" /><path d="M13 7V4.5a1 1 0 00-1-1H4.5a1 1 0 00-1 1V12a1 1 0 001 1H7" /></>,
};

export function Icon({ name, size = 18, className }: { name: keyof typeof paths | string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {paths[name]}
    </svg>
  );
}

// ---------------------------------------------------------------------------------------- buttons
type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'quiet' | 'danger' | 'default' | 'approve' | 'reject' | 'review';
  size?: 'small' | 'large';
  icon?: string;
  cost?: number | null;
  kbd?: string;
  busy?: boolean;
};

export function Button({ variant = 'default', size, icon, cost, kbd, busy, children, className = '', disabled, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      className={`btn ${variant !== 'default' ? variant : ''} ${size ?? ''} ${className}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      {children}
      {/* Free (the engine on this PC, say): nothing to say about cost. */}
      {cost !== undefined && cost !== null && cost > 0 && (
        <span className="cost" aria-label={`estimated cost ${money(cost)}`}>
          ≈ {money(cost)}
        </span>
      )}
      {kbd && <kbd aria-hidden="true">{kbd}</kbd>}
    </button>
  );
}

/** Puts text (an error, a log) on the clipboard, to paste somewhere for help. */
export function CopyButton({ text, label = 'Copy', className = '' }: { text: string | (() => string); label?: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const value = typeof text === 'function' ? text() : text;
    let ok = false;
    try {
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch {
      // Older or locked-down browsers: the classic way.
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
    }
    setState(ok ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2000);
  };
  return (
    <button type="button" className={`btn small ${className}`} onClick={copy} aria-live="polite">
      <Icon name={state === 'copied' ? 'check' : 'copy'} size={16} />
      {state === 'copied' ? 'Copied' : state === 'failed' ? "Couldn't copy" : label}
    </button>
  );
}

export function IconButton({ icon, label, ...rest }: { icon: string; label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="btn quiet icon-btn" aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

/** A status in plain words, colour-coded: green done, amber needs you, blue being made, red didn't work. */
export function Status({ kind, children, onImage }: { kind: string; children?: ReactNode; onImage?: boolean }) {
  const label =
    children ??
    ({
      approved: 'Approved',
      pending: 'Ready to review',
      rejected: 'Rejected',
      uploaded: 'To check',
      missing: 'Not made yet',
      generating: 'Being made',
      waiting: 'Waiting for you',
      failed: "Didn't work",
      unknown: 'Not sure it worked',
      queued: 'In line',
      sending: 'Being made',
      done: 'Done',
      active: 'In use',
    } as Record<string, string>)[kind] ??
    kind;
  return <span className={`status ${kind}${onImage ? ' on-image' : ''}`}>{label}</span>;
}

export function Toggle({ checked, onChange, label, disabled, describedBy }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean; describedBy?: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-describedby={describedBy} />
      <span className="track" />
      <span>{label}</span>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: ReactNode; disabled?: boolean; count?: number }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} disabled={o.disabled} onClick={() => onChange(o.id)}>
          {o.label}
          {o.count !== undefined && <span className="count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint, error, htmlFor }: { label: ReactNode; children: ReactNode; hint?: ReactNode; error?: string | null; htmlFor?: string }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <div className="hint">{hint}</div>}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <div className="error-text" role="alert">
      {children}
    </div>
  );
}

export const errMsg = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.');

/** An image box that reserves its space from known dimensions so nothing shifts while loading. */
export function ImgBox({ src, alt, ratio, fit = 'cover', className = '', children }: { src?: string | null; alt: string; ratio: number; fit?: 'cover' | 'contain'; className?: string; children?: ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className={`imgbox ${className}`} style={{ aspectRatio: String(ratio || 1), background: 'var(--panel)', position: 'relative', overflow: 'hidden' }}>
      {src && (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          style={{ width: '100%', height: '100%', objectFit: fit, opacity: loaded ? 1 : 0, transition: 'opacity var(--d-fast) var(--ease)' }}
        />
      )}
      {children}
    </div>
  );
}

// ----------------------------------------------------------------------------------------- dialog
export function Dialog({ title, onClose, children, footer, size }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'small' | 'large' }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, textarea, select, button:not([data-close])');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), textarea, select, [tabindex]:not([tabindex="-1"])')];
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) {
          e.preventDefault();
          f[f.length - 1].focus();
        } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
          e.preventDefault();
          f[0].focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${size ?? ''}`} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} data-close="" />
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Confirmation dialog for paid or destructive actions. */
export function Confirm({ title, children, confirmLabel, onConfirm, onClose, danger, cost }: { title: string; children: ReactNode; confirmLabel: string; onConfirm: () => Promise<void> | void; onClose: () => void; danger?: boolean; cost?: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      size="small"
      footer={
        <>
          <span className="small muted">{error ? '' : ' '}</span>
          <div className="btn-row">
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant={danger ? 'danger' : 'primary'}
              busy={busy}
              cost={cost}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await onConfirm();
                  onClose();
                } catch (e) {
                  setError(errMsg(e));
                  setBusy(false);
                }
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </>
      }
    >
      {children}
      {error && <ErrorText>{error}</ErrorText>}
    </Dialog>
  );
}

// ----------------------------------------------------------------------------------------- toasts
interface ToastItem {
  id: number;
  message: string;
  kind?: 'error';
  action?: { label: string; run: () => void };
}
const ToastCtx = createContext<(t: Omit<ToastItem, 'id'> & { ms?: number }) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((t: Omit<ToastItem, 'id'> & { ms?: number }) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-2), { ...t, id }]);
    setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), t.ms ?? (t.action ? 6000 : 3500));
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind ?? ''}`}>
            <span>{t.message}</span>
            {t.action && (
              <Button
                size="small"
                variant="quiet"
                onClick={() => {
                  t.action!.run();
                  setItems((s) => s.filter((x) => x.id !== t.id));
                }}
              >
                {t.action.label}
              </Button>
            )}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** "Only me in the photos" (decision 104): a tick box, with what it means underneath. */
export function OnlyMe({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="only-me">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="only-me-label">Only me in the photos</span>
        <span className="hint">Nobody else in them, so your face can't end up on people in the background. Untick for photos with friends, a class or a crowd.</span>
      </span>
    </label>
  );
}
