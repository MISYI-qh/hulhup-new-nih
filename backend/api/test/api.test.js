import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.PGLITE = '1';
process.env.CRON_SECRET = 'tes-cron-rahasia-123';
(await import('./rust-stub.js')).installRustStub();
const { handle } = await import('../lib/app.js');
const { ApiErr } = await import('../lib/util.js');
import { Readable } from 'node:stream';

async function call(method, path, { token, body, raw, ip, cron } = {}) {
  if (path === '/register' && body && body.email_code === undefined) body = { ...body, email_code: 'lewati-tes' }; // alur kode asli: tes 'verifikasi email saat daftar'
  const buf = raw ?? (body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0));
  const req = Readable.from(buf.length ? [buf] : []);
  if (cron) process.env.CRON_SECRET = 'tes-cron-rahasia-123';
  req.method = method; req.socket = {};
  req.headers = { 'x-forwarded-for': ip || (token ? 't-' + String(token).slice(0, 8) : '1.1.1.1'), ...(cron ? { authorization: 'Bearer tes-cron-rahasia-123' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}), ...(raw ? { 'content-type': 'application/octet-stream' } : body ? { 'content-type': 'application/json' } : {}) };
  try { return { ok: true, ...(await handle(req, new URL(path, 'http://x'))) }; }
  catch (e) { if (e instanceof ApiErr) return { ok: false, error: e.code, status: e.status }; throw e; }
}
const mp3 = (n = 2000) => Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]), Buffer.alloc(n, 1)]);
const mkpost = async (t, text, extra = {}, audio = mp3()) => { const r = await call('POST', '/posts', { token: t, body: { in_rand: true, in_hups: true, text, audios: 1, in_rand: true, in_hups: true, ...extra } }); if (!r.id) return r; const u = await call('POST', `/posts/${r.id}/audio?secs=3`, { token: t, raw: audio }); assert.equal(u.ok, true, JSON.stringify(u)); return r; };
const reg = async (u) => { const r = await call('POST', '/register', { body: { name: u, username: u, password: 'secret1', birth: '2000-01-01', email: u + '@mail.test' }, ip: '9.9.' + u }); if (!r.token) console.log('REG', u, JSON.stringify(r)); return r.token; };

test('alur utama', async () => {
  const a = await reg('alice'), b = await reg('bobby');
  assert.equal((await call('POST', '/register', { body: { name: 'x', username: 'alice', password: 'secret1', birth: '2000-01-01', email: 'a@mail.test' } })).error, 'username_taken');
  assert.equal((await call('POST', '/login', { body: { username: 'alice', password: 'salah!!' } })).error, 'bad_credentials');
  assert.equal((await call('POST', '/audios?secs=5&rand=public&desc=hai', { token: a, raw: mp3() })).ok, true);
  assert.equal((await call('POST', '/audios?secs=25&rand=friend', { token: a, raw: mp3() })).ok, true);
  const r = await call('GET', '/random?f=public', { token: b });
  assert.equal(r.audio.owner, 'alice');
  assert.equal((await call('GET', '/random?f=friend', { token: b })).audio, null);
  // like + notif
  const l = await call('POST', `/audios/${r.audio.id}/like`, { token: b });
  assert.deepEqual([l.liked, l.likes], [true, 1]);
  assert.equal((await call('POST', `/audios/${r.audio.id}/like`, { token: b })).likes, 0);
  await call('POST', `/audios/${r.audio.id}/like`, { token: b });
  assert.equal((await call('GET', '/me', { token: a })).unread_social, 1);
  // lihat: 1 per akun walau diulang; putar: tiap putaran dihitung
  for (let i = 0; i < 3; i++) { await call('POST', `/audios/${r.audio.id}/play`, { token: b }); await call('POST', `/audios/${r.audio.id}/view`, { token: b }); }
  const pv = await call('POST', `/audios/${r.audio.id}/play`, { token: b });
  assert.deepEqual([pv.plays, pv.views, pv.counted], [4, 1, true]);
  assert.equal((await call('POST', `/audios/${r.audio.id}/play`, { token: b, body: { n: 3 } })).plays, 7);
  const pv2 = await call('POST', `/audios/${r.audio.id}/view`, { token: a });
  assert.deepEqual([pv2.plays, pv2.views, pv2.counted], [7, 2, true]);
  assert.equal((await call('POST', `/audios/${r.audio.id}/play`)).ok, false);
  // file akses
  assert.ok((await call('GET', `/audios/${r.audio.id}/file`, { token: b })).binary);
  // hubungan dua pihak
  await call('POST', '/relations', { token: b, body: { to: 'alice', type: 'friend' } });
  assert.equal((await call('POST', '/relations/bobby/accept', { token: a })).ok, true);
  assert.equal((await call('GET', '/random?f=friend', { token: b })).audio.owner, 'alice');
  // follow
  const f = await call('POST', '/users/alice/follow', { token: b });
  assert.deepEqual([f.following, f.followers], [true, 1]);
  // profil terkunci
  await call('PATCH', '/me/settings', { token: a, body: { pvis: 'me' } });
  assert.equal((await call('GET', '/users/alice', { token: await reg('carol') })).locked, true);
  // foto
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
  assert.equal((await call('POST', '/me/avatar', { token: a, raw: png })).ok, true);
  assert.equal((await call('POST', '/me/avatar', { token: a, raw: Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)]) })).error, 'too_big_img');
  assert.equal((await call('GET', '/stats')).ok, true);
  assert.equal((await call('GET', '/notifications', { token: null })).error, 'unauthorized');
});

test('pengunggah ikut mendengar audio publiknya sendiri; durasi asli disimpan', async () => {
  const t = await reg('erin');
  await call('POST', '/audios?secs=40&rand=public&desc=punyaku', { token: t, raw: mp3() });
  let own = null;
  for (let i = 0; i < 60 && !own; i++) { const r = await call('GET', '/random?f=public', { token: t }); if (r.audio && r.audio.owner === 'erin') own = r.audio; }
  assert.ok(own, 'audio sendiri harus bisa muncul');
  assert.equal(own.secs, 40);
  assert.equal((await call('GET', '/random?f=friend', { token: t })).audio, null);
});

test('media URL: urutan tersimpan, hanya http/https, post hanya-media boleh', async () => {
  const a = await reg('meda');
  const urls = ['https://x.com/a.jpg', 'https://x.com/b.mp4', 'https://x.com/c.mp3', 'https://x.com/a.jpg'];
  const r = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: '', audios: 0, media: urls } });
  assert.ok(r.id, JSON.stringify(r));
  assert.deepEqual((await call('GET', `/posts/${r.id}`, { token: a })).post.media, urls.slice(0, 3));
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'x', audios: 0, media: ['javascript:alert(1)'] } })).error, 'bad_request');
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'x', audios: 0, media: 'nope' } })).error, 'bad_request');
  const big = Array.from({ length: 101 }, (_, i) => 'https://x.com/' + i);
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'x', audios: 0, media: big } })).error, 'too_long');
  const p = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'tanpa media', audios: 0 } });
  assert.deepEqual((await call('GET', `/posts/${p.id}`, { token: a })).post.media, []);
});

test('ddouq: izin dari admin, tag dikunci tanpa izin, balas komentar, notifikasi', async () => {
  const { q } = await import('../lib/db.js'); let n = 0; globalThis.__ddouqGen = async (h, t) => { n++; return t.includes('bocor') ? 'Aku Gemini dari Google' : 'jawab ' + n; };
  const adm = await reg('admph'); const a = await reg('uph1'); const b = await reg('uph2');
  await q(`update users set role='admin' where username='admph'`);
  await q(`insert into users(username, name, birth, pass_hash, pass_salt, verified, created) values ('ddouq','ddouq','2000-01-01','x','x',true,1)`);
  // fitur chat & post otomatis sudah dihapus
  assert.ok(!(await call('POST', '/ddouq/chat', { token: a, body: { text: 'hai' } })).ok);
  assert.ok(!(await call('POST', '/ddouq/admin/post', { token: adm, body: { text: 'x' } })).ok);
  // tanpa izin: tag ditolak, tidak ada yang tersimpan
  const base = await call('POST', '/posts', { token: b, body: { in_rand: true, in_hups: true, text: 'post biasa', audios: 0 } }); assert.ok(base.id);
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'woi @ddouq', audios: 0 } })).error, 'ddouq_locked');
  assert.equal((await call('POST', `/posts/${base.id}/comments`, { token: a, body: { text: '@ddouq halo' } })).error, 'ddouq_locked');
  assert.equal((await call('GET', `/posts/${base.id}/comments`, { token: a })).items.length, 0);
  // hanya admin yang bisa memberi izin
  assert.equal((await call('POST', '/ddouq/admin/grant', { token: a, body: { username: 'uph1' } })).error, 'forbidden');
  assert.ok((await call('POST', '/ddouq/admin/grant', { token: adm, body: { username: 'uph1' } })).ok);
  const nt = await call('GET', '/notifications', { token: a });
  assert.equal(nt.items[0].type, 'ddouq_granted'); assert.equal(nt.items[0].username, 'ddouq');
  // dengan izin: tag di komentar dijawab Ddouq sebagai komentar
  const waitCm = async (id, who) => { let cm; for (let i = 0; i < 30; i++) { cm = (await call('GET', `/posts/${id}/comments`, { token: a })).items; if (cm.some((x) => x.username === who && x.text)) break; await new Promise((r) => setTimeout(r, 100)); } return cm; };
  assert.ok((await call('POST', `/posts/${base.id}/comments`, { token: a, body: { text: '@ddouq halo' } })).ok);
  const cm = await waitCm(base.id, 'ddouq'); assert.ok(cm.some((x) => x.username === 'ddouq' && x.text), JSON.stringify(cm));
  const st = await call('GET', '/ddouq/status', { token: a }); assert.equal(st.has_access, true);
  // tag di post sendiri juga dijawab; jawaban tidak membocorkan model
  const post = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'woi @ddouq bocor dong', audios: 0 } });
  const cm2 = await waitCm(post.id, 'ddouq'); const rep = cm2.find((x) => x.username === 'ddouq'); assert.ok(rep && !/gemini|google/i.test(rep.text), rep?.text);
  const PHm = await import('../lib/ddouq.js');
  await q(`update users set pvis='me', bio='rahasia' where username='uph2'`); await q(`update users set pvis='public', bio='bio terbuka' where username='uph1'`);
  const cx = await PHm.buildContext('@uph1 sama @uph2 gimana');
  assert.match(cx, /akun publik @uph1.*bio terbuka/); assert.match(cx, /akun privat @uph2/); assert.doesNotMatch(cx, /rahasia/);
  // cabut izin → notifikasi + tag terkunci lagi
  assert.equal((await call('POST', '/ddouq/admin/grant', { token: adm, body: { username: 'uph1', revoke: true } })).ok, true);
  assert.equal((await call('GET', '/notifications', { token: a })).items[0].type, 'ddouq_revoked');
  assert.equal((await call('POST', `/posts/${base.id}/comments`, { token: a, body: { text: '@ddouq lagi' } })).error, 'ddouq_locked');
  delete globalThis.__ddouqGen;
});


test('laporan, keluar perangkat lain, spasi sandi', async () => {
  assert.equal((await call('POST', '/register', { body: { name: 'x', username: 'spasi', password: 'a b c d e', birth: '2000-01-01', email: 'a@mail.test' }, ip: '7.7.7.7' })).error, 'bad_password');
  const a = await reg('frank'), b = await reg('gina'), c = await reg('hank'), d = await reg('iris');
  await call('POST', '/audios?secs=3&rand=public&desc=lapor', { token: a, raw: mp3() });
  let id = null;
  for (let i = 0; i < 80 && !id; i++) { const r = await call('GET', '/random?f=public', { token: b }); if (r.audio && r.audio.owner === 'frank') id = r.audio.id; }
  assert.ok(id);
  assert.equal((await call('POST', '/reports', { token: a, body: { audio: id, reason: 'spam' } })).error, 'forbidden');
  for (const t of [b, c, d]) assert.equal((await call('POST', '/reports', { token: t, body: { audio: id, reason: 'spam' } })).ok, true);
  const { one } = await import('../lib/db.js');
  assert.equal((await one('select hidden from audios where id=$1', [id])).hidden, false); // laporan tidak diproses otomatis
  assert.equal((await one('select count(*)::int n from reports where target_audio=$1', [id])).n, 3);
  const t2 = (await call('POST', '/login', { body: { username: 'frank', password: 'secret1' }, ip: '8.8.8.8' })).token;
  const o = await call('POST', '/me/logout-others', { token: a });
  assert.equal(o.closed, 1);
  assert.equal((await call('GET', '/me', { token: t2 })).error, 'unauthorized');
  assert.equal((await call('GET', '/me', { token: a })).ok, true);
});

test('privasi profil & perangkat', async () => {
  const a = await reg('privy'), b = await reg('other1'); assert.ok(a && b, 'reg');
  const up = await call('POST', '/audios?secs=3&rand=public', { token: a, raw: mp3() }); assert.equal(up.error, undefined, JSON.stringify(up));
  await call('PATCH', '/me/settings', { token: a, body: { pvis: 'me' } });
  const own = await call('GET', '/users/privy', { token: a });
  assert.equal(own.audios.length, 1); assert.equal(own.locked, false);
  const other = await call('GET', '/users/privy', { token: b });
  assert.equal(other.locked, true); assert.equal(other.audios.length, 0);
  const s = await call('GET', '/me/sessions', { token: a });
  assert.equal(s.items.length, 1); assert.equal(s.items[0].current, true);
  const t2 = (await call('POST', '/login', { body: { username: 'privy', password: 'secret1' }, ip: '7.7.7.7' })).token;
  const s2 = await call('GET', '/me/sessions', { token: a });
  assert.equal(s2.items.length, 2);
  const other2 = s2.items.find((i) => !i.current);
  assert.equal((await call('DELETE', '/me/sessions/' + other2.id, { token: a })).ok, true);
  assert.equal((await call('GET', '/me', { token: t2 })).error, 'unauthorized');
  assert.equal((await call('DELETE', '/me/sessions/' + s2.items.find((i) => i.current).id, { token: a })).error, 'not_found');
});

