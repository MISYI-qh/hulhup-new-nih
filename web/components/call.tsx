'use client';
// Layar panggilan suara (keluar, masuk, aktif, berakhir) + pemantau panggilan masuk lewat polling. Spesifikasi: docs/calls.md.
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Avatar } from './rich';
import { sheet, toast } from './ui';
import { useStore } from '@/lib/store';
import { cerr, mmss, useChatKey, useNow } from '@/lib/chatlib';
import { INCOMING_MS, RETRY, answerCall, canPickSpeaker, closeEnded, fetchIncoming, hangup, outputs, redial, rejectCall, ringIncoming, setSpeaker, toggleMute, useCall, type CallSt } from '@/lib/call';

// Ikon sama dengan aplikasi Android (Icon.tsx / lib/icons.ts).
function Btn({ on, color, label, onClick, children, big }: { on?: boolean; color?: string; label: string; onClick: () => void; children: React.ReactNode; big?: boolean }) {
  const z = big ? 64 : 58;
  return <button className="tap" aria-label={label} aria-pressed={on === undefined ? undefined : on} onClick={onClick} style={{ display: 'grid', justifyItems: 'center', gap: 8, color: '#fff', fontSize: 12, fontWeight: 700, minWidth: 72 }}>
    <span style={{ width: z, height: z, borderRadius: '50%', display: 'grid', placeItems: 'center', background: color ?? (on ? '#fff' : 'rgba(255,255,255,.16)'), color: on && !color ? '#111' : '#fff' }}>{children}</span>{label}</button>;
}
const RED = '#ef4444', GREEN = '#22c55e';

function Screen({ c }: { c: CallSt }) {
  const s = useStore(); const t = s.t; const now = useNow(1000);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => { const a = audio.current; if (!a) return; if (a.srcObject !== c.remote) a.srcObject = c.remote; if (c.remote) a.play().catch(() => {}); }, [c.remote]);
  useEffect(() => { const a = audio.current as any; if (a?.setSinkId) a.setSinkId(c.sink || '').catch(() => {}); }, [c.sink, c.remote]);
  useEffect(() => { if (c.phase !== 'ringing') return; const v = () => navigator.vibrate?.([450, 250, 450]); v(); const i = setInterval(v, 2200); return () => { clearInterval(i); navigator.vibrate?.(0); }; }, [c.phase]);
  useEffect(() => { if (c.phase === 'ended') { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') closeEnded(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); } }, [c.phase]);

  const ended = c.phase === 'ended', ring = c.phase === 'ringing', retry = ended && c.mine && RETRY.includes(c.reason);
  const endKey = c.reason === 'rejected' ? (c.mine ? 'call_rejected' : 'call_ended') : c.reason === 'busy' ? 'call_busy'
    : c.reason === 'missed' ? (c.mine ? (c.rang ? 'call_no_answer' : 'call_unreachable') : 'call_missed') : c.reason === 'network' ? 'call_lost' : 'call_ended';
  const status = ended ? t(endKey) : ring ? t('call_in_voice') : c.phase === 'calling' ? t(c.rang ? 'call_ringing' : 'call_calling')
    : c.phase === 'connecting' ? t('call_connecting') : mmss(Math.max(0, (now - c.since) / 1000));

  const pickSpeaker = async () => {
    if (!canPickSpeaker()) { toast(t('call_speaker_no')); return; }
    const list = await outputs();
    await sheet<string>((close) => <div><div className="sh-t" style={{ marginBottom: 12 }}>{t('call_speaker')}</div>
      {[{ deviceId: '', label: t('call_default') } as { deviceId: string; label: string }, ...list.filter((d) => d.deviceId !== 'default').map((d) => ({ deviceId: d.deviceId, label: d.label || t('call_speaker') }))].map((d) =>
        <button key={d.deviceId || 'def'} className="tap opt" onClick={() => { setSpeaker(d.deviceId); close(d.deviceId); }}><Icon n={c.sink === d.deviceId ? 'check_circle_outline_rounded' : 'volume_up_rounded'} size={22} /><span style={{ flex: 1 }}>{d.label}</span></button>)}</div>);
  };
  const say = (p: Promise<unknown>) => { p.catch((e) => toast(cerr(s, e), { bad: true })); };

  return <div role="dialog" aria-modal="true" aria-label={c.peer.name} style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'radial-gradient(circle at 50% 45%, #26263a 0%, #101018 70%)', color: '#fff', overflow: 'hidden', display: 'flex', flexDirection: 'column', alignItems: 'center', userSelect: 'none' }}>
    <audio ref={audio} autoPlay />
    <div style={{ width: '100%', textAlign: 'center', padding: 'calc(18px + env(safe-area-inset-top)) 24px 0' }}>
      <div style={{ fontSize: 22, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.peer.name}</div>
      <div role="status" style={{ fontSize: 15, fontWeight: 700, opacity: .85, fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>{status}</div></div>
    <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}><Avatar url={c.peer.avatar} name={c.peer.name} size={124} /></div>
    <div style={{ width: '100%', maxWidth: 420, display: 'flex', justifyContent: 'space-evenly', alignItems: 'flex-start', minHeight: 90, padding: '0 8px calc(32px + env(safe-area-inset-bottom))' }}>
      {ended ? (retry ? <>
        <Btn label={t('call_close')} onClick={closeEnded}><Icon n="close_rounded" size={26} /></Btn>
        <Btn color={GREEN} label={t('call_again')} onClick={() => say(redial())}><Icon n="call_rounded" size={26} /></Btn></> : null)
        : ring ? <>
          <Btn big color={RED} label={t('call_decline')} onClick={rejectCall}><Icon n="call_end_rounded" size={28} /></Btn>
          <Btn big color={GREEN} label={t('call_answer')} onClick={() => say(answerCall())}><Icon n="call_rounded" size={28} /></Btn></>
        : <>
          <Btn on={c.muted} label={t(c.muted ? 'call_unmute' : 'call_mute')} onClick={toggleMute}><Icon n={c.muted ? 'mic_off_rounded' : 'mic_rounded'} size={26} /></Btn>
          <Btn on={!!c.sink} label={t('call_speaker')} onClick={pickSpeaker}><Icon n="volume_up_rounded" size={26} /></Btn>
          <Btn color={RED} label={t('call_end')} onClick={() => hangup('ended')}><Icon n="call_end_rounded" size={26} /></Btn></>}</div>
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
