//! Acak sungguhan: CSPRNG sistem (OsRng) + kocok Fisher-Yates tanpa bias.
use rand_core::{OsRng, RngCore};

/// Angka seragam 0..n (n > 0). Nilai di ekor yang tidak habis dibagi dibuang, jadi tidak ada bias modulo.
fn below(rng: &mut impl RngCore, n: u64) -> u64 {
    let zone = u64::MAX - u64::MAX % n;
    loop {
        let x = rng.next_u64();
        if x < zone { return x % n; }
    }
}

pub fn kocok<T>(v: &mut [T]) {
    for i in (1..v.len()).rev() {
        let j = below(&mut OsRng, i as u64 + 1) as usize;
        v.swap(i, j);
    }
}

// Di WebAssembly, OsRng mengambil byte dari CSPRNG sistem operasi lewat Node.
#[cfg(target_arch = "wasm32")]
mod host {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn osrandom(ptr: *mut u8, len: usize);
    }
    fn fill(buf: &mut [u8]) -> Result<(), getrandom::Error> {
        unsafe { osrandom(buf.as_mut_ptr(), buf.len()) };
        Ok(())
    }
    getrandom::register_custom_getrandom!(fill);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isi_tetap_dan_peluang_rata() {
        let mut hit = [0u32; 5];
        for _ in 0..50_000 {
            let mut v = [0, 1, 2, 3, 4];
            kocok(&mut v);
            hit[v[0]] += 1;
            v.sort();
            assert_eq!(v, [0, 1, 2, 3, 4]);
        }
        assert!(hit.iter().all(|&h| (9_300..10_700).contains(&h)), "{hit:?}");
    }
}
