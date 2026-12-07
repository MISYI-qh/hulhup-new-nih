// Kirim email lewat Resend. Kunci API hanya dari env server (RESEND_API_KEY), tidak pernah di frontend/repo.
const FROM = process.env.MAIL_FROM || 'Hulhup <hello@hulhup.my.id>';
export const outbox = []; // dipakai tes (tanpa kunci)
export async function sendMail({ to, subject, text, html }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { if (process.env.PGLITE) { outbox.push({ to, subject, text }); return true; } throw new Error('mail_not_configured'); }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject, text, html }), signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('mail_failed_' + r.status + ' ' + String(j.message || j.name || '').slice(0, 120));
  console.error('mail_sent', r.status, j.id || ''); // id bisa dicari di dasbor Resend
  return true;
}
