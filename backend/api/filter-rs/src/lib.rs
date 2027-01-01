//! Filter audiens Hulhup: publik, pengikut, mengikuti, hubungan, nama hubungan custom, dan pilih akun.
//! Dikompilasi ke WebAssembly dan dipanggil API Node (lib/filter.js). Query database tetap di Node.

pub mod acak;
pub mod kunci;
pub mod streak;

/// Filter yang dikenal, urutannya dipakai API.
pub const FILTERS: [&str; 10] = ["public", "followers", "following", "both", "friend", "best", "partner", "family", "relations", "me"];

/// "L<angka>" = nama hubungan custom. Mengembalikan bagian angkanya.
fn label(s: &str) -> Option<&str> {
    s.strip_prefix('L').filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()))
}

/// Sama dengan `trim()` milik JavaScript.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// Daftar audiens dari klien. Tidak ada yang valid -> None. "public" mengalahkan yang lain; "me" berdiri sendiri.
pub fn parse_aud<'a>(raw: impl Iterator<Item = &'a str>, allow_me: bool, allow_accounts: bool, collapse: bool) -> Option<String> {
    let mut out: Vec<&str> = Vec::new();
    for e in raw.map(js_trim) {
        let known = (FILTERS.contains(&e) && (allow_me || e != "me")) || (allow_accounts && e == "accounts") || label(e).is_some();
        if known && !out.contains(&e) {
            out.push(e);
            if out.len() == 40 { break; }
        }
    }
    if out.is_empty() { return None; }
    if collapse {
        if out.contains(&"public") { return Some("public".into()); }
        if allow_me && out.contains(&"me") { return Some("me".into()); }
    }
    Some(out.join(","))
}

fn aud_list(s: &str) -> impl Iterator<Item = &str> {
    (if s.is_empty() { "public" } else { s }).split(',').filter(|e| !e.is_empty())
}

fn follow(a: &str, b: &str) -> String {
    format!("exists(select 1 from follows x where x.src={a} and x.dst={b})")
}

fn rel(kind: Option<&str>) -> String {
    let t = kind.map(|k| format!("and r.type='{k}'")).unwrap_or_default();
    format!("exists(select 1 from rels r where r.status='active' {t} and ((r.a=$1 and r.b=a.owner) or (r.a=a.owner and r.b=$1)))")
}

fn has(k: &str) -> String {
    format!("'{k}'=any(string_to_array(a.rand,','))")
}

/// Syarat SQL satu filter. Alias post = a, pemirsa = $1. Hanya teks tetap dan angka yang masuk ke SQL.
fn cond1(f: &str) -> String {
    match f {
        "public" => has("public"),
        "followers" => format!("{} and {}", has(f), follow("$1", "a.owner")),
        "following" => format!("{} and {}", has(f), follow("a.owner", "$1")),
        // "Pengikut dan mengikuti" juga menampilkan post khusus pengikut atau khusus mengikuti; syarat tiap jenis tetap berlaku.
        "both" => format!(
            "(({} and ({} or {})) or ({}) or ({}))",
            has(f), follow("$1", "a.owner"), follow("a.owner", "$1"), cond1("followers"), cond1("following")
        ),
        "friend" | "best" | "partner" | "family" => format!("{} and {}", has(f), rel(Some(f))),
        "relations" => format!("{} and {}", has(f), rel(None)),
        // "me": post "pilih akun" yang memasukkan pemirsa.
        "me" => format!("{} and exists(select 1 from audio_to t where t.audio_id=a.id and t.user_id=$1)", has("accounts")),
        // "lbl": pemirsa masuk audiens hubungan custom milik pemilik post.
        "lbl" => "exists(select 1 from rels r where r.status='active' and ((r.a=$1 and r.b=a.owner) or (r.b=$1 and r.a=a.owner)) and ('L'||(case when r.a=a.owner then r.la else r.lb end))=any(string_to_array(a.rand,',')))".into(),
        // L<id>: nama hubungan milik pemirsa sendiri.
        _ => match label(f) {
            Some(n) => format!("exists(select 1 from rels r where r.status='active' and ((r.a=$1 and r.b=a.owner and r.la={n}) or (r.b=$1 and r.a=a.owner and r.lb={n})) and ('relations'=any(string_to_array(a.rand,',')) or r.type=any(string_to_array(a.rand,',')) or ('L'||(case when r.a=a.owner then r.la else r.lb end))=any(string_to_array(a.rand,','))))"),
            None => "false".into(),
        },
    }
}

