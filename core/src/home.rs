//! The FRS home folder on this computer (Documents\LLFA FSTD Records System), the storage
//! report for the record folders, and scanning straight from a scanner (Windows WIA).
//!
//! The official records stay in the record folders (Google Drive). The home folder holds the
//! things that belong to this computer: backups, exports, scanner output and drop folders.

use crate::{dates, e, so, App, R};
use chrono::Datelike;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub const HOME_NAME: &str = "LLFA FSTD Records System";
pub const HOME_SUBFOLDERS: &[(&str, &str)] = &[
    ("01_Scans", "Pages scanned from FRS, kept by date until they are filed"),
    ("02_Imports", "Ready folders: arrange forms, library documents or FlightLogger reports here, then import the folder in FRS"),
    ("02_Imports/Forms", ""),
    ("02_Imports/Library", ""),
    ("02_Imports/FlightLogger", ""),
    ("03_Exports", "A place for reports, audit packs and printouts you save from FRS"),
    ("04_Backups", "Backups made on this computer (FRS suggests this folder; a USB drive is safer still)"),
];

impl App {
    /// The home folder: Documents\LLFA FSTD Records System (created with its sub-folders on first use).
    pub fn home_dir(&self) -> R<PathBuf> {
        let docs = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(|h| PathBuf::from(h).join("Documents"))
            .ok_or("Cannot find the Documents folder")?;
        let home = docs.join(HOME_NAME);
        for (sub, _) in HOME_SUBFOLDERS {
            fs::create_dir_all(home.join(sub)).map_err(|x| format!("Cannot create {}: {x}", home.join(sub).display()))?;
        }
        let readme = home.join("READ ME.txt");
        if !readme.exists() {
            let mut t = format!("{HOME_NAME}\r\n\r\nThis folder belongs to FRS on this computer.\r\nThe official records are in the records folders shown in FRS > Settings > Records folders & system (Google Drive).\r\n\r\n");
            for (sub, what) in HOME_SUBFOLDERS.iter().filter(|(_, w)| !w.is_empty()) {
                t.push_str(&format!("{sub}\r\n    {what}\r\n"));
            }
            let _ = fs::write(&readme, t);
        }
        Ok(home)
    }

    pub fn home_info(&self) -> R<Value> {
        let home = self.home_dir()?;
        Ok(json!({"home": home.to_string_lossy(), "folders": HOME_SUBFOLDERS.iter().filter(|(_, w)| !w.is_empty()).map(|(s, w)| json!({"name": s, "path": home.join(s).to_string_lossy(), "what": w})).collect::<Vec<_>>()}))
    }

    /// Space used by the record folders, by folder, with a five-year projection.
    pub fn storage_report(&self) -> R<Value> {
        let lay = self.layout()?;
        let mut roots: Vec<(String, PathBuf)> = vec![];
        let sims: Vec<String> = crate::query(self.db()?, "SELECT id FROM sims WHERE active=1 ORDER BY sort", &[])?.iter().map(|r| crate::ops::vstr(r, "id")).collect();
        for sim in sims {
            roots.push((sim.clone(), lay.sim_dir(&sim)));
        }
        roots.push(("Department".into(), self.dept()?));
        // Rate of recurring filing (checks, monthly reports, QTG runs, AIRAC, safety) over the last
        // 12 months or since the checklist started, whichever is shorter. One-off uploads such as the
        // MQTG, manuals and certificates count in "used now" but not in the rate.
        let t = dates::today();
        let start = dates::parse(&format!("{}-01", self.setting("programme_start"))).unwrap_or(t);
        let from = std::cmp::max(start, t - chrono::Duration::days(365));
        let months = ((((t.year() - from.year()) * 12) as i64 + t.month0() as i64 - from.month0() as i64) + 1).max(1);
        const RECURRING: &str = "('F01','F02','F03','F04','F06','SUBJ','F07','F08','F08A','F09','FLOG','QTG','AIRAC','SAFETY','CCS')";
        let mut out = vec![];
        for (name, root) in roots {
            let mut by: std::collections::BTreeMap<String, (u64, u64)> = Default::default();
            if root.is_dir() {
                for ent in walkdir::WalkDir::new(&root).into_iter().filter_map(|x| x.ok()).filter(|x| x.file_type().is_file()) {
                    let top = ent.path().strip_prefix(&root).ok().and_then(|p| p.components().next()).map(|c| c.as_os_str().to_string_lossy().to_string()).unwrap_or_default();
                    let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
                    let v = by.entry(top).or_default();
                    v.0 += size;
                    v.1 += 1;
                }
            }
            let total: u64 = by.values().map(|v| v.0).sum();
            let sim_filter = if name == "Department" { "sim_id IS NULL".to_string() } else { format!("sim_id='{}'", name.replace('\'', "")) };
            let recurring: f64 = self
                .db()?
                .query_row(&format!("SELECT COALESCE(SUM(size),0) FROM records WHERE {sim_filter} AND status<>'void' AND rtype IN {RECURRING} AND activity_date>=?1"), [dates::ymd(from)], |r| r.get::<_, i64>(0))
                .unwrap_or(0) as f64;
            let rate = recurring / months as f64;
            out.push(json!({"name": name, "path": root.to_string_lossy(), "bytes": total, "files": by.values().map(|v| v.1).sum::<u64>(),
                "per_month": rate, "five_years": total as f64 + rate * 60.0,
                "folders": by.iter().map(|(k, v)| json!({"name": k, "bytes": v.0, "files": v.1})).collect::<Vec<_>>()}));
        }
        Ok(json!({"months": months, "roots": out}))
    }

