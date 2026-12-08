//! Enkripsi isi tertutup Hulhup, gaya HPKE hibrida: X25519 + ML-KEM-768 -> HKDF-SHA256 -> XChaCha20-Poly1305.
//! Bukan suite resmi RFC 9180 (di sana tidak ada XChaCha20). Primitifnya dari pustaka RustCrypto/dalek.
//! Acak selalu diberikan pemanggil (CSPRNG); jangan pernah memakai ulang `acak`.
//!
//! Format: 0xFF "HH1" (0xFF tidak pernah ada di awal teks UTF-8) | X25519 sementara (32) | cipherteks ML-KEM (1088) | nonce (24) | isi + tag (16)

use chacha20poly1305::{aead::{Aead, KeyInit, Payload}, XChaCha20Poly1305, XNonce};
use hkdf::Hkdf;
use ml_kem::{kem::Decapsulate, Ciphertext, EncapsulateDeterministic, KemCore, MlKem768, B32};
use sha2::Sha256;
use x25519_dalek::{PublicKey, StaticSecret};

/// Kunci rahasia = 96 byte acak: X25519 (32) | ML-KEM d (32) | ML-KEM z (32).
pub const SEED: usize = 96;
/// Acak per pesan: X25519 sementara (32) | ML-KEM m (32) | nonce (24).
pub const ACAK: usize = 88;
const MAGIC: &[u8] = b"\xffHH1";
const KEM_CT: usize = 1088;
const M: usize = 4;
const HEAD: usize = M + 32 + KEM_CT + 24;

type Ek = <MlKem768 as KemCore>::EncapsulationKey;
type Dk = <MlKem768 as KemCore>::DecapsulationKey;

fn arr32(b: &[u8]) -> [u8; 32] {
    let mut a = [0u8; 32];
    a.copy_from_slice(b);
    a
}

fn keys(seed: &[u8]) -> Option<(StaticSecret, Dk, Ek)> {
    if seed.len() != SEED { return None; }
    let d = B32::from(arr32(&seed[32..64]));
    let z = B32::from(arr32(&seed[64..96]));
    let (dk, ek) = <MlKem768 as KemCore>::generate_deterministic(&d, &z);
    Some((StaticSecret::from(arr32(&seed[..32])), dk, ek))
}

/// Kunci simetris mengikat kedua rahasia bersama dan seluruh bahan publik.
fn derive(ss_x: &[u8], ss_kem: &[u8], eph: &[u8], penerima: &[u8], kem_ct: &[u8]) -> [u8; 32] {
    let ikm = [ss_x, ss_kem].concat();
    let info = [b"hulhup-hh1".as_slice(), eph, penerima, kem_ct].concat();
    let mut key = [0u8; 32];
    Hkdf::<Sha256>::new(None, &ikm).expand(&info, &mut key).expect("32 byte selalu valid");
    key
}

/// Mengunci `isi`. `konteks` (mis. "post:12:body") ikut diautentikasi supaya tidak bisa dipindah ke post lain.
pub fn kunci(seed: &[u8], acak: &[u8], konteks: &[u8], isi: &[u8]) -> Option<Vec<u8>> {
    if acak.len() != ACAK { return None; }
    let (sk, _, ek) = keys(seed)?;
    let penerima = PublicKey::from(&sk);
    let eph = StaticSecret::from(arr32(&acak[..32]));
    let eph_pub = PublicKey::from(&eph);
    let ss_x = eph.diffie_hellman(&penerima);
    let (kem_ct, ss_kem) = ek.encapsulate_deterministic(&B32::from(arr32(&acak[32..64]))).ok()?;
    let key = derive(ss_x.as_bytes(), &ss_kem, eph_pub.as_bytes(), penerima.as_bytes(), &kem_ct);
    let nonce = &acak[64..88];
    let body = XChaCha20Poly1305::new(&key.into()).encrypt(XNonce::from_slice(nonce), Payload { msg: isi, aad: konteks }).ok()?;
    Some([MAGIC, eph_pub.as_bytes(), &kem_ct, nonce, &body].concat())
}

/// Membuka. None bila kunci salah, konteks beda, atau data diubah.
pub fn buka(seed: &[u8], konteks: &[u8], data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < HEAD + 16 || &data[..M] != MAGIC { return None; }
    let (sk, dk, _) = keys(seed)?;
    let eph = PublicKey::from(arr32(&data[M..M + 32]));
    let kem_ct = &data[M + 32..M + 32 + KEM_CT];
    let ct = Ciphertext::<MlKem768>::try_from(kem_ct).ok()?;
    let ss_kem = dk.decapsulate(&ct).ok()?;
    let ss_x = sk.diffie_hellman(&eph);
    if !ss_x.was_contributory() { return None; }
    let key = derive(ss_x.as_bytes(), &ss_kem, eph.as_bytes(), PublicKey::from(&sk).as_bytes(), kem_ct);
    XChaCha20Poly1305::new(&key.into()).decrypt(XNonce::from_slice(&data[M + 32 + KEM_CT..HEAD]), Payload { msg: &data[HEAD..], aad: konteks }).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bolak_balik_dan_ditolak_bila_salah() {
        let (seed, acak) = ([7u8; SEED], [9u8; ACAK]);
        let c = kunci(&seed, &acak, b"post:1:body", b"rahasia kucing").unwrap();
        assert_eq!(buka(&seed, b"post:1:body", &c).unwrap(), b"rahasia kucing");
        assert!(!c.windows(6).any(|w| w == b"kucing"));
        assert!(buka(&[8u8; SEED], b"post:1:body", &c).is_none(), "kunci lain");
        assert!(buka(&seed, b"post:2:body", &c).is_none(), "dipindah ke post lain");
        for i in [M, 40, 1130, c.len() - 1] {
            let mut x = c.clone();
            x[i] ^= 1;
            assert!(buka(&seed, b"post:1:body", &x).is_none(), "byte {i} diubah");
        }
        assert!(buka(&seed, b"post:1:body", &c[..100]).is_none());
        assert!(kunci(&seed[..10], &acak, b"", b"").is_none());
    }
}
