import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Confirm, Icon, errMsg, useToast } from '../components/ui';
import { del, post } from '../lib/api';
import { useInvalidate } from '../lib/queries';

/**
 * "Delete this gallery?": used on the gallery page and from right-clicking a gallery on Home. It goes to
 * the trash for 30 days, and the message afterwards has Undo.
 */
export function RemoveGalleryConfirm({ id, name, imageCount, onClose, onRemoved }: { id: string; name: string; imageCount: number; onClose: () => void; onRemoved?: () => void }) {
  const inv = useInvalidate();
  const toast = useToast();
  const [withImages, setWithImages] = useState(true);
  return (
    <Confirm
      title={`Delete “${name}”?`}
      confirmLabel="Delete gallery"
      danger
      onClose={onClose}
      onConfirm={async () => {
        await del(`/api/galleries/${id}${withImages ? '?deleteFinished=1' : ''}`);
        await inv(['galleries'], ['bootstrap'], ['overview']);
        onRemoved?.();
        toast({
          message: `“${name}” deleted.`,
          action: {
            label: 'Undo',
            run: () =>
              void post(`/api/trash/gallery/${id}/restore`)
                .then(() => inv(['galleries'], ['bootstrap'], ['overview'], ['finished']))
                .catch((e) => toast({ message: errMsg(e), kind: 'error' })),
          },
        });
      }}
    >
      <p className="muted">Its photos and their versions go too. Anything still being made finishes first; nothing new is started.</p>
      {imageCount > 0 && (
        <label className="toggle">
          <input type="checkbox" checked={withImages} onChange={(e) => setWithImages(e.target.checked)} />
          <span className="track" />
          <span>Its finished images ({imageCount}) go too</span>
        </label>
      )}
    </Confirm>
  );
}

export interface MenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  onClick: () => void;
}

/** A small menu at the mouse (right-click) or under a button; Escape or a click elsewhere closes it. */
export function ContextMenu({ x, y, items, label, onClose }: { x: number; y: number; items: MenuItem[]; label: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  // Keep it on screen.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    setPos({ x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [x, y]);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
        const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', key, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="context-menu" role="menu" aria-label={label} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((i) => (
        <button
          key={i.label}
          type="button"
          role="menuitem"
          className={`context-item ${i.danger ? 'danger' : ''}`}
          onClick={() => {
            onClose();
            i.onClick();
          }}
        >
          {i.icon ? <Icon name={i.icon} size={16} /> : <span style={{ width: 16 }} />}
          {i.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

/** Right-click (or the ⋯ button) opens the menu; returns what to spread on the element and the menu itself. */
export function useContextMenu(label: string, items: () => MenuItem[]) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const menu: ReactNode = at ? <ContextMenu x={at.x} y={at.y} label={label} items={items()} onClose={() => setAt(null)} /> : null;
  return {
    menu,
    open: (x: number, y: number) => setAt({ x, y }),
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      setAt({ x: e.clientX, y: e.clientY });
    },
  };
}
