// SALINAN filter-rs/src/streak.rs (deploy API hanya mengunggah folder ini, bukan filter-rs). Ubah keduanya bersamaan.
//! Hari beruntun (streak). Tanggal berbentuk "YYYY-MM-DD" (hari menurut pengguna, sudah divalidasi server).

/// Nomor hari sejak 1970-01-01 (algoritma "days from civil").
fn nomor(s: &str) -> Option<i64> {
    let mut p = s.splitn(3, '-').map(|x| x.parse::<i64>().ok());
    let (y, m, d) = (p.next()??, p.next()??, p.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    Some(era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468)
}

fn kemarin(last: &str, today: &str) -> bool {
    matches!((nomor(last), nomor(today)), (Some(a), Some(b)) if b - a == 1)
}

/// Streak yang ditampilkan: putus bila check-in terakhir bukan hari ini atau kemarin.
pub fn tampil(last: &str, today: &str, streak: i64) -> i64 {
    if !last.is_empty() && (last == today || kemarin(last, today)) {
        streak
    } else {
        0
    }
}

/// Hasil check-in: (baru, streak, total hari, hari terlewat).
pub fn checkin(last: &str, today: &str, streak: i64, days: i64) -> (bool, i64, i64, i64) {
    if last == today {
        return (false, streak, days, 0);
    }
    if kemarin(last, today) {
        return (true, streak + 1, days + 1, 0);
    }
    let lewat = match (nomor(last), nomor(today)) {
        (Some(a), Some(b)) => (b - a - 1).max(0),
        _ => 0,
    };
    (true, 1, days + 1, lewat)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn beruntun() {
        assert_eq!(checkin("2028-02-29", "2028-03-01", 4, 9), (true, 5, 10, 0));
        assert_eq!(checkin("2026-12-31", "2027-01-04", 4, 9), (true, 1, 10, 3));
        assert_eq!(checkin("2026-12-09", "2026-12-09", 4, 9), (false, 4, 9, 0));
        assert_eq!(checkin("", "2026-12-09", 0, 0), (true, 1, 1, 0));
        assert_eq!(tampil("2026-12-08", "2026-12-09", 7), 7);
        assert_eq!(tampil("2026-12-07", "2026-12-09", 7), 0);
    }
}