/// Beberapa filter dipisah koma = salah satu cocok.
pub fn aud_cond(f: &str) -> String {
    format!("({})", aud_list(f).map(cond1).collect::<Vec<_>>().join(" or "))
}

const REL_MODES: [&str; 6] = ["friend", "best", "partner", "family", "custom", "relations"];
pub const PUBLIC: u32 = 1;
pub const NEEDS_REL: u32 = 2;
pub const NEEDS_FOLLOW: u32 = 4;

/// Data apa yang perlu diambil dari database untuk memutuskan boleh/tidaknya.
pub fn plan(mode: &str) -> u32 {
    let mut p = 0;
    for e in aud_list(mode) {
        if e == "public" { p |= PUBLIC; }
        if REL_MODES.contains(&e) || label(e).is_some() { p |= NEEDS_REL; }
        if matches!(e, "followers" | "following" | "both") { p |= NEEDS_FOLLOW; }
    }
    p
}

/// Ada hubungan aktif bertipe `kind`; `owner_label` = id nama hubungan dari pemilik ("" bila tidak ada).
pub fn rel_allows(mode: &str, kind: &str, owner_label: &str) -> bool {
    aud_list(mode).any(|e| {
        (REL_MODES.contains(&e) && (e == "relations" || e == kind))
            || (!owner_label.is_empty() && label(e) == Some(owner_label))
    })
}

/// `fol` = pemirsa mengikuti pemilik, `ing` = pemilik mengikuti pemirsa.
pub fn follow_allows(mode: &str, fol: bool, ing: bool) -> bool {
    aud_list(mode).any(|e| match e {
        "followers" => fol,
        "following" => ing,
        "both" => fol || ing,
        _ => false,
    })
}

// ---------- filter tempat tampil: Acak, Hups, profil, cari, sematan, daftar, ddouq ----------

fn shown(a: &str) -> String {
    format!("not {a}.hidden and not {a}.pending")
}

fn listed() -> String {
    format!("{} and u.status='active'", shown("a"))
}

/// Acak dan Hups: filter pilihan pemirsa, plus post publik milik sendiri saat filternya "public".
fn feed(f: &str) -> String {
    format!("({} or (a.owner=$1 and {} and '{}'='public'))", aud_cond(f), has("public"), f.replace('\'', "''"))
}

const AI_TIME: &str = "coalesce(a.unlock_at,0) <= (extract(epoch from now())*1000)::bigint";
const PUB_RE: &str = "a.rand ~ '(^|,)public(,|$)'";

