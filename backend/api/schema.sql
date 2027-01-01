-- Hulhup: skema Postgres (Neon). Semua aturan izin ditegakkan di server (API), tidak pernah dipercayakan ke aplikasi.
-- Peran admin, centang, dan status akun hanya bisa diubah langsung di database (tidak ada endpoint admin publik).

CREATE TABLE IF NOT EXISTS users (
  id          BIGSERIAL PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,20}$'),
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  bio         TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 300),
  birth       TEXT NOT NULL,
  pass_hash   TEXT NOT NULL,
  pass_salt   TEXT NOT NULL,
  pvis        TEXT NOT NULL DEFAULT 'public',
  av_ver      BIGINT NOT NULL DEFAULT 0,         -- 0 = tanpa foto
  cv_ver      BIGINT NOT NULL DEFAULT 0,
  taps        BIGINT NOT NULL DEFAULT 0,
  streak      INT NOT NULL DEFAULT 0,
  days        INT NOT NULL DEFAULT 0,
  last_day    TEXT,
  rem         TEXT,
  role        TEXT NOT NULL DEFAULT 'user'   CHECK (role IN ('user','admin')),
  verified    BOOLEAN NOT NULL DEFAULT FALSE,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','banned')),
  followers   INT NOT NULL DEFAULT 0,
  following   INT NOT NULL DEFAULT 0,
  created     BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created     BIGINT NOT NULL,
  expires     BIGINT NOT NULL,
  device      TEXT NOT NULL DEFAULT '',
  last_seen   BIGINT NOT NULL DEFAULT 0
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS device TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen BIGINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS logins (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS photos (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL CHECK (kind IN ('avatar','cover')),
  mime    TEXT NOT NULL,
  data    BYTEA NOT NULL,
  PRIMARY KEY (user_id, kind)
);

CREATE TABLE IF NOT EXISTS audios (
  id        BIGSERIAL PRIMARY KEY,
  owner     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  descr     TEXT NOT NULL DEFAULT '' CHECK (length(descr) <= 200),
  secs      INT NOT NULL CHECK (secs BETWEEN 1 AND 30),
  store     TEXT NOT NULL CHECK (store IN ('mongo','supabase')),   -- 1-20 dtk mongo, 21-30 dtk supabase
  blob_key  TEXT NOT NULL,
  mime      TEXT NOT NULL,
  rand      TEXT NOT NULL DEFAULT 'public',
  pprof     BOOLEAN NOT NULL DEFAULT TRUE,
  hidden    BOOLEAN NOT NULL DEFAULT FALSE,
  likes     INT NOT NULL DEFAULT 0,
  created   BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS audios_owner ON audios(owner);
CREATE INDEX IF NOT EXISTS audios_rand ON audios(rand) WHERE NOT hidden;

CREATE TABLE IF NOT EXISTS audio_to (
  audio_id BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE,
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (audio_id, user_id)
);
CREATE INDEX IF NOT EXISTS audio_to_user ON audio_to(user_id);

CREATE TABLE IF NOT EXISTS likes (
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  audio_id BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, audio_id)
);
CREATE INDEX IF NOT EXISTS likes_audio ON likes(audio_id);

CREATE TABLE IF NOT EXISTS follows (
  src BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dst BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (src, dst)
);
CREATE INDEX IF NOT EXISTS follows_dst ON follows(dst);

CREATE TABLE IF NOT EXISTS rels (
  a       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type    TEXT NOT NULL CHECK (type IN ('friend','best','partner','family')),
  status  TEXT NOT NULL CHECK (status IN ('pending','active')),
  created BIGINT NOT NULL,
  since   BIGINT,
  PRIMARY KEY (a, b),
  CHECK (a <> b)
);
CREATE UNIQUE INDEX IF NOT EXISTS rels_pair ON rels (LEAST(a, b), GREATEST(a, b));
CREATE INDEX IF NOT EXISTS rels_b ON rels(b);

CREATE TABLE IF NOT EXISTS notifs (
  id      BIGSERIAL PRIMARY KEY,
  to_user BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type    TEXT NOT NULL,
  actor   BIGINT REFERENCES users(id) ON DELETE CASCADE,
  audio   BIGINT REFERENCES audios(id) ON DELETE CASCADE,
  extra   TEXT NOT NULL DEFAULT '',
  n       INT,
  seen    BOOLEAN NOT NULL DEFAULT FALSE,
  created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS notifs_to ON notifs(to_user, created DESC);
ALTER TABLE notifs ADD COLUMN IF NOT EXISTS cmt BIGINT;

-- Moderasi: diisi/dibaca hanya lewat database (tidak ada endpoint publik).
CREATE TABLE IF NOT EXISTS reports (
  id           BIGSERIAL PRIMARY KEY,
  reporter     BIGINT REFERENCES users(id) ON DELETE SET NULL,
  target_user  BIGINT REFERENCES users(id) ON DELETE CASCADE,
  target_audio BIGINT REFERENCES audios(id) ON DELETE CASCADE,
  reason       TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','dismissed')),
  created      BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_log (
  id           BIGSERIAL PRIMARY KEY,
  admin        BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action       TEXT NOT NULL,
  target_user  BIGINT,
  target_audio BIGINT,
  reason       TEXT NOT NULL DEFAULT '',
  created      BIGINT NOT NULL
);

CREATE UNLOGGED TABLE IF NOT EXISTS rate_hits (
  k      TEXT NOT NULL,
  win    BIGINT NOT NULL,
  n      INT NOT NULL,
  PRIMARY KEY (k, win)
);

-- Saat akun dihapus, hitungan pengikut/mengikuti/suka milik akun lain ikut dikurangi.
create or replace function users_before_delete() returns trigger language plpgsql as $$
begin
  update users set followers = greatest(0, followers - 1) where id in (select dst from follows where src = old.id);
  update users set following = greatest(0, following - 1) where id in (select src from follows where dst = old.id);
  update audios set likes = greatest(0, likes - 1) where id in (select audio_id from likes where user_id = old.id);
  update comments set likes = greatest(0, likes - 1) where id in (select comment_id from comment_likes where user_id = old.id);
  update poll_opts set votes = greatest(0, votes - 1) where id in (select opt_id from poll_votes where user_id = old.id);
  return old;
end $$;
drop trigger if exists users_before_delete on users;
create trigger users_before_delete before delete on users for each row execute function users_before_delete();

ALTER TABLE users ADD COLUMN IF NOT EXISTS tapf JSONB NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS push_tokens (
  token   TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lang    TEXT DEFAULT 'id',
  created BIGINT
);
CREATE INDEX IF NOT EXISTS push_tokens_user ON push_tokens(user_id);

ALTER TABLE push_tokens ADD COLUMN IF NOT EXISTS remind BOOLEAN DEFAULT TRUE;

-- Hups: tulisan tanpa batas, banyak audio, komentar bersarang, simpan. Tabel audios menjadi tabel "post".
ALTER TABLE audios DROP CONSTRAINT IF EXISTS audios_descr_check;
ALTER TABLE audios DROP CONSTRAINT IF EXISTS audios_secs_check;
ALTER TABLE audios DROP CONSTRAINT IF EXISTS audios_store_check;
ALTER TABLE audios ALTER COLUMN store DROP NOT NULL;
ALTER TABLE audios ALTER COLUMN blob_key DROP NOT NULL;
ALTER TABLE audios ALTER COLUMN mime DROP NOT NULL;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS body TEXT;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS body_key TEXT;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS body_len INT NOT NULL DEFAULT 0;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS in_rand BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS in_hups BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS n_audio INT NOT NULL DEFAULT 1;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS comments INT NOT NULL DEFAULT 0;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS pending BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS audios_hups ON audios(id DESC) WHERE in_hups AND NOT hidden AND NOT pending;

CREATE TABLE IF NOT EXISTS post_audios (
  post_id  BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE,
  idx      INT NOT NULL,
  store    TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  mime     TEXT NOT NULL,
  secs     INT NOT NULL,
  PRIMARY KEY (post_id, idx)
);

CREATE TABLE IF NOT EXISTS comments (
  id       BIGSERIAL PRIMARY KEY,
  post_id  BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE,
  owner    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent   BIGINT REFERENCES comments(id) ON DELETE CASCADE,
  body     TEXT NOT NULL DEFAULT '',
  body_key TEXT,
  body_len INT NOT NULL DEFAULT 0,
  store    TEXT,
  blob_key TEXT,
  mime     TEXT,
  secs     INT NOT NULL DEFAULT 0,
  likes    INT NOT NULL DEFAULT 0,
  pending  BOOLEAN NOT NULL DEFAULT FALSE,
  created  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id, id);
CREATE INDEX IF NOT EXISTS comments_owner ON comments(owner);

CREATE TABLE IF NOT EXISTS comment_likes (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id BIGINT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, comment_id)
);

CREATE TABLE IF NOT EXISTS saves (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE,
  created BIGINT NOT NULL,
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS saves_post ON saves(post_id);

ALTER TABLE users ADD COLUMN IF NOT EXISTS rvis TEXT NOT NULL DEFAULT 'public';

-- Hups v2: backsound, komentar sematan/banyak audio, laporan komentar, tag, kode pemulihan.
ALTER TABLE audios ADD COLUMN IF NOT EXISTS bgm BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS mentions TEXT NOT NULL DEFAULT '';
ALTER TABLE comments ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS n_audio INT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS comment_audios (
  comment_id BIGINT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  idx        INT NOT NULL,
  store      TEXT NOT NULL,
  blob_key   TEXT NOT NULL,
  mime       TEXT NOT NULL,
  secs       INT NOT NULL,
  PRIMARY KEY (comment_id, idx)
);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS target_comment BIGINT REFERENCES comments(id) ON DELETE CASCADE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS rec_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS rec_salt TEXT;

ALTER TABLE audios ADD COLUMN IF NOT EXISTS bgm_idx INT NOT NULL DEFAULT 0;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS media JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Penanda AI (dari metadata berkas) dan penyatuan Acak + Hups.
ALTER TABLE audios ADD COLUMN IF NOT EXISTS ai BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS av_ai BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS ai_self BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS av_ai_self BOOLEAN NOT NULL DEFAULT FALSE;

-- Deks v2: jenis tanda ('made' dibuat AI, 'edited' diedit AI) dan catatan alasan untuk ditinjau.
ALTER TABLE audios ADD COLUMN IF NOT EXISTS ai_kind TEXT NOT NULL DEFAULT '';
ALTER TABLE audios ADD COLUMN IF NOT EXISTS deks TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS av_ai_kind TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS av_deks TEXT;

create table if not exists search_log (id bigserial primary key, user_id bigint not null, sq text not null, created bigint not null);
create index if not exists search_log_user on search_log(user_id, id desc);

-- Hitungan putar dan lihat: tiap akun dihitung 1 kali per post, seberapa sering pun diputar atau dilihat.
ALTER TABLE audios ADD COLUMN IF NOT EXISTS plays INT NOT NULL DEFAULT 0;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS views INT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS post_plays (post_id BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (post_id, user_id));
CREATE TABLE IF NOT EXISTS post_views (post_id BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (post_id, user_id));

-- Nama hubungan custom (maks 100 karakter): tiap pengguna punya daftar sendiri; tiap sisi hubungan boleh memberi nama.
CREATE TABLE IF NOT EXISTS rel_labels (
  id      BIGSERIAL PRIMARY KEY,
  owner   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name    TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 400),
  created BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS rel_labels_owner_name ON rel_labels (owner, lower(name));
ALTER TABLE rels ADD COLUMN IF NOT EXISTS la BIGINT REFERENCES rel_labels(id) ON DELETE SET NULL;
ALTER TABLE rels ADD COLUMN IF NOT EXISTS lb BIGINT REFERENCES rel_labels(id) ON DELETE SET NULL;
ALTER TABLE rels DROP CONSTRAINT IF EXISTS rels_type_check;
ALTER TABLE rels ADD CONSTRAINT rels_type_check CHECK (type IN ('friend','best','partner','family','custom'));

-- Ddouq (AI): akses hanya lewat kode satu-akun yang dikirim admin; batas masukan per jendela waktu.
CREATE TABLE IF NOT EXISTS ddouq_requests (
  id      BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  why     TEXT NOT NULL CHECK (length(why) BETWEEN 1 AND 600),
  status  TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','rejected')),
  created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ddouq_requests_st ON ddouq_requests(status, created);
CREATE TABLE IF NOT EXISTS ddouq_codes (
  code     TEXT PRIMARY KEY,
  to_user  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  used_by  BIGINT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  created  BIGINT NOT NULL,
  used_at  BIGINT
);
CREATE TABLE IF NOT EXISTS ddouq_access (
  user_id   BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code      TEXT UNIQUE,
  granted   BIGINT NOT NULL,
  exempt    BOOLEAN NOT NULL DEFAULT FALSE,
  lim       INT,
  win_start BIGINT NOT NULL DEFAULT 0,
  used      INT NOT NULL DEFAULT 0
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS badge TEXT;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS kind TEXT;
CREATE TABLE IF NOT EXISTS media_slot (id INT PRIMARY KEY, started BIGINT NOT NULL DEFAULT 0, owner BIGINT, post BIGINT);
INSERT INTO media_slot(id) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS ai_comment BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS ai_view BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE ddouq_access ADD COLUMN IF NOT EXISTS persona TEXT NOT NULL DEFAULT 'brutal';
CREATE TABLE IF NOT EXISTS ddouq_chat (
  id      BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role    TEXT NOT NULL CHECK (role IN ('user','ddouq')),
  body    TEXT NOT NULL,
  created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ddouq_chat_u ON ddouq_chat(user_id, id DESC);

-- Ddouq v2: memori per user, progres pencarian, tag khusus, log posting otomatis
CREATE TABLE IF NOT EXISTS ddouq_mem (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notes   TEXT NOT NULL DEFAULT '',
  buf     TEXT NOT NULL DEFAULT '',
  turns   INT NOT NULL DEFAULT 0,
  updated BIGINT NOT NULL DEFAULT 0
);
ALTER TABLE ddouq_chat ADD COLUMN IF NOT EXISTS links JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE ddouq_chat ADD COLUMN IF NOT EXISTS steps JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE ddouq_chat ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'done';
ALTER TABLE audios ADD COLUMN IF NOT EXISTS ptag BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS ptag BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS ph_state TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS ddouq_posts (
  id      BIGSERIAL PRIMARY KEY,
  day     TEXT NOT NULL,
  slot    TEXT NOT NULL,
  post_id BIGINT,
  created BIGINT NOT NULL,
  UNIQUE (day, slot)
);

ALTER TABLE ddouq_chat ADD COLUMN IF NOT EXISTS reply_to BIGINT;
ALTER TABLE users ALTER COLUMN verified SET DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS ddouq_media (ref TEXT PRIMARY KEY, descr TEXT NOT NULL, created BIGINT NOT NULL);

-- Voting, masa aktif post, pin admin
ALTER TABLE audios ADD COLUMN IF NOT EXISTS expires_at BIGINT;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS exp_warned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS pin_until BIGINT NOT NULL DEFAULT 0;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS pin_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS sched_at BIGINT;
CREATE INDEX IF NOT EXISTS audios_sched ON audios(sched_at) WHERE sched_at IS NOT NULL AND pending;
CREATE INDEX IF NOT EXISTS audios_exp ON audios(expires_at) WHERE expires_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS polls (
  post_id    BIGINT PRIMARY KEY REFERENCES audios(id) ON DELETE CASCADE,
  title      TEXT NOT NULL DEFAULT '',
  max_pick   INT NOT NULL DEFAULT 1,
  show_first BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS poll_opts (
  id      BIGSERIAL PRIMARY KEY,
  post_id BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE,
  pos     INT NOT NULL,
  label   TEXT NOT NULL,
  votes   INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS poll_opts_post ON poll_opts(post_id, pos);
CREATE TABLE IF NOT EXISTS poll_votes (
  post_id BIGINT NOT NULL REFERENCES audios(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opt_id  BIGINT NOT NULL REFERENCES poll_opts(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, opt_id)
);
CREATE INDEX IF NOT EXISTS poll_votes_post ON poll_votes(post_id);

ALTER TABLE polls ADD COLUMN IF NOT EXISTS ends_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE polls ADD COLUMN IF NOT EXISTS allow_change BOOLEAN NOT NULL DEFAULT TRUE;

-- ddouq: memori per post (post_id=0: catatan umum dari seluruh post publik)
CREATE TABLE IF NOT EXISTS ddouq_pmem (
  post_id BIGINT PRIMARY KEY,
  notes   TEXT NOT NULL DEFAULT '',
  buf     TEXT NOT NULL DEFAULT '',
  turns   INT NOT NULL DEFAULT 0,
  updated BIGINT NOT NULL DEFAULT 0
);


-- Gembok waktu: post tampil langsung, bagian terpilih disembunyikan sampai unlock_at
ALTER TABLE audios ADD COLUMN IF NOT EXISTS unlock_at BIGINT;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS lock_parts TEXT;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS unlock_done BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX IF NOT EXISTS audios_unlock ON audios(unlock_at) WHERE NOT unlock_done;

CREATE TABLE IF NOT EXISTS google_accounts (
  sub      TEXT PRIMARY KEY,
  user_id  BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  email    TEXT NOT NULL,
  signup   BOOLEAN NOT NULL DEFAULT FALSE,
  created  BIGINT NOT NULL
);

-- ---------- paket (gratis / plus / pro), kuota foto-video, token ddouq ----------
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS catalog (
  key        TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('plan','quota','token')),
  label      TEXT NOT NULL,
  quota      INT NOT NULL DEFAULT 0,
  tokens     INT NOT NULL DEFAULT 0,
  amount     INT NOT NULL DEFAULT 0,
  price      BIGINT NOT NULL DEFAULT 0,
  discount   BIGINT NOT NULL DEFAULT 0,
  next_price BIGINT,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  pos        INT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS subs (
  user_id      BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan         TEXT NOT NULL,
  start_at     BIGINT NOT NULL,
  end_at       BIGINT NOT NULL,
  carry        INT NOT NULL DEFAULT 0,
  extra_quota  INT NOT NULL DEFAULT 0,
  extra_tokens INT NOT NULL DEFAULT 0,
  warned       BOOLEAN NOT NULL DEFAULT FALSE,
  badge_given  BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS quota_use (
  post_id  BIGINT PRIMARY KEY,
  user_id  BIGINT NOT NULL,
  cost     INT NOT NULL,
  secs_max INT NOT NULL DEFAULT 0,
  used_at  BIGINT NOT NULL,
  refunded BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS quota_use_user ON quota_use(user_id, used_at);
CREATE TABLE IF NOT EXISTS sub_requests (
  id       BIGSERIAL PRIMARY KEY,
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  item     TEXT NOT NULL,
  status   TEXT NOT NULL DEFAULT 'pending',
  created  BIGINT NOT NULL,
  decided  BIGINT,
  price    BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sub_requests_st ON sub_requests(status, created);
ALTER TABLE ddouq_access ADD COLUMN IF NOT EXISTS win_ms BIGINT;
INSERT INTO catalog(key, kind, label, quota, tokens, amount, price, pos) VALUES
  ('plus', 'plan', 'Plus', 25, 10, 0, 15000, 1),
  ('pro', 'plan', 'Pro', 50, 20, 0, 30000, 2),
  ('quota_10', 'quota', 'Tambah 10 kuota', 0, 0, 10, 5000, 3),
  ('token_5', 'token', 'Tambah 5 token ddouq', 0, 0, 5, 3000, 4)
ON CONFLICT DO NOTHING;

-- Kode OTP lupa kata sandi (dikirim lewat email, 15 menit, maks 5 percobaan)
CREATE TABLE IF NOT EXISTS pw_reset (user_id BIGINT PRIMARY KEY, code_hash TEXT NOT NULL, expires BIGINT NOT NULL, tries INT NOT NULL DEFAULT 0);
ALTER TABLE audios ADD COLUMN IF NOT EXISTS edited_at BIGINT;

-- kuota foto 3 per minggu (dihitung dari unggahan, menghapus post tidak mengembalikan jatah)
CREATE TABLE IF NOT EXISTS photo_log (id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL, post_id BIGINT, at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS photo_log_user ON photo_log(user_id, at);

-- video terlama dihapus otomatis bila lebih dari 60; post tetap ada dengan keterangan
ALTER TABLE audios ADD COLUMN IF NOT EXISTS file_gone BOOLEAN NOT NULL DEFAULT FALSE;

-- kode verifikasi email saat daftar (10 menit, maks 5 salah)
CREATE TABLE IF NOT EXISTS email_codes (email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires BIGINT NOT NULL, tries INT NOT NULL DEFAULT 0);

ALTER TABLE audios ADD COLUMN IF NOT EXISTS in_jeyp BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS jeyp_at BIGINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS audios_jeyp ON audios (jeyp_at DESC) WHERE in_jeyp;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS topic VARCHAR(200) NOT NULL DEFAULT '';
ALTER TABLE audios ADD COLUMN IF NOT EXISTS bgm_src BIGINT;
ALTER TABLE audios ADD COLUMN IF NOT EXISTS jeyp_title VARCHAR(50) NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS jeyp (
  id        BIGSERIAL PRIMARY KEY,
  owner     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title     VARCHAR(50) NOT NULL,
  store     TEXT NOT NULL,
  blob_key  TEXT NOT NULL,
  mime      TEXT NOT NULL,
  secs      INT NOT NULL,
  created   BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS jeyp_created ON jeyp (created DESC);
ALTER TABLE audios ADD COLUMN IF NOT EXISTS blur TEXT NOT NULL DEFAULT '';
ALTER TABLE jeyp ADD COLUMN IF NOT EXISTS album BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE jeyp ADD COLUMN IF NOT EXISTS cover BYTEA;
ALTER TABLE jeyp ADD COLUMN IF NOT EXISTS cover_mime TEXT;
CREATE TABLE IF NOT EXISTS jeyp_saves (
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jeyp_id  BIGINT NOT NULL REFERENCES jeyp(id) ON DELETE CASCADE,
  created  BIGINT NOT NULL,
  PRIMARY KEY (user_id, jeyp_id)
);
ALTER TABLE audios ADD COLUMN IF NOT EXISTS bgm_gone BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE jeyp ADD COLUMN IF NOT EXISTS plays BIGINT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS jeyp_likes (
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jeyp_id  BIGINT NOT NULL REFERENCES jeyp(id) ON DELETE CASCADE,
  created  BIGINT NOT NULL,
  PRIMARY KEY (user_id, jeyp_id)
);
CREATE TABLE IF NOT EXISTS jeyp_comments (
  id       BIGSERIAL PRIMARY KEY,
  jeyp_id  BIGINT NOT NULL REFERENCES jeyp(id) ON DELETE CASCADE,
  owner    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body     TEXT NOT NULL,
  created  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS jeyp_comments_j ON jeyp_comments(jeyp_id, id);

-- Post campuran: jenis tiap berkas ('bgm' paling depan, 'audio', 'image'), dipisah koma. Kosong = post lama (semua berkas sejenis).
ALTER TABLE audios ADD COLUMN IF NOT EXISTS plan TEXT;
ALTER TABLE jeyp_comments ADD COLUMN IF NOT EXISTS ph_state TEXT NOT NULL DEFAULT '';
ALTER TABLE jeyp_comments ADD COLUMN IF NOT EXISTS parent BIGINT REFERENCES jeyp_comments(id) ON DELETE CASCADE;
ALTER TABLE jeyp_comments ADD COLUMN IF NOT EXISTS likes INT NOT NULL DEFAULT 0;
ALTER TABLE jeyp_comments ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS jeyp_comment_likes (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id BIGINT NOT NULL REFERENCES jeyp_comments(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, comment_id)
);

-- Pesan (chat) E2EE: server hanya menyimpan ciphertext; salinan tiap sisi dihapus nyata saat dihapus. Lihat docs/chat-e2e.md
ALTER TABLE users ADD COLUMN IF NOT EXISTS seen_at BIGINT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS blocks (
  blocker BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created BIGINT NOT NULL,
  PRIMARY KEY (blocker, blocked)
);
CREATE INDEX IF NOT EXISTS blocks_blocked ON blocks(blocked);
CREATE TABLE IF NOT EXISTS chat_keys (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pub     TEXT NOT NULL,
  wrapped TEXT NOT NULL,
  ver     INT NOT NULL DEFAULT 1,
  created BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS dm_threads (
  id      BIGSERIAL PRIMARY KEY,
  a       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_at BIGINT NOT NULL DEFAULT 0,
  read_a  BIGINT NOT NULL DEFAULT 0,
  read_b  BIGINT NOT NULL DEFAULT 0,
  deliv_a BIGINT NOT NULL DEFAULT 0,
  deliv_b BIGINT NOT NULL DEFAULT 0,
  ttl     BIGINT NOT NULL DEFAULT 0,
  rcpt_a  BOOLEAN NOT NULL DEFAULT TRUE,
  rcpt_b  BOOLEAN NOT NULL DEFAULT TRUE,
  hid_a   BOOLEAN NOT NULL DEFAULT FALSE,
  hid_b   BOOLEAN NOT NULL DEFAULT FALSE,
  CHECK (a < b),
  UNIQUE (a, b)
);
CREATE INDEX IF NOT EXISTS dm_threads_b ON dm_threads(b, last_at DESC);
CREATE INDEX IF NOT EXISTS dm_threads_a ON dm_threads(a, last_at DESC);
CREATE TABLE IF NOT EXISTS dm_msgs (
  id         BIGSERIAL PRIMARY KEY,
  thread     BIGINT NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
  sender     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cid        TEXT NOT NULL,
  kind       TEXT NOT NULL,
  env_s      TEXT,
  env_r      TEXT,
  vis_s      BOOLEAN NOT NULL DEFAULT TRUE,
  vis_r      BOOLEAN NOT NULL DEFAULT TRUE,
  gone       BOOLEAN NOT NULL DEFAULT FALSE,
  gone_at    BIGINT,
  once       BOOLEAN NOT NULL DEFAULT FALSE,
  opened_at  BIGINT,
  lock_until BIGINT,
  media      TEXT,
  created    BIGINT NOT NULL,
  vis        BIGINT NOT NULL,
  upd        BIGINT NOT NULL,
  expires    BIGINT,
  pushed     BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (sender, cid)
);
CREATE INDEX IF NOT EXISTS dm_msgs_thread ON dm_msgs(thread, vis DESC, id DESC);
CREATE INDEX IF NOT EXISTS dm_msgs_expires ON dm_msgs(expires) WHERE expires IS NOT NULL;
CREATE INDEX IF NOT EXISTS dm_msgs_sched ON dm_msgs(vis) WHERE NOT pushed;
CREATE TABLE IF NOT EXISTS dm_media (
  id      TEXT PRIMARY KEY,
  owner   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  peer    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data    BYTEA NOT NULL,
  created BIGINT NOT NULL,
  exp     BIGINT
);

-- Telepon & VC (docs/calls.md): isi sinyal hanya ciphertext envelope chat.
CREATE TABLE IF NOT EXISTS calls (
  id       TEXT PRIMARY KEY,
  caller   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  callee   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video    BOOLEAN NOT NULL DEFAULT FALSE,
  state    TEXT NOT NULL DEFAULT 'ringing',
  reason   TEXT,
  created  BIGINT NOT NULL,
  answered BIGINT,
  ended    BIGINT
);
ALTER TABLE calls ADD COLUMN IF NOT EXISTS rang BIGINT; -- kapan perangkat penerima mulai berdering
ALTER TABLE calls ADD COLUMN IF NOT EXISTS diag TEXT NOT NULL DEFAULT ''; -- catatan teknis koneksi (jenis kandidat ICE), tanpa alamat IP
ALTER TABLE calls ADD COLUMN IF NOT EXISTS hide_caller BOOLEAN NOT NULL DEFAULT FALSE; -- riwayat dihapus di sisi penelepon
ALTER TABLE calls ADD COLUMN IF NOT EXISTS hide_callee BOOLEAN NOT NULL DEFAULT FALSE; -- riwayat dihapus di sisi penerima
CREATE INDEX IF NOT EXISTS calls_caller ON calls(caller, state);
CREATE INDEX IF NOT EXISTS calls_callee ON calls(callee, state);
CREATE INDEX IF NOT EXISTS calls_created ON calls(created);
CREATE TABLE IF NOT EXISTS call_sig (
  id      BIGSERIAL PRIMARY KEY,
  call    TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  to_user BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL,
  blob    TEXT NOT NULL DEFAULT '',
  created BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS call_sig_to ON call_sig(call, to_user, id);

-- ddouq: susulan catatan mata/telinga untuk post lama (hitungan percobaan)
ALTER TABLE audios ADD COLUMN IF NOT EXISTS ph_tries INT NOT NULL DEFAULT 0;
-- Cadangan chat di server hanya 5 pesan terakhir; lihat dmPrune di lib/app.js
ALTER TABLE dm_msgs ADD COLUMN IF NOT EXISTS saved_s BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE dm_msgs ADD COLUMN IF NOT EXISTS saved_r BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE dm_msgs ADD COLUMN IF NOT EXISTS pruned  BOOLEAN NOT NULL DEFAULT FALSE;

-- Potongan durasi yang diputar (ms); berkas tetap utuh. clips: {"<idx>": [dari, sampai]}
ALTER TABLE audios ADD COLUMN IF NOT EXISTS clips JSONB;
ALTER TABLE jeyp ADD COLUMN IF NOT EXISTS clip_from INT;
ALTER TABLE jeyp ADD COLUMN IF NOT EXISTS clip_to INT;

-- Takedown + banding + akun dibatasi (2026-12-31)
alter table audios add column if not exists takedown_at bigint;
alter table audios add column if not exists takedown_reason text;
alter table comments add column if not exists takedown_at bigint;
alter table comments add column if not exists takedown_reason text;
alter table users add column if not exists ban_reason text;
alter table users add column if not exists banned_at bigint;
create table if not exists appeals (
  id bigserial primary key,
  user_id bigint not null references users(id) on delete cascade,
  kind text not null,
  target bigint not null default 0,
  body text not null,
  status text not null default 'open',
  created bigint not null
);
create unique index if not exists appeals_open on appeals (user_id, kind, target) where status = 'open';

create table if not exists web_push (endpoint text primary key, user_id bigint not null references users(id) on delete cascade, p256dh text not null, auth text not null, lang text default 'id', remind boolean default true, created bigint);
create index if not exists web_push_user on web_push (user_id);
ALTER TABLE ddouq_access ADD COLUMN IF NOT EXISTS persona_custom TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS dvis TEXT NOT NULL DEFAULT 'public';
