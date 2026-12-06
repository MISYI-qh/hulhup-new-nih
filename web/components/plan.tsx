'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { NeedLogin, Screen, useNav, useReady } from './shell';
import { Loader, PBtn, toast } from './ui';
import { Icon } from './Icon';
import { Api, arr, useStore } from '@/lib/store';
import { API } from '@/lib/api';

const rp = (n: number) => 'Rp' + Math.round(n).toLocaleString('id-ID');
const PLAN_NAME: Record<string, string> = { free: 'Gratis', plus: 'Plus', pro: 'Pro' };
const card = { background: 'var(--soft)', borderRadius: 22, padding: 16, marginBottom: 12 } as const;
const dt = (ms: number) => new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function Bar({ used, total }: { used: number; total: number }) {
  const left = Math.max(0, total - used), pct = total ? Math.min(100, (left / total) * 100) : 0;
  return <div style={{ height: 12, borderRadius: 6, background: 'var(--bg)', overflow: 'hidden' }}><div style={{ width: pct + '%', height: '100%', background: '#8B5CF6', borderRadius: 6 }} /></div>;
}

/** Halaman paket: masa aktif, sisa kuota & token, daftar paket/top up, dan permintaan. */
export function PlanScreen() {
  const s = useStore(); const ready = useReady(); const [d, setD] = useState<any>(null); const [busy, setBusy] = useState(''); const [qr, setQr] = useState<string | null>(null);
  const load = () => Api.req('GET', '/me/plan').then((j) => setD(j && { ...j, catalog: arr(j.catalog), pending: arr(j.pending), requests: arr(j.requests) })).catch((e) => toast(s.err(e), { bad: true }));
  useEffect(() => { if (ready && s.me) load(); }, [ready, s.me?.username]);
  if (!ready) return <Screen title="Paket"><Loader k="form" /></Screen>;
  if (!s.me) return <Screen title="Paket"><NeedLogin /></Screen>;
  if (!d) return <Screen title="Paket"><Loader k="form" /></Screen>;
  if (!d.beta) return <Screen title="Paket"><div className="pad" style={{ color: 'var(--sub)', lineHeight: 1.5 }}>Paket Plus dan Pro masih uji coba untuk beberapa akun. Nantikan ya!</div></Screen>;
  const showQr = async () => {
    try { const r = await fetch(API + '/pay/qr', { headers: Api.headers() }); if (!r.ok) throw 0; setQr(URL.createObjectURL(await r.blob())); } catch { toast('QR belum tersedia', { bad: true }); }
  };
  const act = d.plan !== 'free';
  const c = d.costs[d.plan] ?? d.costs.pro;
  return <Screen title="Paket"><div className="pad" style={{ paddingBottom: 40 }}>
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ fontSize: 20 }}>Paket {PLAN_NAME[d.plan] ?? d.plan}</b>{d.plan === 'pro' ? <Icon n="verified_rounded" size={20} color="#8B5CF6" /> : null}</div>
      {act ? <>
        <div style={{ color: 'var(--sub)', marginTop: 4 }}>Mulai {dt(d.start_at)}</div><div style={{ color: 'var(--sub)', marginTop: 2 }}>Berhenti {dt(d.ends_at)} ({d.days_left} hari lagi)</div>
        {d.expiring ? <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 14, background: 'rgba(229,72,77,.12)', color: '#E5484D', fontWeight: 700, fontSize: 13.5 }}>Paketmu hampir habis. Perpanjang sebelum berakhir supaya sisa kuota terbawa.</div> : null}
        <div style={{ marginTop: 16, fontWeight: 800 }}>Kuota foto/video</div>
        <div style={{ margin: '8px 0 6px' }}><Bar used={d.quota.used} total={d.quota.total} /></div>
        <div style={{ color: 'var(--sub)', fontSize: 13.5 }}>Sisa {d.quota.left} dari {d.quota.total}{d.quota.carry ? ` (termasuk ${d.quota.carry} terbawa)` : ''}{d.quota.extra ? ` (+${d.quota.extra} top up)` : ''}</div>
      </> : <div style={{ color: 'var(--sub)', marginTop: 4, lineHeight: 1.45 }}>Paket gratis: foto/video diperebutkan 1 jatah per 14 hari, ditambah {d.tokens?.lim ?? 3} token ddouq.{d.expired_at ? ' Paket sebelumnya berakhir ' + dt(d.expired_at) + '.' : ''}</div>}
      {d.tokens ? <><div style={{ marginTop: 16, fontWeight: 800 }}>Token tag ddouq</div>
        <div style={{ color: 'var(--sub)', fontSize: 13.5, marginTop: 4 }}>Sisa {d.tokens.left} dari {d.tokens.lim} · direset tiap 2 hari{d.tokens.resets_at ? ` (berikutnya ${dt(d.tokens.resets_at)})` : ''}</div></> : null}
    </div>

    {act ? <div style={card}>
      <b>Biaya kuota</b>
      <div style={{ color: 'var(--sub)', fontSize: 13.5, marginTop: 6, lineHeight: 1.6 }}>Foto: {c.photo} kuota · Video: 1 kuota per 1,5 detik (maks {d.max_video_secs} detik)<br />Hapus post dalam 10 hari: kuota kembali. Lewat itu, kuota hangus.</div>
    </div> : null}

    <PlanCards d={d} reload={load} />

    {d.qr ? <div style={card}>
      <b>Pembayaran</b><div style={{ color: 'var(--sub)', fontSize: 13.5, margin: '6px 0 10px' }}>Setelah mengajukan, bayar lewat QR lalu tunggu admin menyetujui.</div>
      {qr ? <img src={qr} alt="QR pembayaran" style={{ width: '100%', maxWidth: 320, borderRadius: 16, display: 'block', margin: '0 auto' }} /> : <PBtn onClick={showQr}>Tampilkan QR</PBtn>}
    </div> : null}
    <div style={{ color: 'var(--sub)', fontSize: 12.5, lineHeight: 1.5, padding: '0 4px' }}>Permintaan ditinjau manual oleh admin Hulhup. Fitur ini masih uji coba.</div>
  </div></Screen>;
}