/// Syarat WHERE untuk satu tempat. `arg` = filter (Acak/Hups) atau waktu sekarang dalam ms (cari/sematan).
/// Nama tak dikenal -> "false" (tidak ada yang tampil).
pub fn place(name: &str, arg: &str) -> String {
    let now: u64 = arg.parse().unwrap_or(0);
    match name {
        "acak" => format!("not a.hidden and not a.pending and a.in_rand and u.status='active' and {}", feed(arg)),
        "hups" => format!(
            "a.in_hups and {} and a.id in (select a2.id from audios a2 where a2.in_hups and {} order by a2.created desc limit 1500) and {}",
            listed(), shown("a2"), feed(arg)
        ),
        "sematan" => format!("a.pin_until > {now} and {} and {}", listed(), has("public")),
        "sematan_admin" => format!("a.pin_until > {now} and not a.hidden"),
        // Profil orang lain: semua post yang audiensnya mencakup pemirsa.
        "profil" => format!("not a.pending and not a.hidden and {}", aud_cond(&format!("{},lbl", FILTERS.join(",")))),
        "profil_sendiri" => "not a.pending".into(),
        "cari" => format!("{} and not (coalesce(a.unlock_at,0) > {now} and a.lock_parts like '%text%')", listed()),
        "disorot" => shown("a"),
        "disimpan" => listed(),
        "cari_akun" => search_users(arg.parse().unwrap_or(0).min(8)),
        "cari_post" => search_posts(arg.parse().unwrap_or(0).min(8)),
        // Komentar yang tampil; `arg` = batas waktu balasan AI yang macet.
        "komentar" => format!("not c.pending and u.status='active' and not (c.ph_state<>'' and c.created < {now})"),
        "komentar_ai" => "not c.pending and c.ph_state='' and u.status='active'".into(),
        "akun_aktif" => "u.status='active'".into(),
        "akun_publik" => "status='active' and pvis='public'".into(),
        "akun_publik_u" => "u.status='active' and u.pvis='public'".into(),
        "ai_waktu" => format!("{} and {AI_TIME}", shown("a")),
        "ai_post" => format!("{PUB_RE} and {} and {AI_TIME} and u.status='active' and u.pvis='public'", shown("a")),
        "ai_komentar" => format!("{PUB_RE} and {} and {AI_TIME} and pu.status='active' and pu.pvis='public' and cu.status='active' and cu.pvis='public' and not c.pending and c.ph_state=''", shown("a")),
        _ => "false".into(),
    }
}

pub fn has_token(rand: &str, token: &str) -> bool {
    aud_list(rand).any(|e| e == token)
}

/// Hanya isi tertutup yang dienkripsi: audiens bukan publik (termasuk pilih akun) atau masih digembok.
pub fn perlu_kunci(rand: &str, digembok: bool) -> bool {
    digembok || !has_token(rand, "public")
}

#[derive(Debug, PartialEq)]
pub enum Gate { Deny, Allow, CheckAudience }

/// Gerbang awal membuka satu post, sebelum audiensnya diperiksa.
pub fn gate(expired: bool, owner: bool, hidden: bool, pending: bool, active: bool) -> Gate {
    if expired { Gate::Deny }
    else if owner { Gate::Allow }
    else if hidden || pending || !active { Gate::Deny }
    else { Gate::CheckAudience }
}

/// Boleh dibaca ddouq: post publik dari profil publik yang mengizinkan AI, atau post tempat ia di-tag.
#[allow(clippy::too_many_arguments)]
pub fn ai_can_read(hidden: bool, pending: bool, active: bool, rand: &str, pvis: &str, ai_view: bool, tagged: bool) -> bool {
    !hidden && !pending && active && ((has_token(rand, "public") && pvis == "public" && ai_view) || tagged)
}

// ---------- peringkat Hups ----------
const T1: u64 = 3_600_000;

