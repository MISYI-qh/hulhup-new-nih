'use client';
import { useEffect, useRef, useState } from 'react';
import { NeedLogin, Screen, useNav, useReady } from './shell';
import { Loader, PBtn, confirmDlg, toast } from './ui';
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
  const pending = (kind: string, item: string) => arr(d.pending).some((p: any) => p.kind === kind && p.item === item);
  const ask = async (kind: string, item: string) => {
    setBusy(kind + item);
    try { await Api.req('POST', '/me/plan/request', { kind, item }); toast('Permintaan dikirim. Sedang ditinjau.'); await load(); } catch (e) { toast(s.err(e), { bad: true }); } finally { setBusy(''); }
  };
  const showQr = async () => {
    try { const r = await fetch(API + '/pay/qr', { headers: Api.headers() }); if (!r.ok) throw 0; setQr(URL.createObjectURL(await r.blob())); } catch { toast('QR belum tersedia', { bad: true }); }
  };
  const act = d.plan !== 'free';
  const plans = d.catalog.filter((c: any) => c.kind === 'plan'), tops = d.catalog.filter((c: any) => c.kind !== 'plan');
  const price = (c: any) => <div style={{ marginTop: 6 }}>
    {c.discount > 0 ? <div style={{ color: 'var(--sub)', textDecoration: 'line-through', fontSize: 13 }}>{rp(c.price)}</div> : null}
    <div style={{ fontWeight: 800, fontSize: 18 }}>{rp(c.now)}</div>
    {c.discount > 0 ? <div style={{ color: 'var(--sub)', fontSize: 12.5 }}>Hemat {rp(c.discount)} · bulan berikutnya {rp(c.next)}</div> : c.kind === 'plan' ? <div style={{ color: 'var(--sub)', fontSize: 12.5 }}>Bulan berikutnya {rp(c.next)}</div> : null}
  </div>;
  const btn = (kind: string, item: string, label: string, disabled = false) => pending(kind, item)
    ? <div style={{ padding: '10px 16px', borderRadius: 999, background: 'var(--bg)', fontWeight: 800, fontSize: 13.5, color: 'var(--sub)' }}>Sedang ditinjau</div>
    : <PBtn loading={busy === kind + item} disabled={disabled} onClick={() => ask(kind, item)}>{label}</PBtn>;
  const c = d.costs[d.plan] ?? d.costs.pro;
  return <Screen title="Paket"><div className="pad" style={{ paddingBottom: 40 }}>
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ fontSize: 20 }}>Paket {PLAN_NAME[d.plan] ?? d.plan}</b>{d.plan === 'pro' ? <Icon n="verified_rounded" size={20} color="#8B5CF6" /> : null}</div>
      {act ? <>
        <div style={{ color: 'var(--sub)', marginTop: 4 }}>Berakhir {dt(d.ends_at)} ({d.days_left} hari lagi)</div>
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
      <div style={{ color: 'var(--sub)', fontSize: 13.5, marginTop: 6, lineHeight: 1.6 }}>Foto: {c.photo} · Video ≤15 dtk: {c.v15} · ≤30 dtk: {c.v30} · ≤45 dtk: {c.v45}<br />Video maksimal {d.max_video_secs} detik. Hapus post dalam 10 hari: kuota kembali. Lewat itu, kuota hangus.</div>
    </div> : null}

    <div style={{ fontWeight: 800, margin: '18px 4px 8px' }}>Pilih paket</div>
    {plans.map((p: any) => <div key={p.key} style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><b style={{ fontSize: 18 }}>{p.label}</b>{p.key === 'pro' ? <Icon n="verified_rounded" size={18} color="#8B5CF6" /> : null}</div>
      <div style={{ color: 'var(--sub)', fontSize: 13.5, marginTop: 6, lineHeight: 1.6 }}>{p.quota} kuota foto/video per bulan · {p.tokens} token ddouq per 2 hari{p.key === 'pro' ? ' · centang ungu' : ''}</div>
      {price(p)}
      <div style={{ marginTop: 12 }}>{d.plan === p.key ? (d.expiring || d.days_left <= 15 ? btn('renew', p.key, 'Perpanjang') : <div style={{ color: 'var(--sub)', fontWeight: 700 }}>Paket aktif</div>) : btn('plan', p.key, act ? 'Ganti ke ' + p.label : 'Ajukan ' + p.label)}</div>
    </div>)}

    {act ? <><div style={{ fontWeight: 800, margin: '18px 4px 8px' }}>Top up</div>
      {tops.map((t: any) => <div key={t.key} style={card}>
        <b>{t.label}</b>{price(t)}
        <div style={{ marginTop: 12 }}>{btn(t.kind, t.key, 'Ajukan')}</div>
      </div>)}</> : null}

    {d.qr ? <div style={card}>
      <b>Pembayaran</b><div style={{ color: 'var(--sub)', fontSize: 13.5, margin: '6px 0 10px' }}>Setelah mengajukan, bayar lewat QR lalu tunggu admin menyetujui.</div>
      {qr ? <img src={qr} alt="QR pembayaran" style={{ width: '100%', maxWidth: 320, borderRadius: 16, display: 'block', margin: '0 auto' }} /> : <PBtn onClick={showQr}>Tampilkan QR</PBtn>}
    </div> : null}
    <div style={{ color: 'var(--sub)', fontSize: 12.5, lineHeight: 1.5, padding: '0 4px' }}>Permintaan ditinjau manual oleh admin Hulhup. Fitur ini masih uji coba.</div>
  </div></Screen>;
}

