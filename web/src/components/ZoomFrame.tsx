import { useEffect, useRef, useState } from 'react';
import { capture } from '../lib/pointer';

/** Large preview with wheel / pinch / keyboard zoom and drag-to-pan. Reserves its box (no layout shift). */
export function ZoomFrame({ src, alt, ratio }: { src: string; alt: string; ratio: number }) {
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number } | null>(null);
  useEffect(() => setZ({ s: 1, x: 0, y: 0 }), [src]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      setZ((c) => clamp({ ...c, s: c.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15) }));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  return (
    <div
      ref={ref}
      className="preview-frame"
      style={{ aspectRatio: String(Math.max(0.5, Math.min(2, ratio))), ['--ratio' as string]: String(Math.max(0.5, Math.min(2, ratio))), cursor: z.s > 1 ? 'grab' : 'zoom-in' }}
      tabIndex={0}
      role="img"
      aria-label={`${alt}. Use plus and minus to zoom, 0 to reset.`}
      onKeyDown={(e) => {
        if (e.key === '+' || e.key === '=') setZ((c) => clamp({ ...c, s: c.s * 1.25 }));
        else if (e.key === '-') setZ((c) => clamp({ ...c, s: c.s / 1.25 }));
        else if (e.key === '0') setZ({ s: 1, x: 0, y: 0 });
        else return;
        e.preventDefault();
      }}
      onDoubleClick={() => setZ((c) => (c.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }))}
      onPointerDown={(e) => {
        capture(e.target, e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.current.size === 2) {
          const [a, b] = [...pointers.current.values()];
          pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), s: z.s };
        } else drag.current = { x: e.clientX, y: e.clientY, ox: z.x, oy: z.y };
      }}
      onPointerMove={(e) => {
        if (!pointers.current.has(e.pointerId)) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch.current && pointers.current.size === 2) {
          const [a, b] = [...pointers.current.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          setZ((c) => clamp({ ...c, s: (pinch.current!.s * d) / pinch.current!.d }));
        } else if (drag.current && z.s > 1) {
          setZ((c) => ({ ...c, x: drag.current!.ox + (e.clientX - drag.current!.x), y: drag.current!.oy + (e.clientY - drag.current!.y) }));
        }
      }}
      onPointerUp={(e) => {
        pointers.current.delete(e.pointerId);
        if (pointers.current.size < 2) pinch.current = null;
        if (!pointers.current.size) drag.current = null;
      }}
      onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
    >
      <img src={src} alt="" draggable={false} style={{ transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})` }} />
    </div>
  );
}

const clamp = (z: { s: number; x: number; y: number }) => {
  const s = Math.max(1, Math.min(8, z.s));
  return s === 1 ? { s, x: 0, y: 0 } : { ...z, s };
};