/// Skor urutan Hups. `now` = ms; `seed` hanya huruf/angka (maks 16) supaya aman masuk SQL.
pub fn hups_score(now: u64, seed: &str) -> String {
    let seed: String = seed.chars().filter(char::is_ascii_alphanumeric).take(16).collect();
    // Variasi kecil yang beda tiap akun ($1) dan tiap muat ulang (seed).
    let jitter = if seed.is_empty() { "1".to_string() } else { format!("(0.85 + 0.3 * (abs(hashtext(a.id::text || '{seed}' || $1::text)) % 1000) / 1000.0)") };
    let since = now.saturating_sub(T1);
    // Umur post dalam jam, dibatasi supaya exp() tidak underflow.
    let age = format!("least(greatest(({now} - a.created) / {T1}.0, 0), 2000)");
    // Minat akun ini: ikuti penulis, pernah sorot/komentari/simpan post penulis atau topik yang sama, kata yang sering disukai, pencarian.
    let minat = r#"(case when exists(select 1 from follows fw where fw.src=$1 and fw.dst=a.owner) then 2.0 else 0 end)
    + (case when a.owner <> $1 then least(4, ln(1 + (select count(*) from likes l join audios z on z.id=l.audio_id where l.user_id=$1 and z.owner=a.owner)
        + 2 * (select count(*) from comments cm join audios z on z.id=cm.post_id where cm.owner=$1 and z.owner=a.owner)
        + 2 * (select count(*) from saves s2 join audios z on z.id=s2.post_id where s2.user_id=$1 and z.owner=a.owner))) else 0 end)
    + (case when coalesce(a.topic, '') <> '' and exists(select 1 from likes l join audios z on z.id=l.audio_id where l.user_id=$1 and lower(z.topic)=lower(a.topic)) then 2.0 else 0 end)
    + 0.9 * least(4, (select count(*) from unnest($2::text[]) k where position(k in lower(coalesce(a.descr,'') || ' ' || coalesce(a.body,''))) > 0))
    + (case when exists(select 1 from (select sq from search_log where user_id=$1 order by id desc limit 20) z where position(z.sq in lower(coalesce(a.descr,'') || ' ' || coalesce(a.body,'') || ' ' || u.username || ' ' || coalesce(u.name,''))) > 0) then 1.2 else 0 end)"#;
    // Ramai tidaknya: bobot kecil, supaya tidak mengalahkan waktu dan minat.
    let ramai = format!(r#"ln(1 + 3 * (select count(*) from comments c where c.post_id=a.id and c.created - a.created < {T1}) + (select count(*) from saves sv where sv.post_id=a.id and sv.created - a.created < {T1}))
    + 0.5 * ln(1 + 2 * (select count(*) from comments c where c.post_id=a.id and exists(select 1 from comments d where d.parent=c.id)))
    + 0.5 * least(a.plays::float / greatest(a.views, 1), 1)
    + 0.3 * ln(1 + a.likes)"#);
    // Utama: waktu (paruh waktu kira-kira sehari) dikali minat. Suku kecil di belakang mengurutkan post yang sudah sangat lama.
    format!(r#"((exp(-{age} / 36.0) * (1 + {minat} + 0.4 * ({ramai})) + 0.001 * ({minat} + 0.4 * ({ramai})))
    * (case when jsonb_array_length(coalesce(a.media, '[]'::jsonb)) > 0 then 0.85 else 1 end)
    * (case when a.owner <> $1 and exists(select 1 from post_views pv where pv.post_id=a.id and pv.user_id=$1) then 0.3 else 1 end)
    * {jitter}
    * (case when (select count(*) from audios z where z.owner=a.owner and z.created > {since}) > 2 then 0.6 else 1 end)
    * power(0.8, row_number() over (partition by a.owner order by a.created desc) - 1))"#)
}

// ---------- pencarian ----------
fn all_terms(n: usize, one: impl Fn(usize) -> String) -> String {
    if n == 0 { return "false".into(); }
    (0..n).map(one).collect::<Vec<_>>().join(" and ")
}

/// Cari akun: setiap kata cocok di nama pengguna, nama, atau bio. Parameter mulai $1.
pub fn search_users(n: usize) -> String {
    let w = all_terms(n, |i| { let p = i + 1; format!("(lower(username) like ${p} or lower(name) like ${p} or lower(bio) like ${p})") });
    format!("status='active' and {w}")
}

/// Cari post: setiap kata cocok di isi, penulis, tag, atau komentar. Parameter mulai $2.
pub fn search_posts(n: usize) -> String {
    all_terms(n, |i| { let p = i + 2; format!("(lower(a.descr) like ${p} or lower(coalesce(a.body,'')) like ${p} or lower(u.username) like ${p} or lower(u.name) like ${p} or lower(a.mentions) like ${p} or exists(select 1 from comments cm where cm.post_id=a.id and not cm.pending and lower(cm.body) like ${p}))") })
}

/// Profil boleh dibahas ddouq hanya bila publik.
pub fn ai_profile_open(pvis: &str) -> bool {
    pvis == "public"
}

// ---------- jembatan WebAssembly: teks UTF-8 masuk, teks UTF-8 keluar ----------
const SEP: char = '\u{1}';

fn dispatch(op: u32, input: &str) -> String {
    let mut p = input.split(SEP);
    let mut next = || p.next().unwrap_or("");
    match op {
        0 => FILTERS.join(","),
        1 => {
            let flags = next();
            let on = |i: usize| flags.as_bytes().get(i) == Some(&b'1');
            parse_aud(input.split(SEP).skip(1), on(0), on(1), on(2)).unwrap_or_default()
        }
        2 => aud_cond(input),
        3 => plan(next()).to_string(),
        4 => { let (m, k, l) = (next(), next(), next()); u8::from(rel_allows(m, k, l)).to_string() }
        5 => { let (m, a, b) = (next(), next(), next()); u8::from(follow_allows(m, a == "1", b == "1")).to_string() }
        6 => { let (n, a) = (next(), next()); place(n, a) }
        7 => { let (r, t) = (next(), next()); u8::from(has_token(r, t)).to_string() }
        8 => {
            let b: Vec<bool> = next().bytes().map(|c| c == b'1').collect();
            let on = |i: usize| b.get(i).copied().unwrap_or(false);
            match gate(on(0), on(1), on(2), on(3), on(4)) { Gate::Deny => "0", Gate::Allow => "1", Gate::CheckAudience => "2" }.into()
        }
        9 => {
            let (flags, rand, pvis) = (next(), next(), next());
            let on = |i: usize| flags.as_bytes().get(i) == Some(&b'1');
            u8::from(ai_can_read(on(0), on(1), on(2), rand, pvis, on(3), on(4))).to_string()
        }
        10 => { let (n, s) = (next(), next()); hups_score(n.parse().unwrap_or(0), s) }
        11 => u8::from(ai_profile_open(next())).to_string(),
        12 => {
            let mut ids: Vec<&str> = input.split(',').filter(|s| !s.is_empty()).collect();
            acak::kocok(&mut ids);
            ids.join(",")
        }
        13 => { let (r, g) = (next(), next()); u8::from(perlu_kunci(r, g == "1")).to_string() }
        _ => String::new(),
    }
}

/// Tempat menulis input sepanjang `len` byte.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

static mut OUT: Vec<u8> = Vec::new();

/// Menjalankan operasi, membebaskan input, mengembalikan (alamat << 32 | panjang) hasil.
///
/// # Safety
/// `ptr` dan `len` harus berasal dari `alloc(len)`. Wasm berjalan satu utas.
#[no_mangle]
pub unsafe extern "C" fn call(op: u32, ptr: *mut u8, len: usize) -> u64 {
    let input = Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len));
    let out = &mut *core::ptr::addr_of_mut!(OUT);
    let teks = String::from_utf8_lossy(&input);
    // op 14 = tampilan streak, 15 = check-in. Input: last, today, streak, days dipisah \u{1}.
    *out = if op == 14 || op == 15 {
        let v: Vec<&str> = teks.split('\u{1}').collect();
        let t = |i: usize| v.get(i).copied().unwrap_or("");
        let n = |i: usize| t(i).parse::<i64>().unwrap_or(0);
        if op == 14 {
            streak::tampil(t(0), t(1), n(2)).to_string()
        } else {
            let (baru, s, d, lewat) = streak::checkin(t(0), t(1), n(2), n(3));
            format!("{},{s},{d},{lewat}", u8::from(baru))
        }
        .into_bytes()
    } else {
        dispatch(op, &teks).into_bytes()
    };
    ((out.as_ptr() as u64) << 32) | out.len() as u64
}