/** Iklan popup saat aplikasi dibuka: isi manfaat paket. Sehari sekali, ada tombol X. */
export function PlanPopup() {
  const s = useStore(); const n = useNav(); const [d, setD] = useState<any>(null); const ran = useRef(false);
  useEffect(() => {
    if (!s.me || ran.current) return; ran.current = true;
    let seen = ''; try { seen = localStorage.getItem('plan_pop') || ''; } catch {}
    const today = new Date().toDateString(); if (seen === today) return;
    Api.req('GET', '/me/plan').then((j) => { if (j.beta && (j.plan === 'free' || j.expiring)) { setD(j); try { localStorage.setItem('plan_pop', today); } catch {} } }).catch(() => {});
  }, [s.me?.username]);
  if (!d) return null;
  const plus = d.catalog.find((c: any) => c.key === 'plus'), pro = d.catalog.find((c: any) => c.key === 'pro');
  return <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
    <div style={{ background: 'var(--bg)', color: 'var(--ink)', borderRadius: 28, padding: 22, width: '100%', maxWidth: 380, position: 'relative' }}>
      <button className="tap" aria-label="Tutup" onClick={() => setD(null)} style={{ position: 'absolute', top: 12, right: 12, width: 36, height: 36, borderRadius: 18, background: 'var(--soft)' }}><Icon n="close_rounded" size={20} /></button>
      <div style={{ fontWeight: 800, fontSize: 21, paddingRight: 40 }}>{d.expiring ? 'Paketmu hampir habis' : 'Dapatkan lebih banyak di Hulhup'}</div>
      <div style={{ color: 'var(--sub)', lineHeight: 1.7, marginTop: 12, fontSize: 14.5 }}>
        {plus ? <div><b style={{ color: 'var(--ink)' }}>Plus</b> · {plus.quota} kuota foto/video, {plus.tokens} token ddouq</div> : null}
        {pro ? <div><b style={{ color: 'var(--ink)' }}>Pro</b> · {pro.quota} kuota, {pro.tokens} token, centang ungu <Icon n="verified_rounded" size={15} color="#8B5CF6" /></div> : null}
        <div>Video sampai 45 detik, kuota terbawa saat diperpanjang.</div>
      </div>
      <div style={{ marginTop: 18 }}><PBtn onClick={() => { setD(null); n.push('/plan'); }}>{d.expiring ? 'Perpanjang' : 'Lihat paket'}</PBtn></div>
    </div>
  </div>;
}