    /// Scans one page with the scanner's own dialog (Windows Image Acquisition) into the home
    /// folder's 01_Scans\<date> folder and returns the image path.
    pub fn scan_acquire(&self, a: &Value) -> R<Value> {
        let dir = self.home_dir()?.join("01_Scans").join(dates::ymd(dates::today()));
        fs::create_dir_all(&dir).map_err(e)?;
        let stem = format!("scan_{}", dates::now_ts().replace([':', '-', ' ', 'T', '+', '.'], "").chars().take(14).collect::<String>());
        let mut n = 1;
        let mut out = dir.join(format!("{stem}_{n:02}.jpg"));
        while out.exists() {
            n += 1;
            out = dir.join(format!("{stem}_{n:02}.jpg"));
        }
        let colour = so(a, "colour").map(|c| c == "1" || c == "true").unwrap_or(false);
        acquire(&out, colour)?;
        if !out.is_file() {
            return Ok(json!({"cancelled": true}));
        }
        Ok(json!({"path": out.to_string_lossy(), "bytes": fs::metadata(&out).map(|m| m.len()).unwrap_or(0)}))
    }
}

#[cfg(windows)]
fn acquire(out: &Path, colour: bool) -> R<()> {
    use std::os::windows::process::CommandExt;
    // WIA: scanner device, grey or colour, smallest file, JPEG; the scanner's own dialog lets you pick
    // flatbed or feeder and the resolution. Cancelling leaves no file.
    let script = format!(
        "$ErrorActionPreference='Stop'; try {{ $d = New-Object -ComObject WIA.CommonDialog; \
         $i = $d.ShowAcquireImage(1, {intent}, 65536, '{{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}}', $false, $true, $false); \
         if ($i -ne $null) {{ $i.SaveFile('{path}') }} }} catch {{ Write-Output ('ERR ' + $_.Exception.Message); exit 2 }}",
        intent = if colour { 1 } else { 2 },
        path = out.to_string_lossy().replace('\'', "''")
    );
    let o = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .creation_flags(0x0800_0000) // no console window
        .output()
        .map_err(|x| format!("Cannot start Windows scanning: {x}"))?;
    if !o.status.success() {
        let msg = String::from_utf8_lossy(&o.stdout).trim().trim_start_matches("ERR ").to_string();
        return Err(if msg.contains("0x80210015") || msg.to_lowercase().contains("no wia device") {
            "No scanner found. Check the scanner is switched on and connected, then try again.".into()
        } else if msg.is_empty() {
            "Scanning did not finish. Check the scanner and try again.".into()
        } else {
            format!("Scanner: {msg}")
        });
    }
    Ok(())
}

#[cfg(not(windows))]
fn acquire(_out: &Path, _colour: bool) -> R<()> {
    Err("Scanning from FRS works on Windows with a scanner connected.".into())
}
