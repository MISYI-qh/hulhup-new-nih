'use client';
// Layar panggilan suara/VC (keluar, masuk, aktif) + pemantau panggilan masuk lewat polling. Spesifikasi: docs/calls.md.
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Avatar } from './rich';
import { PhoneIc } from './chatui';
import { sheet, toast } from './ui';
import { useStore } from '@/lib/store';
import { cerr, mmss, useChatKey, useNow } from '@/lib/chatlib';
import { INCOMING_MS, answerCall, canPickSpeaker, closeEnded, fetchIncoming, flipCam, hangup, outputs, rejectCall, ringIncoming, setSpeaker, toggleCam, toggleFocus, toggleMute, toggleSwap, useCall, type CallSt } from '@/lib/call';

type P = { size?: number };
const sv = (size: number, children: React.ReactNode) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
const EndIc = ({ size = 26 }: P) => <span style={{ display: 'grid', transform: 'rotate(135deg)' }}><PhoneIc size={size} /></span>;
const MicOffIc = ({ size = 24 }: P) => sv(size, <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 12 5M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18" /></>);
const MicIc = ({ size = 24 }: P) => sv(size, <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>);
const CamOffIc = ({ size = 24 }: P) => sv(size, <><path d="M15 9.5V8a1.5 1.5 0 0 0-1.5-1.5H8M5 6.5h0A1.5 1.5 0 0 0 3.5 8v8A1.5 1.5 0 0 0 5 17.5h8.5A1.5 1.5 0 0 0 15 16v-1.5M15 11l5.5-3.2v8.4L15 13M3 3l18 18" /></>);
const FlipIc = ({ size = 24 }: P) => sv(size, <><path d="M4 8V6.5A1.5 1.5 0 0 1 5.5 5H9l1.2-1.6h3.6L15 5h3.5A1.5 1.5 0 0 1 20 6.5V8M4 16v1.5A1.5 1.5 0 0 0 5.5 19h13a1.5 1.5 0 0 0 1.5-1.5V16" /><path d="M8 12a4 4 0 0 1 7-2.6M16 12a4 4 0 0 1-7 2.6M15.5 7.5v2.2h-2.2M8.5 16.5v-2.2h2.2" /></>);
const FocusIc = ({ size = 22 }: P) => sv(size, <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" />);

function Vid({ stream, mirror, style }: { stream: MediaStream | null; mirror?: boolean; style?: React.CSSProperties }) {
  const r = useRef<HTMLVideoElement>(null);
  useEffect(() => { const v = r.current; if (!v) return; if (v.srcObject !== stream) v.srcObject = stream; if (stream) v.play().catch(() => {}); }, [stream]);
  return <video ref={r} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', background: '#000', transform: mirror ? 'scaleX(-1)' : undefined, ...style }} />;
}
const hasVideo = (m: MediaStream | null) => !!m && m.getVideoTracks().length > 0;

/** Layar kecil: ketuk = tukar, seret = pindah (menempel ke tepi kiri/kanan). */
function Pip({ stream, mirror, off, onTap, label }: { stream: MediaStream | null; mirror: boolean; off: boolean; onTap: () => void; label: string }) {
  const W = 104, H = 148, M = 12;
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({ x: Math.max(M, (typeof innerWidth === 'number' ? innerWidth : 400) - W - M), y: 84 }));
  const d = useRef<{ dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  const clamp = (x: number, y: number) => ({ x: Math.min(Math.max(M, x), innerWidth - W - M), y: Math.min(Math.max(M, y), innerHeight - H - M) });
  useEffect(() => { const f = () => setPos((p) => clamp(p.x, p.y)); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  return <div role="button" tabIndex={0} aria-label={label} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onTap(); }}
    onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); d.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, sx: e.clientX, sy: e.clientY, moved: false }; }}
    onPointerMove={(e) => { const s = d.current; if (!s) return; if (Math.abs(e.clientX - s.sx) + Math.abs(e.clientY - s.sy) > 6) s.moved = true; if (s.moved) setPos(clamp(e.clientX - s.dx, e.clientY - s.dy)); }}
    onPointerUp={() => { const s = d.current; d.current = null; if (!s) return; if (!s.moved) onTap(); else setPos((p) => ({ x: p.x + W / 2 < innerWidth / 2 ? M : innerWidth - W - M, y: p.y })); }}
    onPointerCancel={() => { d.current = null; }}
    style={{ position: 'absolute', left: pos.x, top: pos.y, width: W, height: H, borderRadius: 18, overflow: 'hidden', background: '#1c1c24', boxShadow: '0 6px 24px rgba(0,0,0,.45)', border: '1.5px solid rgba(255,255,255,.25)', touchAction: 'none', cursor: 'grab', zIndex: 3, transition: d.current ? 'none' : 'left .18s ease' }}>
    {off || !hasVideo(stream) ? <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', color: 'rgba(255,255,255,.7)' }}><CamOffIc size={26} /></div> : <Vid stream={stream} mirror={mirror} />}</div>;
}