const inp = { width: '100%', padding: '10px 12px', borderRadius: 14, background: 'var(--bg)', marginTop: 4 } as const;
/** Tab admin: tinjau permintaan, atur harga/diskon, akun uji coba, QR pembayaran. */
export function PlansAdmin() {
  const s = useStore(); const [d, setD] = useState<any>(null); const [beta, setBeta] = useState('');
  const load = () => Api.req('GET', '/admin/plans').then((j) => { setD(j && { ...j, catalog: arr(j.catalog), requests: arr(j.requests) }); setBeta(arr(j?.beta).join(', ')); }).catch((e) => toast(s.err(e), { bad: true }));
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast(ok); load(); } catch (e) { toast(s.err(e), { bad: true }); } };
  if (!d) return <Loader k="form" />;
  const item = (r: any) => `${r.kind === 'plan' ? 'Ajukan' : r.kind === 'renew' ? 'Perpanjang' : 'Top up'} ${d.catalog.find((c: any) => c.key === r.item)?.label ?? r.item}`;
  return <div>
    <b style={{ display: 'block', margin: '4px 4px 8px' }}>Permintaan masuk ({d.requests.length})</b>
    {d.requests.length === 0 ? <div style={{ ...card, color: 'var(--sub)' }}>Tidak ada permintaan.</div> : d.requests.map((r: any) => <div key={r.id} style={card}>
      <div><b>{r.name}</b> <span style={{ color: 'var(--sub)' }}>@{r.user}</span></div>
      <div style={{ marginTop: 4 }}>{item(r)} · {rp(r.price)}</div><div style={{ color: 'var(--sub)', fontSize: 12.5 }}>{dt(r.created)}</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <PBtn onClick={() => run(() => Api.req('POST', `/admin/plans/requests/${r.id}/approve`), 'Disetujui')}>Setujui</PBtn>
        <PBtn ghost onClick={() => run(() => Api.req('POST', `/admin/plans/requests/${r.id}/reject`), 'Ditolak')}>Tolak</PBtn>
      </div>
    </div>)}

    <b style={{ display: 'block', margin: '18px 4px 8px' }}>Harga & diskon</b>
    {d.catalog.map((c: any) => <CatalogEdit key={c.key + c.price + c.discount + c.label} c={c} save={(b) => run(() => Api.req('PUT', `/admin/plans/catalog/${c.key}`, b), 'Tersimpan')} />)}

    <b style={{ display: 'block', margin: '18px 4px 8px' }}>Akun uji coba</b>
    <div style={card}>
      <div style={{ color: 'var(--sub)', fontSize: 13 }}>Hanya akun ini yang melihat paket. Pisahkan dengan koma.</div>
      <input value={beta} onChange={(e) => setBeta(e.target.value)} style={inp} />
      <div style={{ marginTop: 10 }}><PBtn onClick={() => run(() => Api.req('PUT', '/admin/plans/beta', { users: beta.split(/[ ,]+/).filter(Boolean) }), 'Tersimpan')}>Simpan</PBtn></div>
    </div>

    <b style={{ display: 'block', margin: '18px 4px 8px' }}>Beri paket langsung</b>
    <GrantBox run={run} />

    <b style={{ display: 'block', margin: '18px 4px 8px' }}>QR pembayaran</b>
    <div style={card}>
      <div style={{ color: 'var(--sub)', fontSize: 13, marginBottom: 10 }}>{d.qr_has ? 'Gambar QR tersimpan.' : 'Belum ada gambar.'} Tampil ke pengguna hanya kalau dinyalakan.</div>
      <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; run(async () => { const r = await fetch(API + '/admin/plans/qr', { method: 'POST', headers: Api.headers(f.type), body: f }); if (!r.ok) throw new Error('bad'); }, 'QR diunggah'); }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <PBtn disabled={!d.qr_has} onClick={() => run(() => Api.req('PUT', '/admin/plans/qr', { on: !d.qr_on }), d.qr_on ? 'QR disembunyikan' : 'QR ditampilkan')}>{d.qr_on ? 'Sembunyikan' : 'Tampilkan'}</PBtn>
        {d.qr_has ? <PBtn ghost onClick={async () => { if (await confirmDlg('Hapus QR', 'Gambar QR dihapus.', 'Hapus', true)) run(() => Api.req('DELETE', '/admin/plans/qr'), 'QR dihapus'); }}>Hapus</PBtn> : null}
      </div>
    </div>

    <b style={{ display: 'block', margin: '18px 4px 8px' }}>Paket aktif ({d.subs.filter((x: any) => x.active).length})</b>
    {d.subs.map((x: any) => <div key={x.user} style={{ ...card, padding: 12 }}><b>@{x.user}</b> · {PLAN_NAME[x.plan] ?? x.plan} · {x.active ? 'sampai ' + dt(x.end_at) : 'habis ' + dt(x.end_at)}</div>)}
  </div>;
}
function CatalogEdit({ c, save }: { c: any; save: (b: any) => void }) {
  const [f, setF] = useState({ label: c.label, price: String(c.price), discount: String(c.discount), next_price: c.next == null ? '' : String(c.next), quota: String(c.quota), tokens: String(c.tokens), amount: String(c.amount), active: c.active });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const row = (k: string, l: string) => <label style={{ display: 'block', fontSize: 12.5, color: 'var(--sub)', marginTop: 8 }}>{l}<input value={(f as any)[k]} onChange={set(k)} inputMode={k === 'label' ? 'text' : 'numeric'} style={inp} /></label>;
  return <div style={card}>
    <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{c.key}</b><label style={{ fontSize: 13 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> aktif</label></div>
    {row('label', 'Nama')}{row('price', 'Harga asli (Rp)')}{row('discount', 'Diskon (Rp)')}{row('next_price', 'Harga bulan berikutnya (Rp)')}
    {c.kind === 'plan' ? <>{row('quota', 'Kuota per bulan')}{row('tokens', 'Token ddouq per 2 hari')}</> : row('amount', 'Jumlah yang ditambah')}
    <div style={{ color: 'var(--sub)', fontSize: 12.5, marginTop: 8 }}>Tampil ke pengguna: {rp(Math.max(0, +f.price - +f.discount))}</div>
    <div style={{ marginTop: 10 }}><PBtn onClick={() => save({ ...f, price: +f.price, discount: +f.discount, next_price: f.next_price === '' ? null : +f.next_price, quota: +f.quota, tokens: +f.tokens, amount: +f.amount })}>Simpan</PBtn></div>
  </div>;
}
function GrantBox({ run }: { run: (fn: () => Promise<any>, ok: string) => void }) {
  const [u, setU] = useState(''); const [p, setP] = useState('plus');
  return <div style={card}>
    <input value={u} onChange={(e) => setU(e.target.value)} placeholder="username" style={inp} />
    <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>{['free', 'plus', 'pro'].map((k) => <button key={k} className="tap" onClick={() => setP(k)} style={{ padding: '8px 14px', borderRadius: 999, fontWeight: 800, background: p === k ? 'var(--ink)' : 'var(--bg)', color: p === k ? 'var(--bg)' : 'var(--ink)' }}>{PLAN_NAME[k]}</button>)}</div>
    <div style={{ marginTop: 10 }}><PBtn onClick={() => run(() => Api.req('POST', '/admin/plans/grant', { username: u.trim().replace(/^@/, ''), plan: p }), 'Paket diberikan')}>Berikan 30 hari</PBtn></div>
  </div>;
}