const line = '1px solid color-mix(in srgb, var(--ink) 12%, transparent)';
const FEATS: Record<string, (d: any, p: any) => string[]> = {
  free: (d) => ['Foto/video diperebutkan: 1 jatah per 14 hari', `${d.tokens?.lim ?? 3} token tag ddouq per 2 hari`],
  plus: (d, p) => [`${p.quota} kuota foto/video per bulan`, `Foto ${d.costs?.plus?.photo ?? 3} kuota, video 1 kuota per 1,5 detik`, `Video sampai ${d.max_video_secs ?? 45} detik`, `${p.tokens} token tag ddouq per 2 hari`, 'Sisa kuota terbawa saat diperpanjang', 'Hapus post dalam 10 hari: kuota kembali'],
  pro: (d, p) => [`${p.quota} kuota foto/video per bulan`, `Foto ${d.costs?.pro?.photo ?? 2} kuota, video 1 kuota per 1,5 detik`, `Video sampai ${d.max_video_secs ?? 45} detik`, `${p.tokens} token tag ddouq per 2 hari`, 'Centang ungu di profil', 'Sisa kuota terbawa saat diperpanjang'],
};
const SUB: Record<string, string> = { free: 'Untuk mulai berbagi', plus: 'Untuk yang rajin posting', pro: 'Untuk kreator Hulhup' };