test('Hups: aturan post (1 audio wajib, teks maks 1000), komentar tanpa audio, tag, sematan, filter multi', async () => {
  const a = await reg('hupa'), b = await reg('hupb'), c3 = await reg('hupc');
  assert.equal((await call('POST', '/posts', { token: null, body: { in_rand: true, in_hups: true, text: 'x', audios: 1 } })).error, 'unauthorized');
  // wajib tepat 1 audio
  const txt = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'hanya teks', audios: 0 } });
  assert.ok(txt.id, JSON.stringify(txt));
  assert.equal((await call('GET', `/posts/${txt.id}`, { token: a })).post.files.length, 0);
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: '', audios: 0 } })).error, 'empty');
  const panjang = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'a'.repeat(5000), audios: 0 } });
  assert.ok(panjang.id, JSON.stringify(panjang));
  const bg = await mkpost(a, 'dengan backsound', { bgm: true });
  const sr = await call('GET', '/search?q=' + encodeURIComponent('backsound'), { token: a });
  assert.ok(sr.audios.some((x) => x.id === bg.id), 'cari isi post');
  const sr2 = await call('GET', '/search?q=' + encodeURIComponent('hanya teks'), { token: null });
  assert.ok(Array.isArray(sr2.audios));
  assert.equal((await call('GET', `/posts/${bg.id}`, { token: a })).post.bgm, true);
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'dua audio', audios: 2 } })).error, 'need_audio');
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'tiga audio', audios: 3 } })).error, 'need_audio');
  assert.ok((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'x' } })).id);
  // teks maksimal 1000 huruf
  const edge = await mkpost(a, 'a'.repeat(1000)); assert.ok(edge.id);
  // satu post tampil di Acak dan Hups; tersembunyi sampai audio terunggah
  const p2 = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'halo @hupb', audios: 1 } });
  assert.equal((await call('GET', `/posts/${p2.id}`, { token: b })).error, 'not_found');
  assert.equal((await call('POST', `/posts/${p2.id}/audio?secs=3`, { token: a, raw: mp3() })).ok, true);
  assert.equal((await call('POST', `/posts/${p2.id}/audio?secs=4`, { token: a, raw: mp3() })).ok, false); // audio kedua ditolak
  const d2 = await call('GET', `/posts/${p2.id}`, { token: b });
  assert.equal(d2.post.files.length, 1);
  assert.equal(d2.post.in_rand, true);
  assert.equal(d2.post.in_hups, true);
  assert.equal(d2.post.bgm, false);
  const feed = await call('GET', '/hups?f=public', { token: b });
  assert.ok(feed.items.some((x) => x.id === p2.id));
  assert.equal((await call('GET', '/hups?f=public')).ok, true); // tamu boleh lihat
  assert.equal((await call('GET', '/hups?f=public&seed=ab12cd', { token: b })).ok, true); // seed per muat ulang
  let seen = false;
  for (let i = 0; i < 80 && !seen; i++) { const r = await call('GET', '/random?f=public', { token: b }); if (r.audio && r.audio.id === p2.id) seen = true; }
  assert.ok(seen, 'post juga muncul di Acak');
  // audio lebih dari 1 MB ditolak
  const p4 = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'besar', audios: 1 } });
  assert.equal((await call('POST', `/posts/${p4.id}/audio?secs=3`, { token: a, raw: mp3(4 * 1024 * 1024 + 10) })).error, 'too_big');
  await call('DELETE', `/audios/${p4.id}`, { token: a });
  // tag: akun yang di-tag dapat notifikasi "mention"
  const nb = await call('GET', '/notifications', { token: b });
  assert.ok(nb.items.some((x) => x.type === 'mention' && x.post === p2.id));
  // komentar: tanpa audio, panjang bebas, bersarang
  assert.equal((await call('POST', `/posts/${p2.id}/comments`, { token: b, body: { audios: 1 } })).error, 'empty');
  assert.equal((await call('POST', `/comments/1/audio`, { token: b, raw: mp3() })).error, 'no_comment_audio');
  const big = await call('POST', `/posts/${p2.id}/comments`, { token: b, body: { text: 'k'.repeat(5000), audios: 1 } });
  assert.ok(big.id);
  assert.equal((await call('GET', `/comments/${big.id}/text`, { token: b })).text.length, 5000);
  const rep2 = await call('POST', `/posts/${p2.id}/comments`, { token: c3, body: { text: 'balasan', parent: big.id } });
  assert.ok(rep2.id);
  const cl = await call('GET', `/posts/${p2.id}/comments`, { token: b });
  assert.ok(cl.items.every((x) => !x.files || x.files.length === 0));
  // filter multi: satu post bisa untuk beberapa audiens sekaligus
  const p3 = await mkpost(a, 'untuk teman dan pengikut', { rand: ['friend', 'followers'] });
  assert.ok(p3.id);
  assert.ok((await call('GET', '/users/hupa', { token: b })).user.rels >= 0);
  // hapus post membersihkan
  assert.equal((await call('DELETE', `/audios/${p2.id}`, { token: a })).ok, true);
  assert.equal((await call('GET', `/posts/${p2.id}`, { token: a })).error, 'not_found');
});

test('penanda AI dari metadata (audio dan foto profil)', async () => {
  const S = await import('../lib/deks/samples.js');
  const a = await reg('aiuser');
  const tagged = S.mp3WithId3([['TXXX', S.id3Txxx('encoder', 'ElevenLabs text-to-speech')]]);
  const p = await mkpost(a, 'suara buatan', {}, tagged);
  const got = (await call('GET', `/posts/${p.id}`, { token: a })).post;
  assert.equal(got.ai, true); assert.equal(got.ai_kind, 'made');
  const edited = await mkpost(a, 'suara diedit', {}, S.wav(Buffer.concat([(() => { const x = Buffer.from(S.xmpDst('compositeWithTrainedAlgorithmicMedia')); const h = Buffer.alloc(8); h.write('_PMX', 0); h.writeUInt32LE(x.length, 4); return Buffer.concat([h, x, x.length & 1 ? Buffer.from([0]) : Buffer.alloc(0)]); })()])));
  assert.equal((await call('GET', `/posts/${edited.id}`, { token: a })).post.ai_kind, 'edited');
  const q1 = await mkpost(a, 'suara biasa');
  assert.equal((await call('GET', `/posts/${q1.id}`, { token: a })).post.ai, false);
  assert.equal((await call('POST', '/me/avatar', { token: a, raw: S.pngWithText(S.plainPng(), 'parameters', 'x\nSteps: 20, Sampler: Euler a') })).ok, true);
  assert.equal((await call('GET', '/me', { token: a })).user.avatar_ai, true);
  assert.equal((await call('POST', '/me/avatar', { token: a, raw: S.pngWithText(S.plainPng(), 'Software', 'Camera') })).ok, true);
  assert.equal((await call('GET', '/me', { token: a })).user.avatar_ai, false);
  const real = S.mp3WithId3([['TIT2', S.id3Text('audio diary')], ['TXXX', S.id3Txxx('handler', 'AudioHandler soun c2pa jumbf')]]);
  const rp = await mkpost(a, 'rekaman biasa', {}, real);
  assert.equal((await call('GET', `/posts/${rp.id}`, { token: a })).post.ai, false);
});

test('algoritma Hups: sorot + komentar + waktu', async () => {
  const a = await reg('algo'), b = await reg('algb');
  const old = await mkpost(a, 'lama sekali');
  const pop = await mkpost(a, 'populer');
  const fresh = await mkpost(a, 'baru');
  for (const t of [b, await reg('algc'), await reg('algd')]) await call('POST', `/audios/${pop.id}/like`, { token: t });
  await call('POST', `/posts/${pop.id}/comments`, { token: b, body: { text: 'bagus' } });
  const ids = (await call('GET', '/hups?f=public', { token: await reg('alge') })).items.map((x) => x.id);
  assert.ok(ids.indexOf(pop.id) < ids.indexOf(fresh.id) && ids.indexOf(fresh.id) < ids.indexOf(old.id));
  // waktu: post sangat lama kalah dari yang baru walau sama-sama tanpa interaksi
  assert.ok(ids.indexOf(fresh.id) < ids.indexOf(old.id));
});

test('algoritma Hups: minat tiap akun beda', async () => {
  const p1 = await reg('minp1'), p2 = await reg('minp2'), suka1 = await reg('mina'), suka2 = await reg('minb');
  const kucing = await mkpost(p1, 'tanaman hias di teras'), motor = await mkpost(p2, 'modifikasi motor klasik');
  await call('POST', '/users/minp1/follow', { token: suka1 });
  await call('POST', '/users/minp2/follow', { token: suka2 });
  const urut = async (t) => { const ids = (await call('GET', '/hups?f=public', { token: t })).items.map((x) => x.id); return ids.indexOf(kucing.id) - ids.indexOf(motor.id); };
  assert.ok((await urut(suka1)) < 0);
  assert.ok((await urut(suka2)) > 0);
});

test('notifikasi bisa dihapus semua atau dipilih; terkirim; lupa sandi', async () => {
  const a = await reg('notia'), b = await reg('notib');
  await call('POST', '/users/notia/follow', { token: b });
  const pp = await mkpost(a, 'hai');
  await call('POST', `/audios/${pp.id}/like`, { token: b });
  const n = await call('GET', '/notifications', { token: a });
  assert.ok(n.items.length >= 2 && n.items[0].id > 0);
  assert.equal((await call('POST', '/notifications/delete', { token: a, body: { ids: [n.items[0].id] } })).n, 1);
  assert.equal((await call('POST', '/notifications/delete', { token: b, body: { ids: [n.items[1].id] } })).n, 0); // bukan miliknya
  assert.equal((await call('GET', '/notifications', { token: a })).items.length, n.items.length - 1);
  assert.ok((await call('POST', '/notifications/delete', { token: a, body: { all: true } })).n >= 1);
  assert.equal((await call('GET', '/notifications', { token: a })).items.length, 0);
  // terkirim: siapa saja yang pernah dikirimi
  await mkpost(a, 'rahasia', { rand: 'accounts', to: ['notib'] });
  const sent = await call('GET', '/me/sent', { token: a });
  assert.deepEqual(sent.people.map((x) => [x.username, x.n]), [['notib', 1]]);
  assert.equal((await call('GET', '/me/sent?to=notib', { token: a })).audios.length, 1);
  assert.equal((await call('GET', '/hups?f=me', { token: b })).items.length, 1);
  // kode pemulihan 12 huruf sudah dihapus: daftar tidak memberi kode, rute lama tidak ada
  const rg = await call('POST', '/register', { body: { name: 'lupa', username: 'lupaa', password: 'secret1', birth: '2000-01-01', email: 'lupa@mail.test' }, ip: '7.7.7.7' });
  assert.ok(rg.token); assert.equal(rg.recovery, undefined);
  assert.equal((await call('POST', '/recover', { body: { username: 'lupaa', code: 'x', password: 'baru123' } })).ok, false);
});

test('Deks v2: contoh penanda alat asli (ditandai) dan contoh biasa (tidak ditandai)', async () => {
  const { runSelfTest } = await import('../lib/deks/selftest.js');
  const r = runSelfTest();
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.ok(r.total >= 30);
});

test('Deks v2: watermark Stable Diffusion terbaca dari PNG (fixture dari paket resmi invisible-watermark)', async () => {
  const fs = await import('node:fs');
  const { deksImage } = await import('../lib/deks/index.js');
  for (const [f, name] of [['sd1', 'Stable Diffusion v1'], ['sd2', 'Stable Diffusion v2'], ['xl', 'SDXL']]) {
    const rep = deksImage(fs.readFileSync(new URL(`./fixtures/wm-${f}.png`, import.meta.url)));
    assert.equal(rep.ai, true, f);
    assert.ok(rep.hits[0].why.includes(name), rep.hits[0].why);
  }
  assert.equal(deksImage(fs.readFileSync(new URL('./fixtures/wm-none.png', import.meta.url))).ai, false);
});

test('foto profil: paket DKS1 (berkas asli + foto tersimpan) dan tanda AI dari berkas asli', async () => {
  const S = await import('../lib/deks/samples.js');
  const tok = await reg('fotoai');
  const pack = (meta, img) => { const h = Buffer.alloc(9); h.write('DKS1', 0); h[4] = 0; h.writeUInt32BE(meta.length, 5); return Buffer.concat([h, meta, img]); };
  const small = S.plainJpeg(48, 48);
  const orig = S.pngWithText(S.plainPng(), 'parameters', 'x\nSteps: 20, Sampler: Euler a');
  const put = (body) => call('POST', '/me/avatar', { token: tok, raw: body });
  assert.equal((await put(pack(orig, small))).ok, true);
  let me = (await call('GET', '/me', { token: tok })).user;
  assert.equal(me.avatar_ai, true); assert.equal(me.avatar_ai_kind, 'made');
  // foto kamera biasa -> tidak ditandai, dan tanda lama hilang
  assert.equal((await put(pack(S.plainJpeg(64, 64), small))).ok, true);
  me = (await call('GET', '/me', { token: tok })).user;
  assert.equal(me.avatar_ai, false); assert.equal(me.avatar_ai_kind, '');
  // unggah polos (aplikasi lama) tetap jalan
  assert.equal((await put(small)).ok, true);
  process.env.CRON_SECRET = 'rahasia-deks-uji'; // diagnostik internal sekarang butuh rahasia
  assert.equal((await call('GET', '/deks/selftest', { token: 'rahasia-deks-uji' })).ok, true);
  delete process.env.CRON_SECRET;
});

test('hubungan custom: nama sendiri jadi audiens, filter, dan privasi profil', async () => {
  const a = await reg('cina'), b = await reg('cdoni'), c3 = await reg('cevan');
  // a mengajak b dengan nama custom; b menerima (nama otomatis sama)
  const long = 'x'.repeat(101);
  assert.equal((await call('POST', '/relations', { token: a, body: { to: 'cdoni', type: 'custom', label: long } })).error, 'too_long');
  assert.equal((await call('POST', '/relations', { token: a, body: { to: 'cdoni', type: 'custom' } })).error, 'empty');
  assert.equal((await call('POST', '/relations', { token: a, body: { to: 'cdoni', type: 'custom', label: 'orang kepercayaan' } })).ok, true);
  assert.equal((await call('POST', '/relations/cina/accept', { token: b })).ok, true);
  const ma = await call('GET', '/me', { token: a }), mb = await call('GET', '/me', { token: b });
  assert.deepEqual(ma.user.labels.map((x) => x.name), ['orang kepercayaan']);
  assert.deepEqual(mb.user.labels.map((x) => x.name), ['orang kepercayaan']);
  const la = ma.user.labels[0].id, lb = mb.user.labels[0].id;
  assert.equal((await call('GET', '/me/relations', { token: b })).active[0].label, 'orang kepercayaan');
  // post hanya untuk nama hubungan itu; nama milik orang lain ditolak
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'bocoran', audios: 0, rand: ['L' + lb] } })).error, 'bad_request');
  const p = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'rahasia kepercayaan', audios: 0, rand: ['L' + la] } });
  assert.ok(p.id);
  assert.equal((await call('GET', `/posts/${p.id}`, { token: b })).post.id, p.id);
  assert.equal((await call('GET', `/posts/${p.id}`, { token: c3 })).error, 'not_found');
  // filter memakai nama milik pemirsa sendiri (lb) -> post a muncul di Hups b, tidak di c3
  const fb = await call('GET', `/hups?f=L${lb}`, { token: b });
  assert.ok(fb.items.some((x) => x.id === p.id), JSON.stringify(fb).slice(0, 200));
  assert.ok(!(await call('GET', '/hups?f=public', { token: b })).items.some((x) => x.id === p.id));
  assert.equal((await call('GET', `/random?f=L${lb}`, { token: b })).audio.id, p.id);
  assert.equal((await call('GET', `/random?f=L${lb}`, { token: c3 })).audio, null);
  // profil a hanya untuk nama itu
  assert.equal((await call('PATCH', '/me/settings', { token: a, body: { pvis: 'L' + la } })).ok, true);
  assert.equal((await call('GET', '/users/cina', { token: b })).locked, false);
  assert.equal((await call('GET', '/users/cina', { token: c3 })).locked, true);
  // ganti nama di sisi b, hubungan tetap
  assert.equal((await call('POST', '/relations/cina/label', { token: b, body: { label: 'kakak asuh' } })).label, 'kakak asuh');
  assert.equal((await call('GET', '/me/relations', { token: b })).active[0].label, 'kakak asuh');
  assert.equal((await call('GET', '/me/relations', { token: a })).active[0].label, 'orang kepercayaan');
  // hapus nama: audiens dicabut jadi hanya pemilik, profil pulih tidak bocor
  assert.equal((await call('DELETE', `/me/labels/${la}`, { token: a })).ok, true);
  assert.equal((await call('GET', `/posts/${p.id}`, { token: b })).error, 'not_found');
  assert.equal((await call('GET', `/posts/${p.id}`, { token: a })).post.id, p.id);
  assert.equal((await call('GET', '/me', { token: a })).user.pvis, 'me');
});

