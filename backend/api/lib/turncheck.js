// Uji TURN dari server: minta alokasi relay sungguhan memakai kredensial yang terpasang. Tidak pernah mengembalikan rahasia.
import net from 'node:net';
import dgram from 'node:dgram';
import { createHash, createHmac, randomBytes } from 'node:crypto';

const MAGIC = 0x2112a442;
const attr = (type, val) => { const h = Buffer.alloc(4); h.writeUInt16BE(type, 0); h.writeUInt16BE(val.length, 2); return Buffer.concat([h, val, Buffer.alloc((4 - (val.length % 4)) % 4)]); };
const head = (len, tid) => { const h = Buffer.alloc(20); h.writeUInt16BE(0x0003, 0); h.writeUInt16BE(len, 2); h.writeUInt32BE(MAGIC, 4); tid.copy(h, 8); return h; };
export function allocate(auth) {
  const tid = randomBytes(12); const base = [attr(0x0019, Buffer.from([17, 0, 0, 0]))];
  if (auth) base.push(attr(0x0006, Buffer.from(auth.user)), attr(0x0014, Buffer.from(auth.realm)), attr(0x0015, auth.nonce));
  const body = Buffer.concat(base);
  if (!auth) return Buffer.concat([head(body.length, tid), body]);
  const key = createHash('md5').update(`${auth.user}:${auth.realm}:${auth.pass}`).digest();
  const pre = Buffer.concat([head(body.length + 24, tid), body]);
  return Buffer.concat([pre, attr(0x0008, createHmac('sha1', key).update(pre).digest())]);
}
export function parse(b) {
  const out = { type: b.readUInt16BE(0), code: 0, realm: '', nonce: null, relay: false };
  for (let o = 20; o + 4 <= b.length;) {
    const t = b.readUInt16BE(o), n = b.readUInt16BE(o + 2), v = b.subarray(o + 4, o + 4 + n);
    if (t === 0x0009 && n >= 4) out.code = (v[2] & 7) * 100 + v[3];
    if (t === 0x0014) out.realm = v.toString();
    if (t === 0x0015) out.nonce = Buffer.from(v);
    if (t === 0x0016) out.relay = true;
    o += 4 + n + ((4 - (n % 4)) % 4);
  }
  return out;
}
function dial(host, port, udp) {
  return new Promise((res, rej) => {
    let wait = null; const fail = (e) => { if (wait) wait[1](e); else rej(e); };
    const recv = (m) => { if (wait) { const w = wait; wait = null; w[0](m); } };
    const ask = (msg) => new Promise((ok, no) => { const t = setTimeout(() => { wait = null; no(new Error('timeout')); }, 5000); wait = [(m) => { clearTimeout(t); ok(m); }, (e) => { clearTimeout(t); no(e); }]; send(msg); });
    let send, close;
    if (udp) {
      const s = dgram.createSocket('udp4'); s.on('error', fail); s.on('message', recv);
      send = (m) => s.send(m, port, host); close = () => s.close(); res({ ask, close });
    } else {
      let buf = Buffer.alloc(0);
      const s = net.connect({ host, port, timeout: 5000 }, () => res({ ask, close }));
      s.on('error', fail); s.on('timeout', () => fail(new Error('timeout')));
      s.on('data', (d) => { buf = Buffer.concat([buf, d]); if (buf.length >= 20 && buf.length >= 20 + buf.readUInt16BE(2)) { const m = buf; buf = Buffer.alloc(0); recv(m); } });
      send = (m) => s.write(m); close = () => s.destroy();
    }
  });
}
export async function checkOne(url, user, pass) {
  const m = /^turn:([^:?]+)(?::(\d+))?(?:\?transport=(\w+))?$/.exec(url); if (!m) return { ok: false, why: 'url' };
  const udp = m[3] !== 'tcp'; let c;
  try {
    c = await dial(m[1], Number(m[2] || 3478), udp);
    const first = parse(await c.ask(allocate()));
    if (first.code !== 401 || !first.nonce) return { ok: false, transport: udp ? 'udp' : 'tcp', why: 'no_challenge', code: first.code };
    const r = parse(await c.ask(allocate({ user, pass, realm: first.realm, nonce: first.nonce })));
    return { ok: r.type === 0x0103 && r.relay, transport: udp ? 'udp' : 'tcp', code: r.code };
  } catch (e) { return { ok: false, transport: udp ? 'udp' : 'tcp', why: String(e.code || e.message).slice(0, 40) }; }
  finally { try { c?.close(); } catch {} }
}