/** Kartu paket gaya halaman langganan: harga, tombol, daftar manfaat. Dipakai di halaman Paket dan popup. */
export function PlanCards({ d, reload, only }: { d: any; reload: () => void | Promise<void>; only?: string[] }) {
  const s = useStore(); const [busy, setBusy] = useState('');
  const act = d.plan !== 'free';
  const pend = (kind: string, item: string) => arr(d.pending).some((p: any) => p.kind === kind && p.item === item);
  const ask = async (kind: string, item: string) => {
    setBusy(kind + item);
    try { await Api.req('POST', '/me/plan/request', { kind, item }); toast('Permintaan dikirim. Sedang ditinjau.'); await reload(); } catch (e) { toast(s.err(e), { bad: true }); } finally { setBusy(''); }
  };
  const btn = (kind: string, item: string, label: string) => pend(kind, item)
    ? <div style={{ height: 52, borderRadius: 26, background: 'var(--soft)', color: 'var(--sub)', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Sedang ditinjau</div>
    : <PBtn loading={busy === kind + item} onClick={() => ask(kind, item)}>{label}</PBtn>;
  const plans = arr(d.catalog).filter((c: any) => c.kind === 'plan' && (!only || only.includes(c.key))), tops = arr(d.catalog).filter((c: any) => c.kind !== 'plan');
  const box = { background: 'var(--bg)', border: line, borderRadius: 28, marginBottom: 14, overflow: 'hidden' } as const;
  const feats = (items: string[], head: string) => <div style={{ padding: '16px 22px 20px', borderTop: line }}>
    <div style={{ fontWeight: 700, color: 'var(--sub)', marginBottom: 8 }}>{head}</div>
    {items.map((t) => <div key={t} style={{ display: 'flex', gap: 10, padding: '5px 0', lineHeight: 1.4 }}><Icon n="check_rounded" size={19} color="var(--sub)" /><span>{t}</span></div>)}</div>;
  return <>
    {!only ? <div style={box}><div style={{ padding: '22px 22px 18px' }}>
      <div style={{ fontWeight: 800, fontSize: 24 }}>Gratis</div><div style={{ color: 'var(--sub)', marginTop: 4 }}>{SUB.free}</div>
      {!act ? <div style={{ marginTop: 14, fontWeight: 700, color: 'var(--sub)' }}>Paket kamu sekarang</div> : null}</div>
      {feats(FEATS.free(d, null), 'Yang kamu dapat:')}</div> : null}
    {plans.map((p: any) => {
      const pct = p.discount > 0 && p.price > 0 ? Math.round((p.discount / p.price) * 100) : 0, mine = d.plan === p.key, canRenew = mine && (d.expiring || d.days_left <= 15);
      return <div key={p.key} style={box}><div style={{ padding: '22px 22px 18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ fontWeight: 800, fontSize: 24 }}>{p.label}</span>{p.key === 'pro' ? <Icon n="verified_rounded" size={22} color="#8B5CF6" /> : null}</div>
        <div style={{ color: 'var(--sub)', marginTop: 4 }}>{SUB[p.key] ?? ''}</div>
        <div style={{ marginTop: 16, padding: '14px 16px', borderRadius: 18, border: '1.5px solid var(--ink)', background: 'var(--soft)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 22 }}>
            {pct ? <span style={{ background: 'var(--bg)', borderRadius: 8, padding: '2px 8px', fontWeight: 800, fontSize: 12.5 }}>Hemat {pct}%</span> : null}
            {p.discount > 0 ? <span style={{ color: 'var(--sub)', textDecoration: 'line-through' }}>{rp(p.price)}</span> : null}</div>
          <div style={{ fontWeight: 800, fontSize: 24, marginTop: 2 }}>{rp(p.now)}</div>
          <div style={{ color: 'var(--sub)', fontSize: 13.5 }}>Bulan pertama{p.next !== p.now ? ` · selanjutnya ${rp(p.next)}` : ''}</div></div>
        <div style={{ marginTop: 14 }}>{mine && !canRenew ? <div style={{ height: 52, borderRadius: 26, background: 'var(--soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800 }}>Paket aktif</div>
          : btn(mine ? 'renew' : 'plan', p.key, mine ? `Perpanjang paket ${p.label}` : act ? `Ganti ke paket ${p.label}` : `Dapatkan paket ${p.label}`)}</div>
        <div style={{ textAlign: 'center', color: 'var(--sub)', fontSize: 13.5, marginTop: 10 }}>Diproses admin Hulhup</div></div>
        {feats(FEATS[p.key]?.(d, p) ?? [], p.key === 'pro' ? 'Semua yang ada di Plus, ditambah:' : 'Semua fitur paket Gratis, ditambah:')}</div>;
    })}
    {act && !only && tops.length ? <div style={box}><div style={{ padding: '22px 22px 6px', fontWeight: 800, fontSize: 20 }}>Top up</div>
      {tops.map((t: any) => <div key={t.key} style={{ padding: '14px 22px', borderTop: line, display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1 }}><div style={{ fontWeight: 700 }}>{t.label}</div><div style={{ color: 'var(--sub)', fontSize: 13.5 }}>{t.discount > 0 ? <s>{rp(t.price)}</s> : null} {rp(t.now)}</div></div>
        <div style={{ width: 120 }}>{btn(t.kind, t.key, 'Ajukan')}</div></div>)}</div> : null}
  </>;
}

/** Popup penuh tiap kali masuk (ada tombol X). Muncul untuk akun yang ikut uji coba / sudah di-launch, bila paketnya gratis atau hampir habis, dan admin menyalakan popup. */
export function PlanPopup() {
  const s = useStore(); const [d, setD] = useState<any>(null); const ran = useRef(false);
  const load = () => Api.req('GET', '/me/plan').then((j) => setD(j && { ...j, catalog: arr(j.catalog), pending: arr(j.pending) })).catch(() => {});
  const path = usePathname() || ''; const onAuth = path.startsWith('/login') || path.startsWith('/recover');
  useEffect(() => {
    if (!s.me) { ran.current = false; setD(null); return; }
    if (ran.current || onAuth) return; ran.current = true;
    Api.req('GET', '/me/plan').then((j) => { if (j?.beta && j.popup && (j.plan === 'free' || j.expiring)) setD({ ...j, catalog: arr(j.catalog), pending: arr(j.pending) }); }).catch(() => {});
  }, [s.me?.username, onAuth]);
  if (!d || onAuth) return null;
  return <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'var(--soft)', overflowY: 'auto', paddingTop: 'env(safe-area-inset-top)' }}>
    <div style={{ maxWidth: 520, margin: '0 auto', padding: '8px 16px calc(40px + env(safe-area-inset-bottom))' }}>
      <button className="tap" aria-label="Tutup" onClick={() => setD(null)} style={{ width: 44, height: 44, borderRadius: 22, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon n="close_rounded" size={26} /></button>
      <div style={{ textAlign: 'center', fontWeight: 800, fontSize: 24, lineHeight: 1.3, padding: '4px 20px 18px' }}>{d.expiring ? 'Paketmu hampir habis' : 'Lebih banyak kuota, lebih bebas berbagi'}</div>
      <PlanCards d={d} reload={load} only={['plus', 'pro']} />
    </div></div>;
}