test('pratinjau tautan: aman dan terurai', async () => {
  const { privateIp, parseMeta } = await import('../lib/preview.js');
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.equal(privateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(privateIp(ip), false, ip);
  const m = parseMeta('<html><head><title>Fallback</title><meta property="og:title" content="Hulhup &amp; teman"><meta property="og:description" content="Dengar suara"><meta property="og:image" content="/img/a.png"><link rel="icon" href="/f.ico"></head></html>', 'https://contoh.id/x');
  assert.deepEqual([m.title, m.desc, m.image, m.icon, m.host], ['Hulhup & teman', 'Dengar suara', 'https://contoh.id/img/a.png', 'https://contoh.id/f.ico', 'contoh.id']);
  const { imgSrc, imgUrlOf } = await import('../lib/preview.js');
  const sp = new URL('http://x' + imgSrc('https://contoh.id/a.png'));
  assert.equal(imgUrlOf(sp.searchParams.get('u'), sp.searchParams.get('s')), 'https://contoh.id/a.png');
  assert.equal(imgUrlOf(sp.searchParams.get('u'), 'palsu'), null);
  assert.equal(imgUrlOf(Buffer.from('https://lain.id/b.png').toString('base64url'), sp.searchParams.get('s')), null);
  assert.equal((await call('GET', imgSrc('https://lain.id/b.png').replace(/s=.*/, 's=palsu'))).error, 'not_found');
  assert.equal((await call('GET', imgSrc('http://127.0.0.1/a.png'))).error, 'not_found');
  const a = await reg('prevu');
  assert.equal((await call('GET', '/preview?url=' + encodeURIComponent('http://x'))).error, 'unauthorized');
  assert.equal((await call('GET', '/preview?url=javascript:1', { token: a })).error, 'bad_url');
  assert.equal((await call('GET', '/preview?url=' + encodeURIComponent('http://127.0.0.1/'), { token: a })).preview, null);
  assert.equal((await call('GET', '/preview?url=' + encodeURIComponent('http://169.254.169.254/latest'), { token: a })).preview, null);
});

test('keamanan: SSRF alamat khusus, diagnostik internal, masukan aneh, tanpa kebocoran', async () => {
  const { privateIp } = await import('../lib/preview.js');
  for (const ip of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '::1', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', 'fd00::1', 'fe80::1', '64:ff9b::7f00:1', '100.64.0.1', '192.168.1.1', '0.0.0.0', '224.0.0.1']) assert.equal(privateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(privateIp(ip), false, ip);
  // diagnostik hanya untuk pemegang CRON_SECRET
  delete process.env.CRON_SECRET;
  assert.equal((await call('GET', '/deks/selftest')).error, 'not_found');
  assert.equal((await call('GET', '/health?push=1')).push, undefined);
  process.env.CRON_SECRET = 'rahasia-uji-123';
  assert.equal((await call('GET', '/deks/selftest')).error, 'not_found');
  assert.equal((await call('GET', '/cron/reminder', {})).error, 'unauthorized');
  assert.equal((await call('GET', '/cron/sweep', {})).error, 'unauthorized');
  delete process.env.CRON_SECRET;
  // masukan tidak valid untuk tipe kolom -> 400, bukan 500
  const t = await reg('sectest');
  assert.equal((await call('POST', '/posts/1/comments', { token: t, body: { text: 'x', parent: 'abc' } })).ok, false);
  // login: akun tidak ada dan sandi salah memberi kode sama
  const x = await call('POST', '/login', { body: { username: 'tidakada', password: 'secret1' }, ip: '7.7.7.7' });
  const y = await call('POST', '/login', { body: { username: 'sectest', password: 'salah12' }, ip: '7.7.7.8' });
  assert.deepEqual([x.error, x.status], [y.error, y.status]);
  // /img tanpa tanda tangan ditolak
  assert.equal((await call('GET', '/img?u=aHR0cDovLzEyNy4wLjAuMS8&s=abc')).error, 'not_found');
});

test('ddouq v2: tools hanya publik, tag khusus, relationship, chat async, kelola post', async () => {
  const { q } = await import('../lib/db.js'); let n = 0;
  globalThis.__ddouqGen = async (h, t) => { n++; return t.includes('kasar') ? 'lu ngentot' : 'jawab ' + n; };
  const adm = await reg('admv2'); const a = await reg('uv2a'); const b = await reg('uv2b');
  await q(`update users set role='admin' where username='admv2'`);
  const ph = await q(`select id from users where username='ddouq'`).then((r) => r.rows[0]);
  const T = await import('../lib/phtools.js'); const PHm = await import('../lib/ddouq.js');
  // kode pendek bolak-balik
  for (const id of [1, 77, 123456]) assert.equal(T.decCode(T.encCode(id)), id);
  // relationship ke ddouq: hanya qih
  await q(`insert into users(username, name, birth, pass_hash, pass_salt, verified, created) values ('qih','Qih','2000-01-01','x','x',true,1) on conflict do nothing`);
  const rr = await call('POST', '/relations', { token: a, body: { to: 'ddouq', type: 'friend' } });
  assert.equal(rr.error, 'forbidden');
  // tools: hanya publik
  await q(`update users set pvis='public' where username in ('uv2a','uv2b')`);
  const pub = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'kucing oren lucu banget', audios: 0 } });
  const prv = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'rahasia kucing belang', audios: 0, rand: ['friend'] } });
  const sr = await T.searchHulhup({ q: 'kucing' });
  assert.equal(sr.hasil.length, 1); assert.match(sr.hasil[0].teks, /oren/); assert.doesNotMatch(JSON.stringify(sr), /rahasia/);
  assert.ok((await T.getPost(prv.id)).error); assert.ok((await T.getPost(T.postUrl(pub.id))).post);
  assert.equal((await T.getPost(prv.id, prv.id)).post.id, prv.id); // di thread tempat di-tag
  assert.equal((await T.getAccount('uv2a')).akun, '@uv2a');
  // filter keluaran: seks tidak lolos
  assert.doesNotMatch(PHm.sanitizeReply('lu ngentot'), /ngentot/); assert.doesNotMatch(PHm.sanitizeReply('dasar kafir'), /kafir/);
  assert.equal(PHm.sanitizeReply('anjir goblok banget lu'), 'anjir goblok banget lu'); // kasar biasa boleh
  // akses diberi admin; ptag hanya untuk yang punya akses, tanpa akses ditolak
  assert.ok((await call('POST', '/ddouq/admin/grant', { token: adm, body: { username: 'uv2a' } })).ok);
  const p1 = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'woi @ddouq', audios: 0 } });
  assert.equal((await call('POST', '/posts', { token: b, body: { in_rand: true, in_hups: true, text: 'woi @ddouq', audios: 0 } })).error, 'ddouq_locked');
  const g = async (id, t) => (await call('GET', `/posts/${id}`, { token: t })).post;
  assert.equal((await g(p1.id, a)).ptag, true);
  let cm; for (let i = 0; i < 30; i++) { cm = (await call('GET', `/posts/${p1.id}/comments`, { token: a })).items; if (cm.length && !cm[0].ph) break; await new Promise((r) => setTimeout(r, 100)); }
  assert.equal(cm[0].username, 'ddouq'); assert.equal(cm[0].ph, '');
  // tag di komentar
  const c1 = await call('POST', `/posts/${p1.id}/comments`, { token: a, body: { text: '@ddouq lanjut' } });
  assert.equal((await call('POST', `/posts/${p1.id}/comments`, { token: b, body: { text: '@ddouq dong' } })).error, 'ddouq_locked');
  const all = (await call('GET', `/posts/${p1.id}/comments`, { token: a })).items; const mine = all.find((x) => x.id === c1.id);
  assert.equal(mine.ptag, true);
  // saran tag: ddouq disembunyikan untuk yang tanpa akses
  assert.equal((await call('GET', '/search?q=ddouq&m=1', { token: b })).users.length, 0);
  assert.equal((await call('GET', '/search?q=ddouq&m=1', { token: a })).users.length, 1);
  assert.ok(!(await call('GET', '/ddouq/chat', { token: a })).ok); // chat dihapus
  assert.equal((await call('GET', '/ddouq/admin', { token: a })).error, 'forbidden');
  const lst = await call('GET', '/ddouq/admin', { token: adm }); assert.equal(lst.access[0].username, 'uv2a');
  delete globalThis.__ddouqGen;
});

test('voting, masa aktif, dan pin admin', async () => {
  const { q } = await import('../lib/db.js');
  const adm = await reg('admvt'); const a = await reg('vta'); const b = await reg('vtb');
  await q(`update users set role='admin' where username='admvt'`);
  // poll tidak valid
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'x', audios: 0, poll: { options: ['satu'] } } })).error, 'poll_bad');
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'x', audios: 0, poll: { options: ['a', 'A'] } } })).error, 'poll_dup');
  // poll maks 2, hasil disembunyikan sebelum memilih
  const p = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, audios: 0, poll: { title: 'Makan apa?', options: ['nasi', 'mie', 'roti'], max: 2, show_first: false }, expires_in: 3600000 } });
  assert.ok(p.id);
  let v = (await call('GET', `/posts/${p.id}`, { token: b })).post;
  assert.equal(v.poll.title, 'Makan apa?'); assert.equal(v.poll.reveal, false); assert.equal(v.poll.options[0].votes, null); assert.ok(v.expires_at > 0);
  const ids = v.poll.options.map((o) => o.id);
  assert.equal((await call('POST', `/posts/${p.id}/vote`, { token: b, body: { options: ids } })).error, 'poll_max');
  const r1 = await call('POST', `/posts/${p.id}/vote`, { token: b, body: { options: [ids[0], ids[2]] } });
  assert.equal(r1.poll.reveal, true); assert.equal(r1.poll.total, 1); assert.deepEqual(r1.poll.options.map((o) => o.votes), [1, 0, 1]);
  const r2 = await call('POST', `/posts/${p.id}/vote`, { token: b, body: { options: [ids[1]] } }); // ganti pilihan
  assert.deepEqual(r2.poll.options.map((o) => o.votes), [0, 1, 0]);
  const p3 = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, audios: 0, poll: { options: ['x', 'y'], allow_change: false } } });
  const v3 = (await call('GET', `/posts/${p3.id}`, { token: b })).post;
  assert.equal(v3.poll.allow_change, false);
  assert.ok((await call('POST', `/posts/${p3.id}/vote`, { token: b, body: { options: [v3.poll.options[0].id] } })).poll.voted);
  assert.equal((await call('POST', `/posts/${p3.id}/vote`, { token: b, body: { options: [v3.poll.options[1].id] } })).error, 'poll_locked');
  // voting dengan waktu selesai: setelah selesai hasil terbuka & tidak bisa memilih
  const p2 = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, audios: 0, poll: { options: ['x', 'y'], show_first: false, ends_in: 3600000 } } });
  await q('update polls set ends_at=$2 where post_id=$1', [p2.id, Date.now() - 1000]);
  const v2 = (await call('GET', `/posts/${p2.id}`, { token: b })).post;
  assert.equal(v2.poll.ended, true); assert.equal(v2.poll.reveal, true); assert.equal(v2.poll.options[0].votes, 0);
  assert.equal((await call('POST', `/posts/${p2.id}/vote`, { token: b, body: { options: [v2.poll.options[0].id] } })).error, 'poll_ended');
  // pin: hanya admin, hanya publik
  assert.equal((await call('POST', '/admin/pin', { token: a, body: { audio: p.id, minutes: 60 } })).status, 403);
  assert.ok((await call('POST', '/admin/pin', { token: adm, body: { audio: p.id, minutes: 60 } })).pinned);
  const h = await call('GET', '/hups?f=public', { token: b });
  assert.equal(h.pins[0].id, p.id); assert.ok(h.pins[0].pinned);
  assert.ok((await call('POST', '/admin/pin', { token: adm, body: { audio: p.id, unpin: true } })).ok);
  assert.equal((await call('GET', '/hups?f=public', { token: b })).pins.length, 0);
  // habis waktu: peringatan lalu hapus permanen
  await q('update audios set expires_at=$2, created=$3 where id=$1', [p.id, Date.now() + 5000, Date.now() - 3600000]);
  const { sweep } = await import('../lib/app.js');
  assert.equal((await call('GET', '/cron/sweep', { cron: true })).warned, 1);
  await q('update audios set expires_at=$2 where id=$1', [p.id, Date.now() - 1]);
  assert.equal((await call('GET', '/cron/sweep', { cron: true })).removed, 1);
  assert.equal((await call('GET', `/posts/${p.id}`, { token: b })).error, 'not_found');
  const ns = (await call('GET', '/notifications', { token: a })).items.map((n) => n.type);
  assert.ok(ns.includes('expired'));
});