function Btn({ on, danger, label, onClick, children, big }: { on?: boolean; danger?: boolean; label: string; onClick: () => void; children: React.ReactNode; big?: boolean }) {
  const z = big ? 64 : 56;
  return <button className="tap" aria-label={label} aria-pressed={on === undefined ? undefined : on} onClick={onClick} style={{ display: 'grid', justifyItems: 'center', gap: 6, color: '#fff', fontSize: 11.5, fontWeight: 700, minWidth: 64 }}>
    <span style={{ width: z, height: z, borderRadius: '50%', display: 'grid', placeItems: 'center', background: danger === true ? '#ef4444' : danger === false ? '#22c55e' : on ? '#fff' : 'rgba(255,255,255,.16)', color: on ? '#111' : '#fff' }}>{children}</span>{label}</button>;
}

function Screen({ c }: { c: CallSt }) {
  const s = useStore(); const t = s.t; const now = useNow(1000);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => { const a = audio.current; if (!a) return; if (a.srcObject !== c.remote) a.srcObject = c.remote; if (c.remote) a.play().catch(() => {}); }, [c.remote]);
  useEffect(() => { const a = audio.current as any; if (a?.setSinkId) a.setSinkId(c.sink || '').catch(() => {}); }, [c.sink, c.remote]);
  useEffect(() => { if (c.phase !== 'ringing') return; const v = () => navigator.vibrate?.([450, 250, 450]); v(); const i = setInterval(v, 2200); return () => { clearInterval(i); navigator.vibrate?.(0); }; }, [c.phase]);
  useEffect(() => { if (c.phase === 'ended') { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeEnded(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); } }, [c.phase]);

  const ended = c.phase === 'ended', ring = c.phase === 'ringing', active = c.phase === 'active', focus = c.focus && active && c.video;
  const status = ended ? t(({ rejected: c.mine ? 'call_rejected' : 'call_ended', busy: 'call_busy', missed: c.mine ? 'call_no_answer' : 'call_missed', network: 'call_lost' } as Record<string, string>)[c.reason] ?? 'call_ended')
    : ring ? t(c.video ? 'call_in_vc' : 'call_in_voice') : c.phase === 'calling' ? t('call_calling') : c.phase === 'connecting' ? t('call_connecting') : mmss(Math.max(0, (now - c.since) / 1000));
  const showVid = c.video && !ended && !ring;
  const main = c.swapped ? c.local : c.remote, mainOff = c.swapped ? c.camOff : false;
  const mainVideo = showVid && !mainOff && hasVideo(main);
  const pipStream = c.swapped ? c.remote : c.local;

  const pickSpeaker = async () => {
    const list = await outputs();
    await sheet<string>((close) => <div><div className="sh-t" style={{ marginBottom: 12 }}>{t('call_speaker')}</div>
      {[{ deviceId: '', label: t('call_default') } as { deviceId: string; label: string }, ...list.filter((d) => d.deviceId !== 'default').map((d) => ({ deviceId: d.deviceId, label: d.label || t('call_speaker') }))].map((d) =>
        <button key={d.deviceId || 'def'} className="tap opt" onClick={() => { setSpeaker(d.deviceId); close(d.deviceId); }}><Icon n={c.sink === d.deviceId ? 'check_circle_outline_rounded' : 'volume_up_rounded'} size={22} /><span style={{ flex: 1 }}>{d.label}</span></button>)}</div>);
  };
  const flip = () => { flipCam().catch((e) => toast(cerr(s, e), { bad: true })); };

  return <div role="dialog" aria-modal="true" aria-label={c.peer.name} style={{ position: 'fixed', inset: 0, zIndex: 1200, background: '#0b0b10', color: '#fff', overflow: 'hidden', display: 'flex', flexDirection: 'column', userSelect: 'none' }}>
    <audio ref={audio} autoPlay />
    {mainVideo ? <div style={{ position: 'absolute', inset: 0 }}><Vid stream={main} mirror={c.swapped && c.facing === 'user'} /></div> : null}
    {mainVideo ? null : <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', alignContent: 'center', gap: 14, textAlign: 'center', padding: '0 24px', background: 'radial-gradient(circle at 50% 35%, #26263a 0%, #0b0b10 70%)' }}>
      <div style={{ display: 'grid', justifyItems: 'center', gap: 14, marginTop: -60 }}><Avatar url={c.peer.avatar} name={c.peer.name} size={132} /></div></div>}
    {focus ? <button aria-label={t('call_unfocus')} onClick={toggleFocus} style={{ position: 'absolute', inset: 0, zIndex: 2, cursor: 'pointer' }}><span style={{ position: 'absolute', left: 0, right: 0, bottom: 'calc(18px + env(safe-area-inset-bottom))', fontSize: 12, fontWeight: 700, opacity: .6 }}>{t('call_focus_hint')}</span></button> : null}
    {!focus ? <div style={{ position: 'relative', zIndex: 2, display: 'flex', alignItems: 'flex-start', gap: 8, padding: 'calc(18px + env(safe-area-inset-top)) 16px 0', textShadow: '0 1px 8px rgba(0,0,0,.6)' }}>
      <div style={{ flex: 1, minWidth: 0, textAlign: mainVideo ? 'left' : 'center', paddingLeft: mainVideo ? 0 : 40 }}>
        <div style={{ fontSize: 22, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.peer.name}</div>
        <div style={{ fontSize: 15, fontWeight: 600, opacity: .85, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>{status}</div></div>
      {active && c.video ? <button className="tap" aria-label={t('call_focus')} onClick={toggleFocus} style={{ display: 'grid', justifyItems: 'center', gap: 2, width: 40, color: '#fff', fontSize: 10, fontWeight: 700 }}><FocusIc />{t('call_focus')}</button> : <span style={{ width: 40 }} />}</div> : null}
    {showVid && c.local ? <Pip stream={pipStream} mirror={!c.swapped ? c.facing === 'user' : false} off={c.swapped ? false : c.camOff} onTap={toggleSwap} label={t('call_swap')} /> : null}
    <div style={{ flex: 1 }} />
    {!focus && !ended ? <div style={{ position: 'relative', zIndex: 2, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14, padding: '16px 12px calc(28px + env(safe-area-inset-bottom))', background: mainVideo ? 'linear-gradient(transparent, rgba(0,0,0,.55))' : undefined }}>
      {ring ? <>
        <Btn big danger label={t('call_decline')} onClick={rejectCall}><EndIc /></Btn>
        <Btn big danger={false} label={t('call_answer')} onClick={() => { answerCall().catch((e) => toast(cerr(s, e), { bad: true })); }}>{c.video ? <Icon n="videocam_rounded" size={28} /> : <PhoneIc size={26} />}</Btn></>
        : <>
          <Btn on={c.muted} label={t(c.muted ? 'call_unmute' : 'call_mute')} onClick={toggleMute}>{c.muted ? <MicOffIc /> : <MicIc />}</Btn>
          {c.video ? <Btn on={c.camOff} label={t(c.camOff ? 'call_cam_on' : 'call_cam_off')} onClick={toggleCam}>{c.camOff ? <CamOffIc /> : <Icon n="videocam_rounded" size={24} />}</Btn> : null}
          {c.video ? <Btn label={t('call_flip')} onClick={flip}><FlipIc /></Btn> : null}
          {canPickSpeaker() ? <Btn on={!!c.sink} label={t('call_speaker')} onClick={pickSpeaker}><Icon n="volume_up_rounded" size={24} /></Btn> : null}
          <Btn danger label={t('call_end')} onClick={() => hangup('ended')}><EndIc /></Btn></>}</div> : null}
  </div>;
}

/** Dipasang sekali di layout: tampilkan layar panggilan dan polling /calls/incoming selama aplikasi terbuka. */
export function CallHost() {
  const s = useStore(); const key = useChatKey(); const c = useCall(); const me = s.me?.username; const ready = key.st === 'ready';
  useEffect(() => {
    if (!me || !ready) return; let off = false, busy = false;
    const run = async () => { if (busy) return; busy = true; try { const l = await fetchIncoming(); if (!off && l[0]) ringIncoming(l[0]); } catch { /* jaringan: coba lagi nanti */ } finally { busy = false; } };
    run(); const i = setInterval(run, INCOMING_MS); document.addEventListener('visibilitychange', run);
    return () => { off = true; clearInterval(i); document.removeEventListener('visibilitychange', run); };
  }, [me, ready]);
  return c ? <Screen c={c} /> : null;
}
