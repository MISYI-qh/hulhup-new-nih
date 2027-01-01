'use client';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { linkRe, linkUri, trimLink } from '../lib/links';

const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textAlign', 'textIndent', 'textTransform', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'] as const;

/** Potong teks jadi bagian biasa dan tautan sah (aturan sama dengan tautan yang sudah terkirim). */
function parts(text: string): ReactNode[] | null {
  const out: ReactNode[] = []; let last = 0;
  for (const m of text.matchAll(linkRe())) {
    const raw = trimLink(m[0]); if (!raw || !linkUri(raw)) continue;
    out.push(text.slice(last, m.index), <span key={m.index} className="hlink" style={{ fontWeight: 'inherit', overflowWrap: 'inherit' }}>{raw}</span>);
    last = m.index! + raw.length;
  }
  return out.length ? [...out, text.slice(last)] : null;
}

/** Kolom ketik yang langsung mewarnai tautan: salinan teks berwarna ditumpuk tepat di atas teks asli yang disamarkan. */
export const LinkArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }>(function LinkArea({ style, onScroll, ...p }, ref) {
  const ta = useRef<HTMLTextAreaElement>(null), mirror = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ta.current!);
  const shown = parts(p.value);
  const sync = () => {
    const a = ta.current, m = mirror.current; if (!a || !m) return;
    const cs = getComputedStyle(a); for (const k of COPY) m.style[k] = cs[k];
    // lebar tanpa bilah gulir, supaya patahan barisnya sama
    m.style.left = `${a.offsetLeft}px`; m.style.top = `${a.offsetTop}px`; m.style.height = `${a.offsetHeight}px`;
    m.style.width = `${a.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`;
    m.scrollTop = a.scrollTop;
  };
  useLayoutEffect(() => {
    sync();
    // tinggi kolom diatur pemanggil setelah render ini, jadi ukur sekali lagi
    const id = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(id);
  });
  return <div style={{ position: 'relative', display: 'flex', flex: 1, minWidth: 0, width: '100%' }}>
    <textarea ref={ta} {...p} style={{ ...style, ...(shown ? { color: 'transparent', caretColor: 'var(--ink)' } : null) }} onScroll={(e) => { sync(); onScroll?.(e); }} />
    {shown ? <div ref={mirror} aria-hidden style={{ position: 'absolute', pointerEvents: 'none', overflow: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', boxSizing: 'border-box', borderStyle: 'solid', borderColor: 'transparent', color: 'var(--ink)' }}>{shown}{'\u200b'}</div> : null}
  </div>;
});