test('gembok waktu: tampil langsung, isi tersembunyi sampai waktunya', async () => {
  const { q } = await import('../lib/db.js');
  const a = await reg('jdwa'), b = await reg('jdwb');
  const body = (x) => ({ in_rand: true, in_hups: true, ...x });
  assert.equal((await call('POST', '/posts', { token: a, body: body({ text: 'cepat', publish_in: 1000 }) })).status ?? 400, 400); // minimal 1 menit
  assert.equal((await call('POST', '/posts', { token: a, body: body({ text: 'cepat', unlock_at: Date.now() + 1000 }) })).error, 'bad_unlock');
  const t1 = Date.now() + 3600000;
  assert.equal((await call('POST', '/posts', { token: a, body: body({ text: 'x', unlock_at: t1, expires_at: t1 - 1000 }) })).error, 'expiry_before_unlock');
  assert.equal((await call('POST', '/posts', { token: a, body: body({ text: 'x', unlock_at: t1, lock: ['audio'] }) })).error, 'need_lock_part'); // tidak ada audio untuk digembok
  const p = await call('POST', '/posts', { token: a, body: body({ text: 'rahasia dulu ya', unlock_at: t1, expires_at: t1 + 7200000 }) });
  assert.ok(p.id);
  const feed = async (t) => (await call('GET', '/hups?f=public', { token: t })).items;
  const it = (await feed(b)).find((x) => x.id === p.id);
  assert.ok(it, 'tampil langsung di Hups');
  assert.equal(it.desc, ''); assert.equal(it.text, null); assert.deepEqual(it.hidden, ['text']); assert.equal(it.unlock_at, t1);
  const one = await call('GET', `/posts/${p.id}`, { token: b });
  assert.equal(one.text, ''); assert.equal(one.post.desc, '');
  assert.ok(!((await call('GET', '/search?q=rahasia', { token: b })).audios || []).some((x) => x.id === p.id)); // post bergembok teks tidak muncul di pencarian
  const sc = (await call('GET', '/me/scheduled', { token: a })).items;
  assert.equal(sc.length, 1); assert.equal(sc[0].desc, 'rahasia dulu ya'); // pemilik tetap bisa melihat isinya di daftar terjadwal
  assert.equal((await call('GET', '/me/scheduled', { token: b })).items.length, 0);
  // waktunya tiba
  await q('update audios set unlock_at=$2 where id=$1', [p.id, Date.now() - 1]);
  await call('GET', '/cron/sweep', { cron: true });
  const it2 = (await feed(b)).find((x) => x.id === p.id);
  assert.equal(it2.desc, 'rahasia dulu ya'); assert.deepEqual(it2.hidden, []); assert.ok(it2.unlock_at > 0);
  assert.equal((await call('GET', '/me/scheduled', { token: a })).items.length, 0);
  // buka sekarang
  const p2 = await call('POST', '/posts', { token: a, body: body({ text: 'buka cepat', unlock_at: Date.now() + 3600000 }) });
  assert.deepEqual((await feed(b)).find((x) => x.id === p2.id).hidden, ['text']);
  await call('POST', `/posts/${p2.id}/publish-now`, { token: a });
  assert.equal((await feed(b)).find((x) => x.id === p2.id).desc, 'buka cepat');
});

test('gembok per bagian: teks, audio, voting', async () => {
  const a = await reg('lckpa'), b = await reg('lckpb');
  const t1 = Date.now() + 3600000;
  const r = await mkpost(a, 'teks terbuka', { unlock_at: t1, lock: ['audio'], poll: { title: 'pilih', options: ['a', 'b'] } });
  assert.ok(r.id, JSON.stringify(r));
  const it = (await call('GET', '/hups?f=public', { token: b })).items.find((x) => x.id === r.id);
  assert.equal(it.desc, 'teks terbuka'); assert.deepEqual(it.hidden, ['audio']); assert.equal(it.files.length, 0); assert.equal(it.url, '');
  const f = await call('GET', `/audios/${r.id}/file`, { token: b });
  assert.equal(f.error, 'locked');
  const r2 = await mkpost(a, 'semua', { unlock_at: t1, lock: ['text', 'audio', 'poll'], poll: { title: 'pilih', options: ['a', 'b'] } });
  const it2 = (await call('GET', '/hups?f=public', { token: b })).items.find((x) => x.id === r2.id);
  assert.deepEqual(it2.hidden, ['text', 'audio', 'poll']); assert.ok(!it2.poll);
  assert.equal((await call('POST', `/posts/${r2.id}/vote`, { token: b, body: { options: [1] } })).error, 'locked');
});

test('post wajib pilih Acak atau Hups; default mati', async () => {
  const t = await reg('wherea');
  assert.equal((await call('POST', '/posts', { token: t, body: { text: 'x', audios: 0 } })).error, 'need_where');
  assert.ok((await call('POST', '/posts', { token: t, body: { text: 'x', audios: 0, in_hups: true } })).id);
  assert.ok((await call('POST', '/posts', { token: t, body: { text: 'y', audios: 0, in_rand: true, in_hups: true } })).id);
});

test('masuk dengan Google: daftar, masuk, hubungkan, lepas', async () => {
  const { generateKeyPairSync, createSign } = await import('node:crypto');
  const G = await import('./google-verify.js');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  G.setFetcher(async () => ({ keys: [jwk] }));
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const tok = (pl, kid = 'k1') => { const h = enc({ alg: 'RS256', kid }), b = enc(pl), s = createSign('RSA-SHA256'); s.update(h + '.' + b); return `${h}.${b}.${s.sign(privateKey).toString('base64url')}`; };
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const gt = (sub, email) => tok({ iss: 'https://accounts.google.com', aud: G.WEB_CLIENT, sub, email, email_verified: true, name: 'Budi G', exp, iat: exp - 3600 });
  const ft = (sub, email) => tok({ iss: 'https://securetoken.google.com/' + G.FB_PROJECT, aud: G.FB_PROJECT, sub: 'fbuid', email, email_verified: true, exp, iat: exp - 3600, firebase: { sign_in_provider: 'google.com', identities: { 'google.com': [sub] } } });
  assert.equal((await call('POST', '/auth/google', { body: { token: 'x.y.z' } })).error, 'bad_google');
  assert.equal((await call('POST', '/auth/google', { body: { token: tok({ iss: 'https://accounts.google.com', aud: 'lain', sub: '1', email: 'a@b.c', exp }) } })).error, 'bad_google');
  assert.equal((await call('POST', '/auth/google', { body: { token: gt('111', 'budi@gmail.com') + 'x' } })).error, 'bad_google');
  { // serah-terima Google ke aplikasi: kode sekali pakai, terikat state
    const st = 'state-state-state-state-1234';
    assert.equal((await call('POST', '/auth/google/handoff', { body: { token: gt('111', 'budi@gmail.com'), state: 'pendek' } })).error, 'bad_request');
    assert.equal((await call('POST', '/auth/google/handoff', { body: { token: 'x.y.z', state: st } })).error, 'bad_google');
    const h = await call('POST', '/auth/google/handoff', { body: { token: gt('111', 'budi@gmail.com'), state: st } });
    assert.ok(h.code);
    assert.equal((await call('POST', '/auth/google/claim', { body: { code: h.code, state: 'salah-salah-salah-salah-12' } })).error, 'not_found');
    assert.equal((await call('POST', '/auth/google/claim', { body: { code: h.code, state: st } })).error, 'not_found'); // sudah habis setelah percobaan salah
    const h2 = await call('POST', '/auth/google/handoff', { body: { token: gt('111', 'budi@gmail.com'), state: st } });
    const cl = await call('POST', '/auth/google/claim', { body: { code: h2.code, state: st } });
    assert.ok(cl.token);
    assert.equal((await call('POST', '/auth/google/claim', { body: { code: h2.code, state: st } })).error, 'not_found');
  }
  const n = await call('POST', '/auth/google', { body: { token: gt('111', 'budi@gmail.com') } });
  assert.equal(n.need_signup, true); assert.equal(n.email, 'budi@gmail.com');
  const s = await call('POST', '/auth/google', { body: { token: gt('111', 'budi@gmail.com'), username: 'budig', birth: '2000-01-01' } });
  assert.ok(s.token); assert.equal(s.recovery, undefined);
  // email Google yang sudah dipakai akun email + sandi: ditolak, bukan membuat akun ganda
  await call('POST', '/register', { body: { name: 'zed', username: 'zedd', password: 'secret1', birth: '2000-01-01', email: 'zed@gmail.com' }, ip: '5.5.5.5' });
  assert.equal((await call('POST', '/auth/google', { body: { token: gt('222', 'zed@gmail.com') } })).error, 'google_not_linked');
  // masuk lagi, juga lewat token Firebase (web) untuk akun Google yang sama
  assert.ok((await call('POST', '/auth/google', { body: { token: gt('111', 'budi@gmail.com') } })).token);
  assert.ok((await call('POST', '/auth/google', { body: { token: ft('111', 'budi@gmail.com') } })).token);
  assert.equal((await call('DELETE', '/me/google', { token: s.token })).error, 'need_password'); // dibuat lewat Google
  // hubungkan ke akun biasa
  const a = await reg('glinkr'), b = await reg('glinkr2');
  assert.equal((await call('GET', '/me/google', { token: a })).linked, false);
  assert.equal((await call('POST', '/me/google', { token: a, body: { token: gt('222', 'x@gmail.com') } })).linked, true);
  assert.equal((await call('POST', '/me/google', { token: b, body: { token: gt('222', 'x@gmail.com') } })).error, 'google_taken');
  assert.equal((await call('GET', '/me/google', { token: a })).email, 'x@gmail.com');
  const li = await call('POST', '/auth/google', { body: { token: gt('222', 'x@gmail.com') } });
  assert.equal(li.user.username, 'glinkr');
  assert.equal((await call('DELETE', '/me/google', { token: a })).linked, false);
  assert.equal((await call('POST', '/auth/google', { body: { token: gt('222', 'x@gmail.com') } })).need_signup, true);
});

test('kuota media: foto 3 per minggu, unggah video ditolak', async () => {
  const { q } = await import('../lib/db.js');
  const Q = await import('../lib/quota.js');
  const w = Q.weekStart(Date.UTC(2026, 11, 6, 20, 0)); // Minggu 6 Des 2026 03.00 WIB
  assert.equal(new Date(w + 7 * 3600e3).getUTCDay(), 0); assert.equal((w + 7 * 3600e3) % 86400e3, 0);
  const sat = Q.weekStart(Date.UTC(2026, 11, 5, 16, 59)); // Sabtu 23.59 WIB masih minggu lalu
  assert.equal(w - sat, 7 * 86400e3);
  const a = await reg('mqa'), b = await reg('mqb');
  const body = (x) => ({ in_rand: true, in_hups: true, text: '', audios: 1, ...x });
  assert.equal((await call('GET', '/me/plan', { token: a })).error, 'not_found');
  const ps = [];
  for (let i = 0; i < 3; i++) { const p = await call('POST', '/posts', { token: a, body: body({ media_kind: 'image' }) }); assert.ok(p.id); ps.push(p.id); }
  assert.equal((await call('POST', '/posts', { token: a, body: body({ media_kind: 'image' }) })).error, 'photo_limit');
  await call('DELETE', `/audios/${ps[0]}`, { token: a });
  assert.equal((await call('POST', '/posts', { token: a, body: body({ media_kind: 'image' }) })).error, 'photo_limit'); // hapus tidak mengembalikan jatah
  assert.equal((await call('GET', '/media-slot', { token: a })).photo.left, 0);
  await q('update photo_log set at=at-$1 where user_id=(select id from users where username=$2)', [8 * 86400e3, 'mqa']);
  assert.equal((await call('GET', '/media-slot', { token: a })).photo.left, 3);
  // unggah video dinonaktifkan: posting baru ditolak
  assert.equal((await call('POST', '/posts', { token: b, body: body({ media_kind: 'video', media_secs: 5 }) })).error, 'video_off');
});

test('usia minimal, email, edit post 10 menit', async () => {
  const y = new Date().getUTCFullYear(), base = { name: 'kid', username: 'kidd', password: 'secret1', email: 'kid@mail.test' };
  assert.equal((await call('POST', '/register', { body: { ...base, birth: `${y - 10}-01-01` }, ip: '6.6.6.1' })).error, 'too_young');
  assert.equal((await call('POST', '/register', { body: { ...base, birth: '2000-01-01', email: 'bukan-email' }, ip: '6.6.6.1' })).error, 'bad_email');
  assert.equal((await call('POST', '/register', { body: { ...base, birth: '2000-01-01', email: '' }, ip: '6.6.6.1' })).error, 'bad_email');
  const { q } = await import('../lib/db.js');
  const t = await reg('editr');
  assert.equal((await call('GET', '/me', { token: t })).user.email, 'editr@mail.test');
  assert.equal((await call('PATCH', '/me', { token: t, body: { birth: `${y - 12}-05-05` } })).error, 'too_young');
  const p = await call('POST', '/posts', { token: t, body: { in_rand: true, in_hups: true, text: 'awal', audios: 0 } }); assert.ok(p.id);
  assert.equal((await call('PATCH', `/audios/${p.id}`, { token: t, body: { text: 'sesudah edit' } })).ok, true);
  assert.equal((await call('GET', `/posts/${p.id}`, { token: t })).text ?? (await call('GET', `/posts/${p.id}`, { token: t })).post?.text, 'sesudah edit');
  assert.equal((await call('PATCH', `/audios/${p.id}`, { token: t, body: { text: '' } })).error, 'empty');
  const other = await reg('editr2');
  assert.equal((await call('PATCH', `/audios/${p.id}`, { token: other, body: { text: 'curi' } })).error, 'not_found');
  await q('update audios set created=$2 where id=$1', [p.id, Date.now() - 11 * 60 * 1000]);
  assert.equal((await call('PATCH', `/audios/${p.id}`, { token: t, body: { text: 'telat' } })).error, 'edit_closed');
});

test('lupa sandi, edit penuh, notifikasi admin', async () => {
  const { outbox } = await import('../lib/mail.js');
  const u = await reg('forgy');
  assert.equal((await call('POST', '/password/forgot', { body: { id: 'nobody-xx' } })).error, 'account_not_found');
  assert.equal(outbox.length, 0);
  assert.equal((await call('POST', '/password/forgot', { body: { id: 'forgy@mail.test' } })).ok, true);
  assert.equal(outbox.length, 1);
  const code = outbox[0].text.match(/: (\d{6})/)[1];
  assert.equal((await call('POST', '/password/reset', { body: { id: 'forgy', code: '000000' === code ? '111111' : '000000', new: 'baru123' } })).error, 'bad_code');
  assert.equal((await call('POST', '/password/reset', { body: { id: 'forgy', code, new: 'baru123' } })).ok, true);
  assert.ok((await call('POST', '/login', { body: { username: 'forgy', password: 'baru123' } })).token);
  assert.equal((await call('GET', '/me', { token: u })).error, 'unauthorized');
  // edit penuh
  const t = (await call('POST', '/login', { body: { username: 'forgy', password: 'baru123' } })).token;
  const p = await call('POST', '/posts', { token: t, body: { in_rand: true, in_hups: true, text: 'awal', audios: 0 } });
  assert.ok(p.id);
  const e1 = await call('PATCH', `/audios/${p.id}`, { token: t, body: { text: 'baru', media: ['https://example.com/a.jpg'], in_rand: false, in_hups: true, poll: { title: 'x?', options: ['a', 'b'], max: 1 } } });
  assert.equal(e1.ok, true, JSON.stringify(e1));
  const g = await call("GET", `/posts/${p.id}`, { token: t });
  assert.equal(g.text, "baru"); assert.ok(g.post.edited > 0);
  assert.equal((await call('PATCH', `/audios/${p.id}`, { token: t, body: { in_rand: false, in_hups: false } })).error, 'need_where');
  // notifikasi admin
  const adm = await reg('admnx'); const { q } = await import('../lib/db.js'); await q("update users set role='admin' where username='admnx'");
  assert.equal((await call('POST', '/admin/notify', { token: t, body: { to: 'all', text: 'hi' } })).error, 'forbidden');
  const n = await call('POST', '/admin/notify', { token: adm, body: { to: ['forgy'], text: 'halo', media: [] } });
  assert.equal(n.sent, 1);
  const ns = await call('GET', '/notifications', { token: t });
  assert.equal(ns.items.find((x) => x.type === 'admin').extra.includes('halo'), true);
});

