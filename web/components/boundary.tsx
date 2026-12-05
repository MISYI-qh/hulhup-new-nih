'use client';
import { Component, type ReactNode } from 'react';
import { reportErr } from '@/lib/report';

type P = { children: ReactNode; /** tampil kecil di tempat; "hidden" = sembunyikan saja (komponen pendamping) */ mode?: 'box' | 'hidden'; name?: string };
/** Fallback kecil di tempat komponen yang gagal: satu bagian error tidak mematikan seluruh aplikasi. Tombol hanya mengulang render, tanpa muat ulang peramban. */
export class Boundary extends Component<P, { err: Error | null; n: number }> {
  state = { err: null as Error | null, n: 0 };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error, info: { componentStack?: string | null }) {
    console.error(`[Hulhup] ${this.props.name ?? 'komponen'} gagal dirender:`, err, info?.componentStack ?? '');
    reportErr(err);
  }
  retry = () => this.setState((s) => ({ err: null, n: s.n + 1 }));
  render() {
    if (!this.state.err) return <Fragment_ key={this.state.n}>{this.props.children}</Fragment_>;
    if (this.props.mode === 'hidden') return null;
    return <Fail onRetry={this.retry} />;
  }
}
const Fragment_ = ({ children }: { children: ReactNode }) => <>{children}</>;
/** Kotak kecil "Gagal memuat" dengan tombol Coba lagi (tanpa reload). */
export function Fail({ onRetry, text = 'Gagal memuat.' }: { onRetry: () => void; text?: string }) {
  return <div role="alert" style={{ padding: 20, textAlign: 'center', color: 'var(--sub)' }}>
    <div style={{ marginBottom: 10 }}>{text}</div>
    <button className="tap" onClick={onRetry} style={{ padding: '8px 18px', borderRadius: 20, fontWeight: 700, background: 'var(--soft)', color: 'var(--ink)' }}>Coba lagi</button></div>;
}
