//! Dates, months, ISO weeks, AIRAC cycles and qualification-year quarters.

use chrono::{Datelike, Duration, Local, NaiveDate, Weekday};

pub fn today() -> NaiveDate {
    Local::now().date_naive()
}

pub fn now_ts() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S%:z").to_string()
}

pub fn parse(s: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(s.trim().get(0..10).unwrap_or(""), "%Y-%m-%d")
        .map_err(|_| format!("'{s}' is not a valid date (use YYYY-MM-DD)"))
}

pub fn ymd(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

pub fn month_key(d: NaiveDate) -> String {
    d.format("%Y-%m").to_string()
}

pub fn parse_month(m: &str) -> Result<(i32, u32), String> {
    let bad = || format!("'{m}' is not a valid month (use YYYY-MM)");
    let (y, mo) = m.split_once('-').ok_or_else(bad)?;
    let y: i32 = y.parse().map_err(|_| bad())?;
    let mo: u32 = mo.parse().map_err(|_| bad())?;
    if !(1..=12).contains(&mo) {
        return Err(bad());
    }
    Ok((y, mo))
}

pub fn first_of(y: i32, m: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, 1).unwrap()
}

pub fn last_of(y: i32, m: u32) -> NaiveDate {
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    first_of(ny, nm) - Duration::days(1)
}

pub fn add_months(y: i32, m: u32, k: i32) -> (i32, u32) {
    let idx = y * 12 + (m as i32 - 1) + k;
    (idx.div_euclid(12), (idx.rem_euclid(12) + 1) as u32)
}

pub fn month_name(m: &str) -> String {
    match parse_month(m) {
        Ok((y, mo)) => format!("{} {}", first_of(y, mo).format("%B"), y),
        Err(_) => m.to_string(),
    }
}

/// Folder name for a month, e.g. "2026-11_November".
pub fn month_folder(m: &str) -> String {
    match parse_month(m) {
        Ok((y, mo)) => format!("{}_{}", m, first_of(y, mo).format("%B")),
        Err(_) => m.to_string(),
    }
}

pub fn iso_week_key(d: NaiveDate) -> String {
    let w = d.iso_week();
    format!("{}-W{:02}", w.year(), w.week())
}

/// Mondays that fall inside the month (a week belongs to the month of its Monday).
pub fn mondays_in(y: i32, m: u32) -> Vec<NaiveDate> {
    let mut d = first_of(y, m);
    while d.weekday() != Weekday::Mon {
        d += Duration::days(1);
    }
    let mut out = vec![];
    while d.month() == m {
        out.push(d);
        d += Duration::days(7);
    }
    out
}

// ---------- AIRAC ----------
// Reference: cycle 2601 effective 22 Jan 2026. Cycles are every 28 days.
fn airac_ref() -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 1, 22).unwrap()
}

/// Effective date of the cycle in force on date d.
pub fn airac_effective_on(d: NaiveDate) -> NaiveDate {
    let diff = (d - airac_ref()).num_days();
    airac_ref() + Duration::days(diff.div_euclid(28) * 28)
}

/// Cycle number (e.g. "2612") for a cycle effective date.
pub fn airac_id(eff: NaiveDate) -> String {
    let mut k = 0;
    let mut c = eff;
    while (c - Duration::days(28)).year() == eff.year() {
        c -= Duration::days(28);
        k += 1;
    }
    format!("{:02}{:02}", eff.year() % 100, k + 1)
}

pub fn airac_cycles_between(from: NaiveDate, to: NaiveDate) -> Vec<(String, NaiveDate)> {
    let mut c = airac_effective_on(from);
    if c < from {
        c += Duration::days(28);
    }
    let mut out = vec![];
    while c <= to {
        out.push((airac_id(c), c));
        c += Duration::days(28);
    }
    out
}

pub fn airac_by_id(id: &str) -> Option<NaiveDate> {
    let yy: i32 = id.get(0..2)?.parse().ok()?;
    let n: i64 = id.get(2..4)?.parse().ok()?;
    let y = 2000 + yy;
    let first = airac_cycles_between(first_of(y, 1), first_of(y, 2)).into_iter().next()?.1;
    let d = first + Duration::days((n - 1) * 28);
    if d.year() == y { Some(d) } else { None }
}

// ---------- Qualification-year quarters ----------
/// Quarter label (Q1..Q4) of the qualification year that starts on `start_mmdd` (e.g. "06-01").
pub fn qyear_quarter(d: NaiveDate, start_mmdd: &str) -> (String, String) {
    let sm: u32 = start_mmdd.get(0..2).and_then(|s| s.parse().ok()).filter(|m| (1..=12).contains(m)).unwrap_or(1);
    let months_since = ((d.month() as i32 - sm as i32).rem_euclid(12)) as u32;
    let q = months_since / 3 + 1;
    let start_year = if d.month() >= sm { d.year() } else { d.year() - 1 };
    let qyear = if sm == 1 { format!("{start_year}") } else { format!("{}/{:02}", start_year, (start_year + 1) % 100) };
    (format!("Q{q}"), qyear)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn airac_known_cycles() {
        let d = |s: &str| parse(s).unwrap();
        assert_eq!(airac_id(d("2026-01-22")), "2601");
        assert_eq!(airac_id(d("2026-10-01")), "2610");
        assert_eq!(airac_id(d("2026-10-29")), "2611");
        assert_eq!(airac_id(d("2026-11-26")), "2612");
        assert_eq!(airac_id(d("2026-12-24")), "2613");
        assert_eq!(airac_id(d("2027-01-21")), "2701");
        assert_eq!(airac_effective_on(d("2026-12-01")), d("2026-11-26"));
        assert_eq!(airac_by_id("2612"), Some(d("2026-11-26")));
        assert_eq!(airac_by_id("2701"), Some(d("2027-01-21")));
        let c = airac_cycles_between(d("2026-11-01"), d("2026-11-30"));
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].0, "2612");
    }
    #[test]
    fn quarters() {
        let d = |s: &str| parse(s).unwrap();
        assert_eq!(qyear_quarter(d("2026-11-19"), "06-01").0, "Q2");
        assert_eq!(qyear_quarter(d("2026-07-01"), "06-01").0, "Q1");
        assert_eq!(qyear_quarter(d("2027-01-10"), "06-01"), ("Q3".into(), "2026/27".into()));
        assert_eq!(qyear_quarter(d("2027-05-31"), "06-01").0, "Q4");
    }
    #[test]
    fn weeks() {
        let m = mondays_in(2026, 11);
        assert_eq!(m.len(), 5);
        assert_eq!(ymd(m[0]), "2026-11-02");
        assert_eq!(ymd(m[4]), "2026-11-30");
        assert_eq!(last_of(2026, 2), parse("2026-02-28").unwrap());
        assert_eq!(add_months(2026, 11, 2), (2027, 1));
        assert_eq!(add_months(2026, 1, -1), (2025, 12));
    }
}