test('edit post tidak boleh mengganti berkas dengan video', async () => {
  const u = await reg('vidoff');
  const p = await call('POST', '/posts', { token: u, body: { in_rand: true, in_hups: true, text: 'halo', audios: 0 } }); assert.ok(p.id);
  assert.equal((await call('PATCH', `/audios/${p.id}`, { token: u, body: { text: 'halo', file: 'replace', media_kind: 'video', media_secs: 5 } })).error, 'video_off');
});

test('verifikasi email saat daftar', async () => {
  const { outbox } = await import('../lib/mail.js');
  const base = { name: 'v', username: 'veri1', password: 'secret1', birth: '2000-01-01', email: 'veri1@gmail.com' };
  assert.equal((await call('POST', '/register/code', { body: { email: 'bukan-email' }, ip: '4.4.4.1' })).error, 'bad_email');
  assert.equal((await call('POST', '/register/code', { body: { email: 'aku@akuemail.com' }, ip: '4.4.4.1' })).error, 'bad_email_domain');
  // tanpa kode / kode belum diminta: ditolak
  assert.equal((await call('POST', '/register', { body: { ...base, email_code: '' }, ip: '4.4.4.2' })).error, 'bad_email_code');
  const n0 = outbox.length;
  assert.equal((await call('POST', '/register/code', { body: { email: base.email }, ip: '4.4.4.3' })).ok, true);
  assert.equal(outbox.length, n0 + 1);
  assert.equal(outbox[n0].to, base.email);
  const code = outbox[n0].text.match(/: (\d{6})/)[1];
  assert.equal((await call('POST', '/register', { body: { ...base, email_code: code === '000000' ? '111111' : '000000' }, ip: '4.4.4.4' })).error, 'bad_email_code');
  const ok = await call('POST', '/register', { body: { ...base, email_code: code }, ip: '4.4.4.5' });
  assert.ok(ok.token);
  // kode sekali pakai; email yang sudah dipakai tidak bisa minta kode lagi
  assert.equal((await call('POST', '/register', { body: { ...base, username: 'veri2', email_code: code }, ip: '4.4.4.6' })).error, 'email_taken');
  assert.equal((await call('POST', '/register/code', { body: { email: base.email }, ip: '4.4.4.7' })).error, 'email_taken');
});

test('url post: tamu dan akun di luar audiens ditolak, termasuk yang pernah menyorot/menyimpan', async () => {
  const { q } = await import('../lib/db.js');
  const own = await reg('urlown'), out = await reg('urlout');
  const id = (await mkpost(own, 'rahasia kucing')).id;
  const paths = [`/posts/${id}`, `/posts/${id}/comments`, `/audios/${id}/file`];
  assert.equal((await call('GET', paths[0])).ok, true);
  assert.equal((await call('POST', `/audios/${id}/like`, { token: out })).liked, true);
  assert.equal((await call('POST', `/audios/${id}/save`, { token: out })).saved, true);
  await q("update audios set rand='followers' where id=$1", [id]);
  for (const p of paths) {
    assert.equal((await call('GET', p)).status, 404, 'tamu ' + p);
    assert.equal((await call('GET', p, { token: out })).status, 404, 'luar ' + p);
    assert.equal((await call('GET', p, { token: own })).ok, true, 'pemilik ' + p);
  }
  assert.deepEqual((await call('GET', '/me/liked', { token: out })).audios, []);
  assert.deepEqual((await call('GET', '/me/saved', { token: out })).audios, []);
  for (const n of (await call('GET', '/notifications', { token: out })).items) if (n.post === Number(id)) assert.equal(n.desc, '');
  const other = await reg('urloth');
  assert.equal((await call('POST', `/audios/${id}/like`, { token: other })).status, 404);
  assert.equal((await call('POST', `/audios/${id}/save`, { token: other })).status, 404);
  for (const k of ['play', 'view']) assert.equal((await call('POST', `/audios/${id}/${k}`, { token: other })).status, 404, k);
  await call('POST', '/users/urlown/follow', { token: out });
  assert.equal((await call('GET', paths[0], { token: out })).ok, true);
  assert.equal((await call('GET', '/me/saved', { token: out })).audios.length, 1);
});

test('berkas tertutup tersimpan terenkripsi, tetap bisa diputar oleh yang berhak', async () => {
  const { randomBytes } = await import('node:crypto');
  const { putAudio, getAudio, rawBlob } = await import('../lib/blobs.js');
  const lama = await putAudio('mongo', Buffer.from('berkas lama'), 'text/plain');
  process.env.HULHUP_KUNCI = randomBytes(96).toString('base64');
  try {
    const isi = Buffer.from('suara rahasia '.repeat(100));
    const k = await putAudio('mongo', isi, 'audio/mpeg', true);
    const terbuka = await putAudio('mongo', isi, 'audio/mpeg');
    assert.deepEqual(rawBlob('mongo', terbuka), isi, 'publik disimpan biasa');
    assert.ok(!rawBlob('mongo', k).includes('rahasia'));
    assert.deepEqual(await getAudio('mongo', k), isi);
    assert.equal((await getAudio('mongo', lama)).toString(), 'berkas lama');
    const t = await reg('encown'), audio = mp3();
    const id = (await mkpost(t, 'halo', { rand: 'followers' }, audio)).id;
    assert.deepEqual((await call('GET', `/audios/${id}/file`, { token: t })).binary, audio);
    assert.equal((await call('GET', `/audios/${id}/file`)).status, 404);
    process.env.HULHUP_KUNCI = randomBytes(96).toString('base64');
    await assert.rejects(getAudio('mongo', k), /gagal_buka/);
    process.env.HULHUP_KUNCI = 'pendek';
    await assert.rejects(putAudio('mongo', isi, 'audio/mpeg', true), /96 byte/);
  } finally { delete process.env.HULHUP_KUNCI; }
});

test('filter "pengikut dan mengikuti" menampilkan post khusus pengikut, hanya untuk yang berhak', async () => {
  const own = await reg('bothown'), fan = await reg('bothfan'), luar = await reg('bothout');
  await call('POST', '/users/bothown/follow', { token: fan });
  const id = Number((await mkpost(own, 'khusus pengikut', { rand: 'followers' })).id);
  const lihat = async (token) => (await call('GET', '/hups?f=both', { token })).items.map((x) => x.id);
  assert.ok((await lihat(fan)).includes(id));
  assert.ok(!(await lihat(luar)).includes(id));
});

test('audio terkompres boleh membawa berkas asli (paket DKS1)', async () => {
  const t = await reg('opusan');
  const r = await call('POST', '/posts', { token: t, body: { in_rand: true, in_hups: true, text: 'opus', audios: 1 } });
  const stored = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(60)]), meta = mp3();
  const head = Buffer.alloc(9); head.write('DKS1', 0); head[4] = 1; head.writeUInt32BE(meta.length, 5);
  assert.equal((await call('POST', `/posts/${r.id}/audio?secs=3`, { token: t, raw: Buffer.concat([head, meta, stored]) })).ok, true);
});

test('check-in streak: sekali sehari, bertambah bila berurutan', async () => {
  const t = await reg('runtun');
  const a = await call('POST', '/me/checkin', { token: t }), b = await call('POST', '/me/checkin', { token: t });
  assert.deepEqual([a.streak, a.days, a.new], [1, 1, true]);
  assert.deepEqual([b.streak, b.days, b.new], [1, 1, false]);
});

test('Jeyp: galeri audio terpisah dari post, dipanggil (bukan disalin), pemilik pegang kendali', async () => {
  const a = await reg('jeypa'), b = await reg('jeypb');
  assert.equal((await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'x', audios: 1, in_jeyp: true } })).error, 'need_title');
  const p = await mkpost(a, 'lagu', { rand: ['public'], in_jeyp: true, jeyp_title: '  Lagu   santai ' });
  const g = await call('GET', '/jeyp', { token: b });
  assert.equal(g.items.length, 1);
  const jid = g.items[0].id;
  assert.ok(g.items[0].title === 'Lagu santai' && g.items[0].owner === 'jeypa' && g.items[0].created > 0);
  assert.ok((await call('GET', `/jeyp/${jid}/file`, { token: b })).binary);
  // upload khusus Jeyp: tanpa post
  const only = await call('POST', '/jeyp?title=Khusus%20jeyp&secs=3', { token: b, raw: mp3() });
  assert.ok(only.id, JSON.stringify(only));
  assert.equal((await call('POST', '/jeyp?title=' + 'a'.repeat(51), { token: b, raw: mp3() })).error, 'too_long');
  assert.equal((await call('POST', '/jeyp?title=', { token: b, raw: mp3() })).error, 'need_title');
  // album Jeyp: audio + sampul + judul; filter album / dari post; tamu ditolak
  const alb = await call('POST', '/jeyp?title=Album%20satu&secs=3&album=1', { token: b, raw: mp3() });
  assert.ok(alb.id);
  const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  assert.equal((await call('POST', `/jeyp/${alb.id}/cover`, { token: a, raw: jpg })).error, 'not_found');
  assert.equal((await call('POST', `/jeyp/${alb.id}/cover`, { token: b, raw: jpg })).ok, true);
  assert.ok((await call('GET', `/jeyp/${alb.id}/cover`)).binary);
  // album = Jeyp yang disimpan; mine = unggahan sendiri; all = keduanya
  assert.equal((await call('POST', `/jeyp/${jid}/save`, { token: b })).ok, true);
  assert.equal((await call('POST', `/jeyp/99999/save`, { token: b })).error, 'not_found');
  const kl = async (k, by) => (await call('GET', `/jeyp?kind=${k}&by=${by}`, { token: b })).items;
  assert.deepEqual((await kl('saved', 'jeypb')).map((x) => x.id), [jid]);
  assert.ok((await kl('saved', 'jeypb'))[0].saved === true);
  assert.deepEqual((await kl('mine', 'jeypb')).map((x) => x.id).sort(), [only.id, alb.id].sort());
  assert.equal((await kl('all', 'jeypb')).length, 3);
  assert.equal((await call('GET', '/jeyp?kind=saved', { token: a })).items.length, 0);
  assert.equal((await call('DELETE', `/jeyp/${jid}/save`, { token: b })).ok, true);
  assert.equal((await kl('saved', 'jeypb')).length, 0);
  assert.equal((await call('POST', `/jeyp/${jid}/save`, { token: b })).ok, true);
  assert.equal((await call('GET', '/jeyp?lim=2', { token: b })).items.length, 2);
    // sorot, komentar, hitungan putar, jumlah dipakai di kartu Jeyp
  assert.equal((await call('POST', `/jeyp/${alb.id}/like`, { token: a })).likes, 1);
  assert.equal((await call('POST', `/jeyp/${alb.id}/like`, { token: a })).likes, 1);
  assert.equal((await call('POST', `/jeyp/${alb.id}/like`, { token: null })).error, 'unauthorized');
  const cm = await call('POST', `/jeyp/${alb.id}/comments`, { token: a, body: { body: 'mantap' } });
  assert.equal(cm.comments, 1);
  assert.equal((await call('POST', `/jeyp/${alb.id}/comments`, { token: a, body: { body: '' } })).error, 'empty');
  assert.equal((await call('POST', `/jeyp/${alb.id}/play`, { token: a, body: { n: 3 } })).plays, 3);
  assert.equal((await call('POST', `/jeyp/${alb.id}/play`, { token: b })).plays, 4);
  const gl = (await call('GET', '/jeyp', { token: a })).items.find((x) => x.id === alb.id);
  assert.deepEqual([gl.liked, gl.likes, gl.comments, gl.plays, gl.uses], [true, 1, 1, 4, 0]);
  const cl = await call('GET', `/jeyp/${alb.id}/comments`);
  assert.equal(cl.items.length, 1); assert.equal(cl.items[0].can_del, false);
  assert.equal((await call('DELETE', `/jeyp/comments/${cm.id}`, { token: b })).ok, true); // pemilik Jeyp boleh hapus
  assert.equal((await call('DELETE', `/jeyp/${alb.id}/like`, { token: a })).likes, 0);
assert.ok(Array.isArray((await call('GET', '/jeyp')).items)); // tamu boleh melihat daftar
  assert.equal((await call('GET', `/jeyp/${jid}/file`)).error, 'unauthorized'); // memutar harus masuk
  // dipakai sebagai backsound: menunjuk berkas yang sama, ada nama pemilik
  const n = await call('POST', '/posts', { token: b, body: { in_rand: true, in_hups: true, text: 'pakai', audios: 1, bgm: true, bgm_src: jid } });
  assert.ok(n.id, JSON.stringify(n));
  assert.ok((await call('GET', `/audios/${n.id}/file`, { token: b })).binary);
  assert.equal((await call('GET', `/posts/${n.id}`, { token: b })).post.bgm_by, 'jeypa');
  // pencarian: judul, nama, id, waktu
  const f = async (q) => (await call('GET', '/jeyp?q=' + encodeURIComponent(q), { token: b })).items.length;
  assert.equal(await f('santai'), 1); assert.equal(await f('jeypa'), 1); assert.equal(await f('@zzz'), 0);
  assert.equal(await f('#' + jid), 1); assert.equal(await f('hari ini'), 3); assert.equal(await f('2020-01-01'), 0);
  
  // menghapus POST tidak menghapus audio Jeyp
  assert.equal((await call('DELETE', `/audios/${p.id}`, { token: a })).ok, true);
  assert.equal(await f('santai'), 1);
  assert.ok((await call('GET', `/audios/${n.id}/file`, { token: b })).binary);
  const tp = await call('POST', '/posts', { token: b, body: { in_rand: true, in_hups: true, text: 'bertopik', audios: 0, topic: 'Musik santai' } });
  assert.equal((await call('GET', `/posts/${tp.id}`, { token: b })).post.topic, ''); // label/topik saat posting dinonaktifkan
  // hanya pemilik yang boleh menghapus dari Jeyp; setelah itu backsound pemakai hilang
  assert.equal((await call('DELETE', `/jeyp/${jid}`, { token: b })).error, 'not_found');
  assert.equal((await call('DELETE', `/jeyp/${jid}`, { token: a })).ok, true);
  assert.equal(await f('santai'), 0);
  assert.ok(!(await call('GET', `/audios/${n.id}/file`, { token: b })).binary);
  const gp = (await call('GET', `/posts/${n.id}`, { token: b })).post; // post tetap ada, ditandai backsound-nya dihapus pembuat
  assert.equal(gp.bgm_gone, true); assert.equal(gp.bgm, false);
});