/// Enkripsi biner. Input: [panjang konteks: u16 LE][seed 96][acak 88 (hanya saat mengunci)][konteks][isi].
/// Hasil: byte pertama 1 = berhasil, 0 = gagal.
///
/// # Safety
/// Sama dengan `call`.
#[no_mangle]
pub unsafe extern "C" fn sandi(buka: u32, ptr: *mut u8, len: usize) -> u64 {
    let input = Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len));
    let run = || -> Option<Vec<u8>> {
        let n = u16::from_le_bytes([*input.get(0)?, *input.get(1)?]) as usize;
        let seed = input.get(2..2 + kunci::SEED)?;
        let mut at = 2 + kunci::SEED;
        let acak: &[u8] = if buka == 0 { let a = input.get(at..at + kunci::ACAK)?; at += kunci::ACAK; a } else { &[] };
        let konteks = input.get(at..at + n)?;
        let isi = input.get(at + n..)?;
        if buka == 0 { kunci::kunci(seed, acak, konteks, isi) } else { kunci::buka(seed, konteks, isi) }
    };
    let out = &mut *core::ptr::addr_of_mut!(OUT);
    *out = match run() {
        Some(v) => [&[1u8][..], &v].concat(),
        None => vec![0],
    };
    ((out.as_ptr() as u64) << 32) | out.len() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(s: &str, me: bool) -> Option<String> {
        parse_aud(s.split(','), me, false, true)
    }

    #[test]
    fn publik_mengalahkan_yang_lain() {
        assert_eq!(parse("followers, public", false).as_deref(), Some("public"));
        assert_eq!(parse("me,followers", true).as_deref(), Some("me"));
        assert_eq!(parse("me", false), None);
        assert_eq!(parse("L12,L,x';--", false).as_deref(), Some("L12"));
    }

    #[test]
    fn filter_asing_tidak_masuk_sql() {
        assert_eq!(aud_cond("x') or true--"), "(false)");
    }

    #[test]
    fn tempat_tampil() {
        assert!(place("acak", "followers").contains("a.in_rand"));
        assert!(place("hups", "public").starts_with("a.in_hups"));
        assert_eq!(place("salah", ""), "false");
        assert!(place("sematan", "1; drop").starts_with("a.pin_until > 0 "));
    }

    #[test]
    fn membuka_post_dan_ddouq() {
        assert_eq!(gate(true, true, false, false, true), Gate::Deny);
        assert_eq!(gate(false, true, true, false, false), Gate::Allow);
        assert_eq!(gate(false, false, true, false, true), Gate::Deny);
        assert!(!ai_can_read(false, false, true, "followers", "public", true, false));
        assert!(ai_can_read(false, false, true, "followers", "public", true, true));
    }

    #[test]
    fn peringkat_dan_pencarian() {
        assert!(!hups_score(10_000_000, "a');--").contains("');--"));
        assert!(search_posts(2).contains("$3"));
        assert_eq!(search_users(0), "status='active' and false");
    }

    #[test]
    fn hanya_yang_tertutup_dikunci() {
        assert!(!perlu_kunci("public", false));
        assert!(!perlu_kunci("", false));
        assert!(perlu_kunci("followers", false));
        assert!(perlu_kunci("accounts", false));
        assert!(perlu_kunci("public", true));
    }

    #[test]
    fn pengikut_dan_mengikuti() {
        assert!(follow_allows("followers", true, false));
        assert!(!follow_allows("followers", false, true));
        assert!(follow_allows("both", false, true));
        assert!(rel_allows("L7", "custom", "7"));
        assert!(!rel_allows("friend", "family", ""));
    }
}