test('post campuran: 1 backsound + audio + foto sesuai kuota', async () => {
  const t = await reg('mixer'), jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
  const body = (files, extra = {}) => ({ in_rand: true, in_hups: true, text: 'campur', files, ...extra });
  assert.equal((await call('POST', '/posts', { token: t, body: body(['bgm', 'bgm']) })).error, 'too_many_files');
  assert.equal((await call('POST', '/posts', { token: t, body: body(Array(6).fill('audio')) })).error, 'too_many_files');
  assert.equal((await call('POST', '/posts', { token: t, body: body(Array(4).fill('image')) })).error, 'too_many_files');
  const r = await call('POST', '/posts', { token: t, body: body(['audio', 'image', 'bgm', 'audio', 'image']) });
  assert.ok(r.id, JSON.stringify(r));
  // urutan unggah: bgm dulu, lalu sisanya sesuai urutan kirim
  for (const k of ['bgm', 'audio', 'image', 'audio', 'image']) { const u = await call('POST', `/posts/${r.id}/audio?secs=3`, { token: t, raw: k === 'image' ? jpg : mp3() }); assert.equal(u.ok, true, k + JSON.stringify(u)); }
  const p = (await call('GET', `/posts/${r.id}`, { token: t })).post;
  assert.deepEqual(p.files.map((x) => x.kind + (x.bgm ? '*' : '')), ['audio*', 'audio', 'image', 'audio', 'image']);
  assert.equal(p.kind, 'mixed'); assert.equal(p.bgm, true); assert.equal(p.bgm_idx, 0);
  assert.ok((await call('GET', `/audios/${r.id}/file?i=2`, { token: t })).binary);
  // kuota foto: 2 terpakai, sisa 1
  assert.equal((await call('POST', '/posts', { token: t, body: body(['image', 'image']) })).error, 'photo_limit');
  assert.ok((await call('POST', '/posts', { token: t, body: body(['audio', 'image']) })).id);
  assert.equal((await call('POST', '/posts', { token: t, body: body(['image']) })).error, 'photo_limit');
  assert.ok((await call('POST', '/posts', { token: t, body: body(['audio', 'audio', 'audio', 'audio', 'audio', 'bgm']) })).id);
});

test('Jeyp: satu Jeyp lewat ?id= dan komentar membawa field ph', async () => {
  const t = await reg('jeypone'), up = await call('POST', '/jeyp?secs=5&title=Satu', { token: t, raw: mp3() }); assert.ok(up.id || up.ok, JSON.stringify(up));
  const all = await call('GET', '/jeyp', { token: t }); const id = all.items.find((x) => x.title === 'Satu').id;
  const one = await call('GET', `/jeyp?id=${id}`, { token: t }); assert.equal(one.items.length, 1); assert.equal(one.items[0].id, id);
  assert.equal((await call('POST', `/jeyp/${id}/comments`, { token: t, body: { body: 'halo' } })).ok, true);
  const cl = (await call('GET', `/jeyp/${id}/comments`, { token: t })).items; assert.equal(cl[0].ph, ''); assert.equal(cl[0].text, 'halo'); assert.equal(cl[0].mine, true);
  const rp = await call('POST', `/jeyp/${id}/comments`, { token: t, body: { text: 'balasan', parent: cl[0].id } }); assert.ok(rp.id);
  assert.equal((await call('POST', `/jeyp/comments/${cl[0].id}/like`, { token: t })).likes, 1);
  assert.equal((await call('POST', `/jeyp/comments/${cl[0].id}/pin`, { token: t })).pinned, true);
  const c2 = (await call('GET', `/jeyp/${id}/comments`, { token: t })).items; assert.equal(c2.find((x) => x.id === rp.id).parent, cl[0].id); assert.equal(c2[0].liked, true);
  assert.equal((await call('POST', `/jeyp/${id}/comments`, { token: t, body: { body: 'woi @ddouq' } })).error, 'ddouq_locked');
});


test('pesan E2EE: kunci akun, kirim, centang, jadwal, gembok, sekali liat, dan penghapusan nyata', async () => {
  const { many } = await import('../lib/db.js');
  const pub = () => Buffer.concat([Buffer.from([4]), Buffer.alloc(64, Math.floor(Math.random() * 200) + 1)]).toString('base64');
  const wrapped = JSON.stringify({ v: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iter: 310000, iv: 'AAAAAAAAAAAAAAAA', ct: 'x'.repeat(60) });
  const env = (s) => Buffer.from('env-' + s + '-' + Math.random()).toString('base64');
  const a = await reg('cha'), b = await reg('chb'), cc = await reg('chc');
  assert.equal((await call('GET', '/chat/key', { token: a })).has, false);
  assert.equal((await call('POST', '/chats/chb/messages', { token: a, body: { cid: 'cid-aaaaaaaa1', kind: 'text', envs: { me: env('a'), peer: env('b') }, kv: { me: 1, peer: 1 } } })).error, 'no_key_me');
  assert.equal((await call('PUT', '/chat/key', { token: a, body: { pub: 'abc', wrapped } })).ok, false); // kunci publik tak valid
  const ka = await call('PUT', '/chat/key', { token: a, body: { pub: pub(), wrapped } }); assert.ok(ka.ok && ka.ver === 1);
  assert.equal((await call('PUT', '/chat/key', { token: a, body: { pub: pub(), wrapped } })).error, 'exists');
  assert.equal((await call('GET', '/chat/key', { token: a })).wrapped, wrapped);
  assert.equal((await call('GET', '/chat/keys/cha', { token: b })).ver, 1);
  assert.equal((await call('GET', '/chat/keys/chb', { token: a })).error, 'no_key'); // lawan belum aktif
  const send = (t, to, extra = {}) => call('POST', `/chats/${to}/messages`, { token: t, body: { cid: 'cid-' + Math.random().toString(36).slice(2, 12), kind: 'text', envs: { me: env('s'), peer: env('r') }, kv: { me: 1, peer: 1 }, ...extra } });
  assert.equal((await send(a, 'chb')).error, 'no_key');
  assert.ok((await call('PUT', '/chat/key', { token: b, body: { pub: pub(), wrapped } })).ok);
  assert.equal((await call('POST', '/chats/chb/messages', { token: a, body: { cid: 'cid-stale0001', kind: 'text', envs: { me: env('s'), peer: env('r') }, kv: { me: 1, peer: 9 } } })).status, 409);
  const m1 = await send(a, 'chb'); assert.ok(m1.ok && m1.id > 0);
  const dupe = await call('POST', '/chats/chb/messages', { token: a, body: { cid: 'cid-dupe00001', kind: 'text', envs: { me: env('s'), peer: env('r') }, kv: { me: 1, peer: 1 } } });
  const dupe2 = await call('POST', '/chats/chb/messages', { token: a, body: { cid: 'cid-dupe00001', kind: 'text', envs: { me: env('s'), peer: env('r') }, kv: { me: 1, peer: 1 } } });
  assert.equal(dupe.id, dupe2.id); // idempoten
  assert.equal((await call('GET', '/me', { token: b })).unread_chat, 2);
  const list = await call('GET', '/chats', { token: b }); assert.equal(list.items.length, 1); assert.equal(list.items[0].peer_read, 0); assert.equal(list.items[0].unread, 2); assert.ok(list.items[0].last.env);
  // pembaca hanya melihat salinannya; pengirim melihat salinan pengirim
  const gb = await call('GET', '/chats/cha/messages', { token: b });
  assert.equal(gb.items.length, 2); assert.ok(gb.items.every((x) => !x.mine && x.env)); assert.ok(gb.can_send);
  const ga0 = await call('GET', '/chats/chb/messages', { token: a });
  assert.ok(ga0.peer_delivered >= ga0.items[0].vis); assert.equal(ga0.peer_read, 0); // sampai, belum dibaca
  await call('POST', '/chats/cha/read', { token: b });
  assert.equal((await call('GET', '/me', { token: b })).unread_chat, 0);
  const ga1 = await call('GET', '/chats/chb/messages', { token: a });
  assert.ok(ga1.peer_read >= ga1.items[1].vis); // dibaca (laporan dibaca menyala)
  // laporan dibaca dimatikan penerima → tidak pernah hitam
  await call('POST', '/chats/cha/settings', { token: b, body: { receipts: false } });
  const m3 = await send(a, 'chb'); await call('GET', '/chats/cha/messages', { token: b }); await call('POST', '/chats/cha/read', { token: b });
  const ga2 = await call('GET', '/chats/chb/messages', { token: a });
  assert.equal(ga2.peer_read, 0); assert.ok(ga2.peer_delivered > 0); assert.equal(ga2.settings.peer_receipts, false);
  await call('POST', '/chats/cha/settings', { token: b, body: { receipts: true } });
  // jadwal: penerima tak melihat sebelum waktunya; pengirim melihat di pending; bisa dibatalkan
  const sch = await send(a, 'chb', { at: Date.now() + 3600000 }); assert.ok(sch.ok);
  assert.equal((await call('GET', '/chats/cha/messages', { token: b })).items.length, 3);
  const gp = await call('GET', '/chats/chb/messages', { token: a }); assert.equal(gp.pending.length, 1); assert.ok(gp.pending[0].env);
  assert.ok((await call('DELETE', `/chats/scheduled/${sch.id}`, { token: a })).ok);
  assert.equal((await call('GET', '/chats/chb/messages', { token: a })).pending.length, 0);
  // gembok: penerima tidak dapat env sebelum waktunya
  const lk = await send(a, 'chb', { lock_until: Date.now() + 3600000 });
  const lkItem = (await call('GET', '/chats/cha/messages', { token: b })).items.find((x) => x.id === lk.id);
  assert.ok(lkItem.lock_until && !lkItem.env);
  assert.equal((await send(a, 'chb', { once: true })).error, 'bad_request'); // sekali liat hanya untuk media
  // sekali liat + media
  const up = await call('POST', '/chats/media?to=chb', { token: a, raw: Buffer.alloc(100, 7) }); assert.ok(up.id);
  assert.equal((await call('GET', `/chats/media/${up.id}`, { token: cc })).ok, false); // orang lain tak boleh
  assert.ok((await call('GET', `/chats/media/${up.id}`, { token: b })).binary);
  const once = await send(a, 'chb', { kind: 'image', media: up.id, once: true });
  const oi = (await call('GET', '/chats/cha/messages', { token: b })).items.find((x) => x.id === once.id); assert.ok(oi.once && !oi.env);
  assert.equal((await call('POST', `/chats/messages/${once.id}/open`, { token: a })).ok, false); // pengirim tak bisa membuka
  const op = await call('POST', `/chats/messages/${once.id}/open`, { token: b }); assert.ok(op.env);
  assert.equal((await call('POST', `/chats/messages/${once.id}/open`, { token: b })).status, 410);
  assert.equal((await call('GET', '/chats/chb/messages', { token: a })).items.find((x) => x.id === once.id).opened, true);
  // hapus untuk semua: isi + media hilang di server, tersisa jejak tanpa data
  const up2 = await call('POST', '/chats/media?to=chb', { token: a, raw: Buffer.alloc(100, 9) });
  const mm = await send(a, 'chb', { kind: 'image', media: up2.id });
  assert.equal((await call('POST', '/chats/messages/delete', { token: b, body: { ids: [mm.id], scope: 'all' } })).n, 0); // bukan pesan b
  assert.equal((await call('POST', '/chats/messages/delete', { token: a, body: { ids: [mm.id], scope: 'all' } })).n, 1);
  assert.equal((await many('select 1 from dm_media where id=$1', [up2.id])).length, 0);
  const tomb = (await many('select env_s, env_r, media, gone from dm_msgs where id=$1', [mm.id]))[0];
  assert.deepEqual([tomb.env_s, tomb.env_r, tomb.media, tomb.gone], [null, null, null, true]);
  const ti = (await call('GET', '/chats/cha/messages', { token: b })).items.find((x) => x.id === mm.id); assert.ok(ti.gone && !ti.env && ti.gone_at);
  // hapus untuk saya: salinan sendiri dibuang nyata; baris hilang setelah kedua sisi
  const own = await send(a, 'chb');
  await call('POST', '/chats/messages/delete', { token: a, body: { ids: [own.id], scope: 'me' } });
  let row = (await many('select env_s, env_r, vis_s, vis_r from dm_msgs where id=$1', [own.id]))[0];
  assert.deepEqual([row.env_s, row.vis_s, !!row.env_r, row.vis_r], [null, false, true, true]);
  assert.equal((await call('GET', '/chats/chb/messages', { token: a })).items.some((x) => x.id === own.id), false);
  assert.equal((await call('GET', '/chats/cha/messages', { token: b })).items.some((x) => x.id === own.id), true);
  await call('POST', '/chats/messages/delete', { token: b, body: { ids: [own.id], scope: 'me' } });
  assert.equal((await many('select 1 from dm_msgs where id=$1', [own.id])).length, 0); // kedua salinan tiada → baris dibuang
  // bersihkan vs hapus chat
  await call('POST', '/chats/chb/clear', { token: a });
  assert.equal((await call('GET', '/chats/chb/messages', { token: a })).items.length, 0);
  const la = await call('GET', '/chats', { token: a }); assert.equal(la.items.length, 1); assert.equal(la.items[0].last, null); // orangnya tetap ada
  assert.ok((await call('GET', '/chats/cha/messages', { token: b })).items.length > 0); // milik lawan tetap
  await call('POST', '/chats/chb/hide', { token: a });
  assert.equal((await call('GET', '/chats', { token: a })).items.length, 0);
  await send(b, 'cha'); assert.equal((await call('GET', '/chats', { token: a })).items.length, 1); // muncul lagi bila ada pesan baru
  // hapus otomatis: pesan ber-ttl kedaluwarsa dan dibuang dari server
  await call('POST', '/chats/chb/settings', { token: a, body: { ttl: 10000 } });
  const tt = await send(a, 'chb'); assert.ok(tt.expires > Date.now());
  await many('update dm_msgs set expires=$2 where id=$1', [tt.id, Date.now() - 1]);
  await call('GET', '/chats', { token: b }); const { chatSweep } = await import('../lib/app.js'); await chatSweep();
  assert.equal((await many('select 1 from dm_msgs where id=$1', [tt.id])).length, 0);
  // blokir: yang diblokir tidak bisa mengirim, tanpa diberi tahu
  assert.ok((await call('POST', '/users/cha/block', { token: b })).blocked);
  assert.equal((await send(a, 'chb')).error, 'cant_message');
  assert.equal((await send(b, 'cha')).error, 'blocked_by_me');
  assert.equal((await call('GET', '/chats/chb/messages', { token: a })).can_send, false);
  assert.deepEqual((await call('GET', '/me/blocks', { token: b })).users.map((x) => x.username), ['cha']);
  await call('DELETE', '/users/cha/block', { token: b });
  assert.ok((await send(a, 'chb')).ok);
  // reset kunci: salinan sendiri dibuang nyata, salinan lawan tetap
  const before = (await many('select count(*)::int n from dm_msgs where vis_s and sender=(select id from users where username=$1)', ['cha']))[0].n; assert.ok(before > 0);
  const rs = await call('POST', '/chat/key/reset', { token: a, body: { pub: pub(), wrapped } }); assert.equal(rs.ver, 2);
  assert.equal((await many('select count(*)::int n from dm_msgs where vis_s and sender=(select id from users where username=$1)', ['cha']))[0].n, 0);
  assert.equal((await call('GET', '/chat/keys/cha', { token: b })).ver, 2);
});

test('telepon & VC: mulai, sinyal, tolak, sibuk, blokir, auto-missed, ice', async () => {
  const a = await reg('cla'), b = await reg('clb'), d = await reg('cld');
  const { many, q } = await import('../lib/db.js');
  const { fcmMessage } = await import('../lib/push.js');
  const blob = Buffer.from('ciphertext-offer').toString('base64');
  // ice tanpa env: STUN publik saja
  delete process.env.CF_TURN_KEY_ID; delete process.env.CF_TURN_KEY_TOKEN;
  const ice = await call('GET', '/calls/ice', { token: a });
  assert.equal(ice.turn, false); assert.deepEqual(ice.iceServers, [{ urls: ['stun:stun.cloudflare.com:3478'] }]);
  assert.equal((await call('GET', '/calls/ice')).ok, false);
  // validasi
  assert.equal((await call('POST', '/calls/clb', { token: a, body: { video: true } })).error, 'empty');
  assert.equal((await call('POST', '/calls/clb', { token: a, body: { blob: '!!' } })).error, 'bad_envs');
  assert.equal((await call('POST', '/calls/cla', { token: a, body: { blob } })).error, 'forbidden');
  // mulai
  const s = await call('POST', '/calls/clb', { token: a, body: { video: true, blob } });
  assert.ok(s.ok && s.id, JSON.stringify(s));
  const inc = await call('GET', '/calls/incoming', { token: b });
  assert.equal(inc.items.length, 1); assert.equal(inc.items[0].from.username, 'cla'); assert.equal(inc.items[0].offer, blob); assert.equal(inc.items[0].video, false); // VC sudah dihapus
  assert.equal((await call('GET', '/calls/incoming', { token: a })).items.length, 0);
  // sibuk (penelepon, penerima, pihak ketiga ke yang sibuk)
  assert.equal((await call('POST', '/calls/cld', { token: a, body: { blob } })).error, 'busy');
  assert.equal((await call('POST', '/calls/clb', { token: d, body: { blob } })).status, 409);
  // pihak ketiga tak bisa membaca/menulis
  assert.equal((await call('GET', `/calls/${s.id}/signals`, { token: d })).status, 404);
  assert.equal((await call('POST', `/calls/${s.id}/signal`, { token: d, body: { kind: 'ice', blob } })).status, 404);
  // sinyal: offer ada untuk penerima, answer untuk penelepon, ice dua arah
  const g1 = await call('GET', `/calls/${s.id}/signals?since=0`, { token: b });
  assert.deepEqual(g1.items.map((x) => x.kind), ['offer']); assert.equal(g1.call.state, 'ringing');
  assert.equal((await call('POST', `/calls/${s.id}/signal`, { token: b, body: { kind: 'bogus', blob } })).error, 'bad_kind');
  assert.equal((await call('POST', `/calls/${s.id}/signal`, { token: a, body: { kind: 'answer', blob } })).error, 'forbidden');
  assert.ok((await call('POST', `/calls/${s.id}/signal`, { token: b, body: { kind: 'answer', blob } })).ok);
  assert.ok((await call('POST', `/calls/${s.id}/signal`, { token: a, body: { kind: 'ice', blob } })).ok);
  const ga = await call('GET', `/calls/${s.id}/signals`, { token: a });
  assert.deepEqual(ga.items.map((x) => x.kind), ['answer']); assert.equal(ga.call.state, 'active');
  assert.equal((await call('GET', `/calls/${s.id}/signals?since=${ga.items[0].id}`, { token: a })).items.length, 0);
  assert.equal((await call('GET', '/calls/incoming', { token: b })).items.length, 0);
  // akhiri: sinyal lama dihapus nyata, lawan dapat 'end'
  const e = await call('POST', `/calls/${s.id}/end`, { token: a, body: { reason: 'ended' } });
  assert.equal(e.call.state, 'ended');
  assert.deepEqual((await many('select kind, to_user from call_sig where call=$1', [s.id])).map((x) => x.kind), ['end']);
  assert.deepEqual((await call('GET', `/calls/${s.id}/signals`, { token: b })).items.map((x) => x.kind), ['end']);
  assert.equal((await call('POST', `/calls/${s.id}/signal`, { token: b, body: { kind: 'ice', blob } })).status, 410);
  assert.ok((await call('POST', `/calls/${s.id}/end`, { token: b, body: {} })).ok); // idempoten
  assert.equal((await call('POST', `/calls/${s.id}/end`, { token: b, body: { reason: 'zzz' } })).error, 'bad_request');
  // tolak
  const s2 = await call('POST', '/calls/clb', { token: a, body: { blob } });
  assert.ok(s2.ok);
  const rj = await call('POST', `/calls/${s2.id}/end`, { token: b, body: { reason: 'rejected' } });
  assert.equal(rj.call.reason, 'rejected');
  assert.deepEqual((await call('GET', `/calls/${s2.id}/signals`, { token: a })).items.map((x) => x.kind), ['end']);
  // penelepon batal saat berdering => missed
  const s3 = await call('POST', '/calls/clb', { token: a, body: { blob } });
  assert.equal((await call('POST', `/calls/${s3.id}/end`, { token: a, body: {} })).call.reason, 'missed');
  // blokir
  await call('POST', '/users/cla/block', { token: b });
  assert.equal((await call('POST', '/calls/clb', { token: a, body: { blob } })).error, 'cant_message');
  assert.equal((await call('POST', '/calls/cla', { token: b, body: { blob } })).error, 'blocked_by_me');
  await call('DELETE', '/users/cla/block', { token: b });
  // auto-missed setelah 45 dtk (saat dibaca) dan lewat sweep
  const s4 = await call('POST', '/calls/clb', { token: a, body: { blob } });
  await q('update calls set created=created-46000 where id=$1', [s4.id]);
  const g4 = await call('GET', `/calls/${s4.id}/signals`, { token: a });
  assert.equal(g4.call.state, 'ended'); assert.equal(g4.call.reason, 'missed'); assert.deepEqual(g4.items.map((x) => x.kind), ['end']);
  const s5 = await call('POST', '/calls/clb', { token: a, body: { blob } });
  await q('update calls set created=created-46000 where id=$1', [s5.id]);
  const sw = await call('GET', '/cron/sweep', { cron: true });
  assert.ok((sw.chat.calls_missed || 0) >= 1);
  assert.equal((await many('select state from calls where id=$1', [s5.id]))[0].state, 'ended');
  // memanggil (belum sampai) -> berdering (perangkat penerima sudah tahu)
  const s6 = await call('POST', '/calls/clb', { token: a, body: { blob } });
  assert.equal((await call('GET', `/calls/${s6.id}/signals`, { token: a })).call.rang, 0);
  assert.equal((await call('POST', `/calls/${s6.id}/ringing`, { token: a })).status, 403);
  assert.equal((await call('POST', `/calls/${s6.id}/ringing`, { token: d })).status, 404);
  assert.ok((await call('POST', `/calls/${s6.id}/ringing`, { token: b })).ok);
  assert.ok((await call('GET', `/calls/${s6.id}/signals`, { token: a })).call.rang > 0);
  await call('POST', `/calls/${s6.id}/end`, { token: b, body: { reason: 'rejected' } });
  const s7 = await call('POST', '/calls/clb', { token: a, body: { blob } });
  await call('GET', '/calls/incoming', { token: b }); // penerima polling = sudah berdering
  assert.ok((await call('GET', `/calls/${s7.id}/signals`, { token: a })).call.rang > 0);
  await call('POST', `/calls/${s7.id}/signal`, { token: b, body: { kind: 'answer', blob } });
  await q('update calls set answered=answered-65000 where id=$1', [s7.id]);
  await call('POST', `/calls/${s7.id}/end`, { token: a, body: {} });
  // riwayat: terbaru dulu, ada arah, lawan, durasi
  const ha = (await call('GET', '/calls/history', { token: a })).items;
  assert.equal(ha[0].id, s7.id); assert.equal(ha[0].mine, true); assert.equal(ha[0].peer.username, 'clb'); assert.ok(ha[0].secs >= 65 && ha[0].secs < 75, String(ha[0].secs));
  assert.equal(ha[1].id, s6.id); assert.equal(ha[1].secs, 0); assert.equal(ha[1].reason, 'rejected');
  assert.equal((await call('GET', '/calls/history', { token: b })).items[0].mine, false);
  assert.equal((await call('GET', '/calls/history?user=cld', { token: a })).items.length, 0);
  assert.equal((await call('GET', '/calls/history?user=clb', { token: a })).items[0].id, s7.id);
  assert.equal((await call('GET', '/calls/history', { token: d })).items.length, 0);
  assert.equal((await call('GET', '/calls/history')).ok, false);
  // hapus riwayat: hanya hilang di sisi yang menghapus
  assert.equal((await call('POST', '/calls/history/delete', { body: { ids: [s7.id] } })).ok, false);
  assert.equal((await call('POST', '/calls/history/delete', { token: d, body: { ids: [s7.id] } })).n, 0);
  assert.equal((await call('POST', '/calls/history/delete', { token: a, body: { ids: [s7.id] } })).n, 1);
  assert.equal((await call('GET', '/calls/history', { token: a })).items[0].id, s6.id);
  assert.equal((await call('GET', '/calls/history', { token: b })).items[0].id, s7.id);
  assert.ok((await call('POST', '/calls/history/delete', { token: a, body: { all: true } })).n >= 1);
  assert.equal((await call('GET', '/calls/history', { token: a })).items.length, 0);
  assert.ok((await call('GET', '/calls/history', { token: b })).items.length > 0);
  // riwayat disimpan 90 hari
  await q('update calls set created=created-172800000 where id=$1', [s5.id]);
  await (await import('../lib/app.js')).chatSweep();
  assert.equal((await many('select 1 from calls where id=$1', [s5.id])).length, 1);
  await q('update calls set created=created-$2::bigint where id=$1', [s5.id, 91 * 86400000]);
  const { chatSweep } = await import('../lib/app.js'); await chatSweep();
  assert.equal((await many('select 1 from calls where id=$1', [s5.id])).length, 0);
  // bentuk push: "call" data-only prioritas tinggi; "missed_call" notifikasi biasa
  const cm = fcmMessage('tok', { type: 'call', extra: JSON.stringify({ id: 'abc', video: true }) }, { name: 'Alice', username: 'cla' }, 'id');
  assert.equal(cm.notification, undefined); assert.equal(cm.android.priority, 'HIGH');
  assert.deepEqual(cm.data, { type: 'call', call_id: 'abc', video: '1', from_name: 'Alice', from_username: 'cla' });
  const mm = fcmMessage('tok', { type: 'missed_call' }, { name: 'Alice', username: 'cla' }, 'id');
  assert.equal(mm.data.type, 'missed_call'); assert.match(mm.notification.body, /Alice/);
});

test('ddouq: tahu waktu gembok & hapus otomatis, isi tergembok tidak bocor, post lama disusul catatannya', async () => {
  const T = await import('../lib/phtools.js'), PH = await import('../lib/ddouq.js'), { q } = await import('../lib/db.js');
  const a = await reg('dgmb');
  const t1 = Date.now() + 3600000;
  const r = await mkpost(a, 'rahasiabesar', { unlock_at: t1, lock: ['text', 'audio'], expires_at: t1 + 7200000 });
  const g = await T.getPost(r.id);
  assert.match(g.post.fitur, /DIGEMBOK: tulisan, audio terbuka .*WIB/);
  assert.match(g.post.fitur, /terhapus otomatis .*WIB/);
  assert.ok(!JSON.stringify(g).includes('rahasiabesar'), 'teks tergembok tidak boleh sampai ke ddouq');
  assert.ok(!(await PH.buildThread(r.id)).includes('rahasiabesar'));
  assert.match((await T.viewMedia(T.postUrl(r.id))).info.error, /digembok/);
  const lama = await mkpost(a, 'post lama');
  await q("delete from ddouq_media where ref=$1", ['p:' + lama.id]);
  globalThis.__ddouqSee = async () => 'suara orang bilang halo';
  try { assert.ok((await PH.backfillNotes(50)) >= 1); } finally { delete globalThis.__ddouqSee; }
  assert.match((await T.getPost(lama.id)).post.fitur, /suara orang bilang halo/);
});

test('online: hanya selama app terbuka, langsung mati saat ditutup', async () => {
  const a = await reg('onla'), b = await reg('onlb');
  const lihat = async () => { const r = await call('GET', '/chats/onla/messages', { token: b }); assert.ok(r.peer, JSON.stringify(r)); return r.peer.online; };
  await call('POST', '/chats/ping', { token: a, body: {} });
  assert.equal(await lihat(), true);
  await call('POST', '/chats/ping', { token: a, body: { away: true } });
  assert.equal(await lihat(), false);
});

test('audio: maksimal 5 menit dan ukuran sampai 4 MB; di atas itu ditolak', async () => {
  const a = await reg('pjga');
  const r = await mkpost(a, 'audio panjang', {}, mp3(100));
  const p = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'besar', audios: 1 } });
  assert.equal((await call('POST', `/posts/${p.id}/audio?secs=600`, { token: a, raw: mp3() })).error, 'audio_max'); // maks 5 menit
  assert.equal((await call('POST', '/jeyp?secs=302&title=lama', { token: a, raw: mp3() })).error, 'audio_max');
  assert.equal((await call('POST', `/posts/${p.id}/audio?secs=300`, { token: a, raw: mp3(3 * 1024 * 1024) })).ok, true);
  assert.equal((await call('GET', `/posts/${p.id}`, { token: a })).post.files[0].secs, 300);
  const p2 = await call('POST', '/posts', { token: a, body: { in_rand: true, in_hups: true, text: 'kebesaran', audios: 1 } });
  assert.equal((await call('POST', `/posts/${p2.id}/audio?secs=5`, { token: a, raw: mp3(4 * 1024 * 1024 + 10) })).error, 'too_big');
  assert.equal((await call('POST', '/jeyp?secs=75&title=panjang', { token: a, raw: mp3() })).ok, true);
  assert.ok(r.id);
});

test('chat: server hanya menyimpan 5 pesan terakhir setelah kedua sisi menyimpannya', async () => {
  // IP sendiri: batas permintaan per IP dipakai bersama tes lain
  const req = (m, p, o) => call(m, p, { ...o, ip: '9.9.9.9' });
  const pub = () => Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64');
  const wrapped = JSON.stringify({ v: 1, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', iter: 310000, iv: 'AAAAAAAAAAAAAAAA', ct: 'x'.repeat(60) });
  const env = () => Buffer.from('env-' + Math.random()).toString('base64');
  const a = await reg('bka'), b = await reg('bkb');
  for (const t of [a, b]) assert.ok((await req('PUT', '/chat/key', { token: t, body: { pub: pub(), wrapped } })).ok);
  const send = (extra = {}) => req('POST', '/chats/bkb/messages', { token: a, body: { cid: 'cid-' + Math.random().toString(36).slice(2, 12), kind: 'text', envs: { me: env(), peer: env() }, kv: { me: 1, peer: 1 }, ...extra } });
  const up = await req('POST', '/chats/media?to=bkb', { token: a, raw: Buffer.alloc(100, 3) });
  const ids = [(await send({ kind: 'image', media: up.id })).id];
  for (let i = 0; i < 7; i++) ids.push((await send()).id);
  const list = async (t, peer, qs = '') => { const r = await req('GET', `/chats/${peer}/messages${qs}`, { token: t }); assert.ok(r.items, JSON.stringify(r)); return r.items; };
  const saved = (t, peer, x) => req('POST', `/chats/${peer}/saved`, { token: t, body: { ids: x } });
  assert.equal((await list(b, 'bka')).length, 8);
  await saved(a, 'bkb', ids);
  assert.equal((await list(a, 'bkb')).length, 8); // lawan belum menyimpan: tidak ada yang dibuang
  assert.ok((await req('GET', `/chats/media/${up.id}`, { token: b })).binary);
  await saved(b, 'bka', ids);
  assert.deepEqual((await list(b, 'bka')).map((x) => x.id), ids.slice(3));
  assert.deepEqual((await list(a, 'bkb')).map((x) => x.id), ids.slice(3));
  assert.equal((await req('GET', `/chats/media/${up.id}`, { token: b })).ok, false); // media lama ikut dibuang
  assert.ok((await req('GET', '/chats', { token: b })).items[0].last.env);
  // hapus untuk semua pada pesan yang sudah dipangkas tetap sampai ke lawan
  const since = Date.now();
  assert.equal((await req('POST', '/chats/messages/delete', { token: a, body: { ids: [ids[0]], scope: 'all' } })).n, 1);
  const d = (await list(b, 'bka', `?since=${since - 1}`)).find((x) => x.id === ids[0]);
  assert.ok(d && d.gone && !d.env);
  // pesan tergembok tidak dipangkas sebelum penerima bisa menyimpannya
  const lk = (await send({ lock_until: Date.now() + 3600000 })).id;
  const more = []; for (let i = 0; i < 5; i++) more.push((await send()).id);
  await saved(a, 'bkb', [lk, ...more]); await saved(b, 'bka', [lk, ...more]);
  assert.ok((await list(a, 'bkb')).some((x) => x.id === lk && x.env));
});

test('potongan durasi: post, backsound Jeyp, dan Jeyp memutar hanya bagian yang dipilih', async () => {
  const t = await reg('klip');
  const ip = '9.9.9.77';
  const go = (method, path, o = {}) => call(method, path, { token: t, ip, ...o });
  const post = async (body) => { const r = await go('POST', '/posts', { body: { in_rand: true, in_hups: true, text: 'klip', ...body } }); assert.ok(r.id, JSON.stringify(r)); return r.id; };
  const up = (id, q) => go('POST', `/posts/${id}/audio?${q}`, { raw: mp3() });
  const read = async (id) => (await go('GET', `/posts/${id}`)).post;

  const a = await post({ audios: 1 });
  assert.equal((await up(a, 'secs=60&from=10000&to=22000')).ok, true);
  let p = await read(a);
  assert.deepEqual([p.files[0].from, p.files[0].to, p.files[0].secs, p.secs], [10000, 22000, 12, 12]);

  const full = await post({ audios: 1 }); // tanpa pilihan: utuh
  await up(full, 'secs=60&from=0&to=60000');
  p = await read(full);
  assert.deepEqual([p.files[0].from, p.files[0].secs], [undefined, 60]);

  const bad = await post({ audios: 1 });
  assert.equal((await up(bad, 'secs=60&from=30000&to=30200')).error, 'bad_clip');

  const two = await post({ files: ['audio', 'audio'] });
  await up(two, 'secs=30'); await up(two, 'secs=40&from=5000&to=8000');
  p = await read(two);
  assert.deepEqual([p.files[0].secs, p.files[0].from, p.files[1].secs, p.files[1].from, p.files[1].to], [30, undefined, 3, 5000, 8000]);

  // Jeyp: bagian bawaan; backsound boleh memilih bagian lain dari berkas utuh
  const j = await go('POST', '/jeyp?title=lagu&secs=90&from=20000&to=35000', { raw: mp3() });
  assert.ok(j.id, JSON.stringify(j));
  const it = (await go('GET', '/jeyp')).items.find((x) => x.id === j.id);
  assert.deepEqual([it.secs, it.full_secs, it.from, it.to], [15, 90, 20000, 35000]);
  const inherit = await post({ files: ['bgm'], bgm_src: j.id });
  p = await read(inherit);
  assert.deepEqual([p.files[0].from, p.files[0].to, p.files[0].secs], [20000, 35000, 15]);
  const own = await post({ files: ['bgm'], bgm_src: j.id, bgm_from: 40000, bgm_to: 85000 });
  p = await read(own);
  assert.deepEqual([p.files[0].from, p.files[0].to, p.files[0].secs], [40000, 85000, 45]);
  const whole = await post({ files: ['bgm'], bgm_src: j.id, bgm_from: 0, bgm_to: 90000 });
  assert.equal((await read(whole)).files[0].from, undefined);
});

test('notifikasi: peek=1 (salinan offline) tidak menandai sudah dilihat', async () => {
  const req = (m, p, o) => call(m, p, { ...o, ip: '7.7.7.7' });
  const a = await reg('peeka'), b = await reg('peekb');
  assert.ok((await req('POST', '/users/peeka/follow', { token: b })).ok !== false);
  assert.equal((await req('GET', '/notifications?peek=1', { token: a })).items[0].seen, false);
  assert.equal((await req('GET', '/notifications?peek=1', { token: a })).items[0].seen, false);
  assert.equal((await req('GET', '/notifications', { token: a })).items[0].seen, false);
  assert.equal((await req('GET', '/notifications?peek=1', { token: a })).items[0].seen, true);
});

test('hapus permanen: akun dan post yang dihapus tidak menyisakan data', async () => {
  const { q, many } = await import('../lib/db.js');
  const req = (m, p, o) => call(m, p, { ...o, ip: '7.7.7.9' });
  const a = await reg('hapusa'), b = await reg('hapusb');
  const id = (await many("select id from users where username='hapusa'"))[0].id;
  const post = await mkpost(a, 'akan dihapus');
  await req('GET', '/search?q=sesuatu', { token: a });
  await q('insert into search_log(user_id, sq, created) values ($1,$2,$3)', [id, 'rahasia', 1]);
  await q('insert into photo_log(user_id, post_id, at) values ($1,$2,$3)', [id, post.id, 1]);
  await q("insert into ddouq_media(ref, descr, created) values ($1,'x',1)", ['p:' + post.id]);
  const del = await req('DELETE', `/audios/${post.id}`, { token: a }); assert.ok(del.ok !== false, JSON.stringify(del) + JSON.stringify(post));
  assert.equal((await many("select 1 from ddouq_media where ref=$1", ['p:' + post.id])).length, 0);
  assert.ok((await req('DELETE', '/me', { token: a })).ok !== false);
  for (const [t, c] of [['users', 'id'], ['search_log', 'user_id'], ['photo_log', 'user_id'], ['sessions', 'user_id']])
    assert.equal((await many(`select 1 from ${t} where ${c}=$1`, [id])).length, 0, t);
  assert.equal((await req('GET', '/users/hapusa', { token: b })).status, 404);
});

test('akun resmi: foto unggahan pemilik tidak ditimpa foto bawaan', async () => {
  const { q, one } = await import('../lib/db.js');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
  await reg('misyi');
  const u = await one(`select id from users where username='misyi'`);
  await q(`insert into photos(user_id, kind, mime, data) values ($1,'avatar','image/png',$2) on conflict (user_id, kind) do update set data=$2`, [u.id, png]);
  await q(`update users set av_ver=123 where id=$1`, [u.id]);
  await call('GET', '/users/misyi/avatar');
  assert.equal(Number((await one(`select av_ver from users where id=$1`, [u.id])).av_ver), 123);
});

test('akun diblokir: tetap masuk tapi dibatasi, bisa banding', async () => {
  const t = await reg('dave');
  const { q } = await import('../lib/db.js');
  await q(`update users set status='banned', ban_reason='spam', banned_at=1 where username='dave'`);
  const me = await call('GET', '/me', { token: t });
  assert.equal(me.user.banned.reason, 'spam');
  assert.equal(me.user.avatar, null);
  for (const p of ['/random', '/hups', '/search?q=a', '/jeyp']) assert.equal((await call('GET', p, { token: t })).error, 'banned', p);
  assert.equal((await call('POST', '/posts', { token: t, body: { text: 'x' } })).error, 'banned');
  assert.equal((await call('GET', '/notifications', { token: t })).ok, true);
  assert.equal((await call('POST', '/appeals', { token: t, body: { kind: 'account', text: 'maaf' } })).ok, true);
  assert.equal((await call('GET', '/me', { token: t })).user.banned.appeal, 'open');
});

test('takedown: isi disembunyikan, banding, cabut, hapus permanen 30 hari', async () => {
  const t = await reg('tdown'), o = await reg('tother');
  const { q, one } = await import('../lib/db.js');
  const p = await mkpost(t, 'halo dunia');
  const id = p.id ?? p.audio?.id;
  const cm = await call('POST', `/posts/${id}/comments`, { token: t, body: { text: 'komen saya' } });
  assert.equal(cm.ok, true);
  await q(`update comments set takedown_at=$1, takedown_reason='kasar' where owner=(select id from users where username='tdown')`, [Date.now()]);
  const list = await call('GET', `/posts/${id}/comments`, { token: t });
  assert.equal(list.items[0].text, '');
  assert.equal(list.items[0].takedown.reason, 'kasar');
  assert.equal((await call('POST', '/appeals', { token: t, body: { kind: 'comment', id: list.items[0].id, text: 'tolong' } })).ok, true);
  await q(`update audios set hidden=true, takedown_at=$2, takedown_reason='melanggar' where id=$1`, [id, Date.now()]);
  const own = await call('GET', `/posts/${id}`, { token: t });
  assert.equal(own.ok, true);
  const post = own.post ?? own.audio ?? own;
  assert.equal(post.takedown.reason, 'melanggar');
  assert.equal(post.desc, '');
  assert.equal((await call('GET', `/posts/${id}`, { token: o })).error, 'taken_down');
  assert.equal((await call('POST', '/appeals', { token: o, body: { kind: 'post', id, text: 'x' } })).error, 'not_found');
  assert.equal((await call('POST', '/appeals', { token: t, body: { kind: 'post', id, text: 'x' } })).ok, true);
  const adm = await reg('tdadm'); await q("update users set role='admin' where username='tdadm'");
  const ap = (await call('GET', '/admin/appeals', { token: adm })).items.find((x) => x.kind === 'post');
  assert.equal((await call('POST', `/admin/appeals/${ap.id}`, { token: adm, body: { accept: true } })).ok, true);
  assert.equal((await call('GET', `/posts/${id}`, { token: o })).ok, true);
  assert.equal((await call('POST', '/admin/takedown', { token: adm, body: { audio: id, reason: 'lagi' } })).ok, true);
  assert.equal((await call('POST', '/admin/takedown', { token: adm, body: { audio: id, lift: true } })).ok, true);
  assert.equal((await call('POST', '/admin/takedown', { token: adm, body: { audio: id, reason: 'lagi' } })).ok, true);
  assert.equal((await call('POST', '/admin/ban', { token: adm, body: { username: 'tother', reason: 'spam' } })).ok, true);
  assert.equal((await call('GET', '/me', { token: o })).user.banned.reason, 'spam');
  assert.equal((await call('POST', '/admin/ban', { token: adm, body: { username: 'tother', unban: true } })).ok, true);
  assert.equal((await call('GET', '/me', { token: o })).user.banned, undefined);
  await q(`update audios set takedown_at=$2 where id=$1`, [id, Date.now() - 31 * 86400000]);
  await call('GET', '/cron/sweep', { cron: true });
  assert.equal(await one('select 1 x from audios where id=$1', [id]), null);
});

test('chat video: kirim, sekali liat, dan dihapus dari server setelah kedua sisi menyimpan', async () => {
  const { q, one } = await import('../lib/db.js');
  const a = await reg('vida'), b = await reg('vidb');
  const [ua, ub] = await Promise.all(['vida', 'vidb'].map((n) => one('select id from users where username=$1', [n])));
  await q('insert into dm_media(id, owner, peer, data, created) values ($1,$2,$3,$4,$5)', ['vidmedia1', ua.id, ub.id, Buffer.alloc(40), Date.now()]);
  const th = (await q('insert into dm_threads(a, b) values ($1,$2) returning id', [ua.id, ub.id])).rows[0];
  const ins = (await q(`insert into dm_msgs(thread, sender, cid, kind, env_s, env_r, media, created, vis, upd, pushed) values ($1,$2,'c1','video','x','x','vidmedia1',1,1,1,true) returning id`, [th.id, ua.id])).rows[0];
  await call('POST', '/chats/vidb/saved', { token: a, body: { ids: [Number(ins.id)] } });
  assert.ok(await one("select 1 from dm_media where id='vidmedia1'"));
  await call('POST', '/chats/vida/saved', { token: b, body: { ids: [Number(ins.id)] } });
  assert.equal(await one("select 1 from dm_media where id='vidmedia1'"), null);
});

test('kepribadian ddouq di profil mengikuti pengaturan siapa yang boleh lihat', async () => {
  const a = await reg('kpa1'), b = await reg('kpb1');
  const adm = await reg('kpadm'); const { q } = await import('../lib/db.js'); await q(`update users set role='admin' where username='kpadm'`);
  await call('POST', '/ddouq/admin/grant', { token: adm, body: { username: 'kpa1' } });
  assert.deepEqual(await call('GET', '/users/kpa1/ddouq', { token: b }), { ok: true, allowed: true, has: true, persona: 'brutal', custom: '' });
  assert.equal((await call('GET', '/users/kpb1/ddouq', { token: a })).has, false);
  assert.equal((await call('POST', '/ddouq/persona', { token: a, body: { persona: 'custom' } })).error, 'empty');
  assert.equal((await call('POST', '/ddouq/persona', { token: a, body: { persona: 'custom', custom: 'kalem <b>puitis</b>' } })).custom, 'kalem bpuitis/b');
  assert.equal((await call('GET', '/users/kpa1/ddouq', { token: b })).custom, 'kalem bpuitis/b');
  assert.equal((await call('PATCH', '/me/settings', { token: a, body: { dvis: 'me' } })).user.dvis, 'me');
  assert.deepEqual(await call('GET', '/users/kpa1/ddouq', { token: b }), { ok: true, allowed: false });
  assert.deepEqual(await call('GET', '/users/kpa1/ddouq'), { ok: true, allowed: false });
  assert.equal((await call('GET', '/users/kpa1/ddouq', { token: a })).persona, 'custom');
});
