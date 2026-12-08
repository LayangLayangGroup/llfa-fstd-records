//! LLFA FSTD Records System (FRS) - records core.
//!
//! The desktop shell (Tauri) and the development server both call
//! `App::call(command, args)`; every command returns JSON.

pub mod audit;
pub mod catalog;
pub mod dates;
pub mod db;
pub mod layout;
pub mod ops;
pub mod ops2;
pub mod tasks;
pub mod vault;

use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;
use layout::Layout;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const APP_NAME: &str = "LLFA FSTD Records System";

pub type R<T> = Result<T, String>;

#[derive(Clone, Debug)]
pub struct User {
    pub id: i64,
    pub username: String,
    pub full_name: String,
    pub short_name: String,
    pub staff_id: String,
    pub position: String,
    pub role: String,
}

impl User {
    pub fn is_admin(&self) -> bool {
        self.role == "manager"
    }
    pub fn json(&self) -> Value {
        json!({"id": self.id, "username": self.username, "full_name": self.full_name, "short_name": self.short_name,
               "staff_id": self.staff_id, "position": self.position, "role": self.role})
    }
}

pub struct App {
    pub config_dir: PathBuf,
    pub root: Option<PathBuf>,
    pub lay: Option<Layout>,
    /// Audit-trail position of the last database snapshot written to the record folders.
    pub snap_seq: std::cell::Cell<i64>,
    pub snap_at: std::cell::Cell<Option<Instant>>,
    pub snap_error: std::cell::RefCell<Option<String>>,
    pub db: Option<Connection>,
    pub user: Option<User>,
    pub last_call: Instant,
    /// Files written during the current transaction; removed again if it fails.
    pub pending: std::cell::RefCell<Vec<PathBuf>>,
}

// ---------- argument helpers ----------
pub fn s(a: &Value, k: &str) -> R<String> {
    match a.get(k) {
        Some(Value::String(v)) if !v.trim().is_empty() => Ok(v.trim().to_string()),
        Some(Value::Number(n)) => Ok(n.to_string()),
        _ => Err(format!("Missing value: {k}")),
    }
}
pub fn so(a: &Value, k: &str) -> Option<String> {
    match a.get(k) {
        Some(Value::String(v)) if !v.trim().is_empty() => Some(v.trim().to_string()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}
pub fn i(a: &Value, k: &str) -> R<i64> {
    match a.get(k) {
        Some(Value::Number(n)) => n.as_i64().ok_or_else(|| format!("{k} must be a whole number")),
        Some(Value::String(v)) => v.trim().parse().map_err(|_| format!("{k} must be a whole number")),
        _ => Err(format!("Missing value: {k}")),
    }
}
pub fn io(a: &Value, k: &str) -> Option<i64> {
    i(a, k).ok()
}
pub fn fo(a: &Value, k: &str) -> Option<f64> {
    match a.get(k) {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(v)) => v.trim().parse().ok(),
        _ => None,
    }
}
pub fn bo(a: &Value, k: &str) -> bool {
    matches!(a.get(k), Some(Value::Bool(true))) || matches!(a.get(k), Some(Value::Number(n)) if n.as_i64() == Some(1))
}
pub fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}

/// Converts the current row to a JSON object using column names.
pub fn row_json(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let mut m = Map::new();
    let st = r.as_ref();
    for idx in 0..st.column_count() {
        let name = st.column_name(idx)?.to_string();
        let v: rusqlite::types::Value = r.get(idx)?;
        let j = match v {
            rusqlite::types::Value::Null => Value::Null,
            rusqlite::types::Value::Integer(n) => json!(n),
            rusqlite::types::Value::Real(f) => json!(f),
            rusqlite::types::Value::Text(t) => json!(t),
            rusqlite::types::Value::Blob(_) => Value::Null,
        };
        m.insert(name, j);
    }
    Ok(Value::Object(m))
}

pub fn query(db: &Connection, sql: &str, p: &[&dyn rusqlite::ToSql]) -> R<Vec<Value>> {
    let mut st = db.prepare(sql).map_err(e)?;
    let rows = st.query_map(p, row_json).map_err(e)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(e)
}

pub fn query_one(db: &Connection, sql: &str, p: &[&dyn rusqlite::ToSql]) -> R<Option<Value>> {
    Ok(query(db, sql, p)?.into_iter().next())
}

pub fn hash_password(pw: &str) -> R<String> {
    if pw.chars().count() < 8 {
        return Err("Password must be at least 8 characters".into());
    }
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default().hash_password(pw.as_bytes(), &salt).map(|h| h.to_string()).map_err(e)
}

pub fn check_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash).map(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok()).unwrap_or(false)
}

const OPEN_CMDS: &[&str] = &["app_state", "setup_root", "open_root", "setup_split", "connect_split", "inspect_folder", "setup_hints", "create_first_admin", "login", "logout", "suggest_roots", "flush"];
const ADMIN_CMDS: &[&str] = &[
    "user_create", "user_update", "user_reset_password", "handover", "records_close", "sim_update", "sim_add", "records_reorganise", "doc_group_rename", "settings_set", "programme_update", "programme_add",
];

impl App {
    pub fn new(config_dir: PathBuf) -> App {
        let mut app = App {
            config_dir, root: None, lay: None, db: None, user: None, last_call: Instant::now(), pending: Default::default(),
            snap_seq: std::cell::Cell::new(0), snap_at: std::cell::Cell::new(None), snap_error: Default::default(),
        };
        if let Ok(txt) = fs::read_to_string(app.config_file()) {
            if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                if let Some(list) = v.pointer("/layout/sims").and_then(|x| x.as_array()) {
                    let sims: Vec<(String, PathBuf)> = list
                        .iter()
                        .filter_map(|x| Some((x.get(0)?.as_str()?.to_string(), PathBuf::from(x.get(1)?.as_str()?))))
                        .collect();
                    let db = app.config_dir.join("frs.db");
                    if !sims.is_empty() && db.is_file() {
                        let _ = app.open_layout(Layout::split(sims, db));
                    }
                } else if let Some(r) = v.get("root").and_then(|x| x.as_str()) {
                    let p = PathBuf::from(r);
                    if p.join("00_System").join("frs.db").is_file() {
                        let _ = app.open_db(&p);
                    }
                }
            }
        }
        app
    }

    fn config_file(&self) -> PathBuf {
        self.config_dir.join("frs_config.json")
    }

    pub fn db(&self) -> R<&Connection> {
        self.db.as_ref().ok_or_else(|| "The records folder is not open".to_string())
    }
    pub fn root(&self) -> R<&Path> {
        self.root.as_deref().ok_or_else(|| "The records folder is not open".to_string())
    }
    pub fn layout(&self) -> R<&Layout> {
        self.lay.as_ref().ok_or_else(|| "The records folder is not open".to_string())
    }
    /// Absolute path of a record path stored in the database.
    pub fn abs(&self, rel: &str) -> R<PathBuf> {
        Ok(self.layout()?.abs(rel))
    }
    /// Record path (as stored in the database) of a file inside the records folders.
    pub fn rel(&self, p: &Path) -> R<String> {
        self.layout()?.rel(p)
    }
    pub fn sim_dir(&self, sim: &str) -> R<PathBuf> {
        Ok(self.layout()?.sim_dir(sim))
    }
    /// The department folder (library, reports, audit packs).
    pub fn dept(&self) -> R<PathBuf> {
        Ok(self.layout()?.dept.clone())
    }
    pub fn me(&self) -> R<&User> {
        self.user.as_ref().ok_or_else(|| "Please sign in".to_string())
    }
    pub fn uname(&self) -> String {
        self.user.as_ref().map(|u| u.username.clone()).unwrap_or_else(|| "system".into())
    }

    pub fn setting(&self, k: &str) -> String {
        self.db
            .as_ref()
            .and_then(|db| db.query_row("SELECT v FROM settings WHERE k=?1", [k], |r| r.get::<_, String>(0)).optional().ok().flatten())
            .unwrap_or_default()
    }

    /// Writes an audit-trail event. Every state change goes through here.
    pub fn log(&self, action: &str, entity: &str, id: &str, detail: Value) -> R<(i64, String)> {
        audit::append(self.db()?, &dates::now_ts(), &self.uname(), action, entity, id, &detail)
    }

    /// Runs `f` inside one database transaction.
    pub fn track(&self, p: &Path) {
        self.pending.borrow_mut().push(p.to_path_buf());
    }

    pub fn tx<T>(&self, f: impl FnOnce(&App) -> R<T>) -> R<T> {
        let db = self.db()?;
        db.execute_batch("BEGIN IMMEDIATE").map_err(e)?;
        self.pending.borrow_mut().clear();
        let res = f(self).and_then(|v| db.execute_batch("COMMIT").map(|_| v).map_err(e));
        let written: Vec<PathBuf> = self.pending.borrow_mut().drain(..).collect();
        if res.is_ok() {
            self.mirror_paths(&written);
        }
        if res.is_err() {
            let _ = db.execute_batch("ROLLBACK");
            // Nothing half-filed is left behind: remove files written by the failed step.
            for p in written.iter().rev() {
                if p.is_dir() {
                    for en in walkdir::WalkDir::new(p).into_iter().flatten() {
                        if en.file_type().is_file() {
                            vault::discard(en.path());
                        }
                    }
                    let _ = fs::remove_dir_all(p);
                } else {
                    vault::discard(p);
                }
            }
        }
        res
    }

    pub fn call(&mut self, cmd: &str, a: &Value) -> R<Value> {
        // Idle sign-out (enforced here as well as in the window).
        let idle_min: u64 = self.setting("idle_lock_minutes").parse().unwrap_or(15).max(1);
        if self.user.is_some() && self.uses_password() && self.last_call.elapsed().as_secs() > idle_min * 60 && cmd != "logout" {
            let name = self.uname();
            let _ = self.log("session_timeout", "user", &name, json!({}));
            self.user = None;
        }
        self.last_call = Instant::now();
        if self.user.is_none() && self.db.is_some() && !self.uses_password() {
            let _ = self.auto_user();
        }
        let res = self.call_inner(cmd, a);
        if res.is_ok() && self.db.is_some() {
            let _ = self.snapshot(cmd == "flush");
        }
        res
    }

    fn call_inner(&mut self, cmd: &str, a: &Value) -> R<Value> {
        if !OPEN_CMDS.contains(&cmd) {
            let u = self.me()?;
            if ADMIN_CMDS.contains(&cmd) && !u.is_admin() {
                return Err("Only the Simulator Manager can do this".into());
            }
        }
        match cmd {
            "app_state" => self.app_state(),
            "home_info" => self.home_info(),
            "scan_acquire" => self.scan_acquire(a),
            "storage_report" => self.storage_report(),
            "suggest_roots" => self.suggest_roots(),
            "setup_root" => self.setup_root(a),
            "setup_split" => self.setup_split(a),
            "connect_split" => self.connect_split(a),
            "inspect_folder" => self.inspect_folder(a),
            "setup_hints" => self.setup_hints(),
            "flush" => Ok(json!({"ok": true, "snapshot_error": *self.snap_error.borrow()})),
            "handover" => self.handover(a),
            "records_close" => self.records_close(),
            "mirror_sync" => {
                let r = self.mirror_sync()?;
                self.snapshot(true)?;
                Ok(r)
            }
            "open_root" => self.open_root(a),
            "create_first_admin" => self.create_first_admin(a),
            "login" => self.login(a),
            "logout" => self.logout(),
            "change_password" => self.change_password(a),
            "esign_verify" => self.esign_verify(a),
            "users_list" => self.users_list(),
            "user_create" => self.user_create(a),
            "user_update" => self.user_update(a),
            "user_reset_password" => self.user_reset_password(a),
            "user_set_signature" => self.user_set_signature(a),
            "user_signature_b64" => self.user_signature_b64(a),
            "settings_get" => self.settings_get(),
            "settings_set" => self.settings_set(a),
            "sim_update" => self.sim_update(a),
            "sim_add" => self.sim_add(a),
            "programme_update" => self.programme_update(a),
            _ => self.call_ops(cmd, a),
        }
    }

    // ---------- setup ----------
    fn app_state(&self) -> R<Value> {
        let has_users = match &self.db {
            Some(db) => db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get::<_, i64>(0)).map_err(e)? > 0,
            None => false,
        };
        let sims = match &self.db {
            Some(db) => query(db, "SELECT * FROM sims WHERE active=1 ORDER BY sort", &[])?,
            None => vec![],
        };
        Ok(json!({
            "app": APP_NAME, "version": VERSION,
            "root": self.root.as_ref().map(|p| p.to_string_lossy().to_string()),
            "layout": self.lay.as_ref().map(|l| l.to_json()),
            "uses_password": self.db.is_some() && self.uses_password(),
            "snapshot_error": *self.snap_error.borrow(),
            "has_users": has_users,
            "user": self.user.as_ref().map(|u| u.json()),
            "must_change": self.user.as_ref().and_then(|u| self.db.as_ref().and_then(|db| db.query_row("SELECT must_change FROM users WHERE id=?1", [u.id], |r| r.get::<_, i64>(0)).ok())).unwrap_or(0) == 1,
            "sims": sims,
            "today": dates::ymd(dates::today()),
            "now": dates::now_ts(),
            "org": if self.db.is_some() { self.setting("org_name") } else { String::new() },
            "idle_lock_minutes": self.setting("idle_lock_minutes").parse::<i64>().unwrap_or(15),
        }))
    }

    /// Google Drive folders on this computer and the LLFA document list, for the set-up screens.
    fn setup_hints(&self) -> R<Value> {
        let mut drives = vec![];
        #[cfg(windows)]
        for l in b'D'..=b'Z' {
            let p = PathBuf::from(format!("{}:\\My Drive", l as char));
            if p.is_dir() {
                drives.push(p.to_string_lossy().to_string());
            }
        }
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
        let mut library = None;
        if let Some(h) = &home {
            if let Ok(rd) = fs::read_dir(h) {
                for en in rd.flatten() {
                    let n = en.file_name().to_string_lossy().to_string();
                    if n.starts_with("My Drive") || n.starts_with("Google Drive") {
                        drives.push(en.path().to_string_lossy().to_string());
                    }
                }
            }
            for c in [h.join("Desktop").join("LLFA works").join("FRS_Document_Library_Import.csv"), h.join("OneDrive").join("Desktop").join("LLFA works").join("FRS_Document_Library_Import.csv")] {
                if c.is_file() {
                    library = Some(c.to_string_lossy().to_string());
                    break;
                }
            }
        }
        Ok(json!({"drives": drives, "library_list": library}))
    }

    fn suggest_roots(&self) -> R<Value> {
        let mut out = vec![];
        #[cfg(windows)]
        for d in ["D:\\", "E:\\"] {
            if Path::new(d).is_dir() {
                out.push(format!("{d}LLFA FSTD Records"));
            }
        }
        if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
            out.push(PathBuf::from(home).join("Documents").join("LLFA FSTD Records").to_string_lossy().to_string());
        }
        Ok(json!(out))
    }

    fn open_db(&mut self, root: &Path) -> R<()> {
        self.open_layout(Layout::single(root))
    }

    fn open_layout(&mut self, lay: Layout) -> R<()> {
        if let Some(d) = lay.db.parent() {
            fs::create_dir_all(d).map_err(e)?;
        }
        let db = Connection::open(&lay.db).map_err(|x| format!("Cannot open the records database: {x}"))?;
        db.busy_timeout(std::time::Duration::from_secs(5)).map_err(e)?;
        db::migrate(&db)?;
        // Simulators added later keep their records inside another simulator's Google Drive folder
        let mut lay = lay;
        if lay.is_split() {
            let mut st = db.prepare("SELECT k, v FROM settings WHERE k LIKE 'sim_host:%'").map_err(e)?;
            let hosted: Vec<(String, String)> = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?.filter_map(|x| x.ok()).collect();
            drop(st);
            for (k, host) in hosted {
                let id = k.trim_start_matches("sim_host:").to_string();
                if lay.sims.iter().any(|(s, _)| *s == id) {
                    continue;
                }
                if let Some(base) = lay.sims.iter().find(|(s, _)| *s == host).map(|(_, p)| p.clone()) {
                    lay.sims.push((id, base));
                }
            }
        }
        self.db = Some(db);
        self.root = Some(lay.dept.clone());
        self.lay = Some(lay);
        self.user = None;
        self.snap_seq.set(-1);
        self.snap_at.set(None);
        if !self.uses_password() {
            let _ = self.auto_user();
        }
        self.upgrade_f08a_yearly()?;
        if self.setting("upgrade_defect_ids") != "1" {
            let res = self.defects_renumber_legacy()?;
            self.tx(|app| {
                app.db()?.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('upgrade_defect_ids','1')", []).map_err(e)?;
                let probs = res["problems"].as_array().map(|p| p.len()).unwrap_or(0);
                if probs > 0 {
                    app.log("defect_renumber_problems", "defect", "", res.clone())?;
                }
                Ok(())
            })?;
        }
        Ok(())
    }

    /// FRS 2.4: the F08A Master Defect Register is one living register per simulator per
    /// qualification year, no longer a monthly form. The monthly checklist item is retired once:
    /// open monthly F08A items are marked not applicable (with the reason), done ones stay as history.
    fn upgrade_f08a_yearly(&self) -> R<()> {
        if self.setting("upgrade_f08a_yearly") == "1" {
            return Ok(());
        }
        const REASON: &str = "Replaced by the yearly Master Defect Register (one per simulator per qualification year, FRS 2.4)";
        self.tx(|app| {
            let db = app.db()?;
            let rules = db.execute("UPDATE programme SET active=0 WHERE code='F08A' AND active=1", []).map_err(e)?;
            let open = db
                .execute(
                    "UPDATE tasks SET status='na', na_reason=?1, done_by='FRS', done_on=?2, updated_at=?3 WHERE code='F08A' AND status='open'",
                    params![REASON, dates::ymd(dates::today()), dates::now_ts()],
                )
                .map_err(e)?;
            db.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('upgrade_f08a_yearly','1')", []).map_err(e)?;
            if rules > 0 || open > 0 {
                app.log("programme_changed", "programme", "F08A", json!({"change": "F08A monthly item retired; yearly register per simulator", "rules_off": rules, "open_items_na": open, "reason": REASON}))?;
            }
            Ok(())
        })
    }

    fn save_config(&self) -> R<()> {
        fs::create_dir_all(&self.config_dir).map_err(e)?;
        let v = self.lay.as_ref().map(|l| l.config_json()).unwrap_or(json!({}));
        fs::write(self.config_file(), serde_json::to_string_pretty(&v).unwrap()).map_err(e)
    }

    /// True when the department chose to sign in with passwords (FRS 1.x records with passwords set).
    pub fn uses_password(&self) -> bool {
        self.setting("require_password") == "1"
    }

    /// Opens FRS as the department's current person (no sign-in screen).
    fn auto_user(&mut self) -> R<()> {
        let want: i64 = self.setting("current_user_id").parse().unwrap_or(0);
        let id: Option<i64> = self
            .db()?
            .query_row(
                "SELECT id FROM users WHERE active=1 ORDER BY (id=?1) DESC, (role='manager') DESC, id LIMIT 1",
                [want],
                |r| r.get(0),
            )
            .optional()
            .map_err(e)?;
        if let Some(id) = id {
            self.load_user(id)?;
        }
        Ok(())
    }

    /// Hands the department over to a new person. The previous person's entries keep their name.
    fn handover(&mut self, a: &Value) -> R<Value> {
        let old = self.me()?.clone();
        let full = s(a, "full_name")?;
        let short = so(a, "short_name").unwrap_or_else(|| full.split_whitespace().next().unwrap_or(&full).to_string());
        let mut base: String = short.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        if base.is_empty() {
            base = "user".into();
        }
        let mut username = base.clone();
        let mut n = 2;
        while self.db()?.query_row("SELECT COUNT(*) FROM users WHERE username=?1", [&username], |r| r.get::<_, i64>(0)).map_err(e)? > 0 {
            username = format!("{base}{n}");
            n += 1;
        }
        let id = self.tx(|app| {
            app.db()?
                .execute(
                    "INSERT INTO users(username,full_name,short_name,staff_id,position,role,pw_hash,must_change,created_at) VALUES(?1,?2,?3,?4,?5,'manager','',0,?6)",
                    params![username, full, short, so(a, "staff_id"), so(a, "position").unwrap_or_else(|| "Simulator Manager".into()), dates::now_ts()],
                )
                .map_err(e)?;
            let id = app.db()?.last_insert_rowid();
            if !bo(a, "keep_previous") {
                app.db()?.execute("UPDATE users SET active=0 WHERE id=?1", [old.id]).map_err(e)?;
            }
            app.db()?.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('current_user_id', ?1)", [id.to_string()]).map_err(e)?;
            app.log("handover", "user", &username, json!({"from": old.full_name, "from_user": old.username, "to": full, "staff_id": so(a, "staff_id"), "position": so(a, "position"), "previous_kept_active": bo(a, "keep_previous")}))?;
            Ok(id)
        })?;
        self.load_user(id)?;
        self.app_state()
    }

    /// Leaves the open records (nothing is changed or deleted) and returns to the set-up screen,
    /// to start new records or connect other ones.
    fn records_close(&mut self) -> R<Value> {
        let lay = self.layout()?.to_json();
        self.log("records_closed", "system", "", json!({"layout": lay, "reason": "Switched to other records on this computer"}))?;
        let _ = self.snapshot(true);
        self.db = None;
        self.lay = None;
        self.root = None;
        self.user = None;
        fs::create_dir_all(&self.config_dir).map_err(e)?;
        fs::write(self.config_file(), "{}").map_err(e)?;
        self.app_state()
    }

    /// Writes a copy of the database into the Department folder(s) when something changed.
    pub fn snapshot(&self, force: bool) -> R<()> {
        let Some(lay) = self.lay.as_ref() else { return Ok(()) };
        let targets = lay.snapshot_paths();
        if targets.is_empty() {
            return Ok(());
        }
        let seq: i64 = self.db()?.query_row("SELECT COALESCE(MAX(seq),0) FROM events", [], |r| r.get(0)).map_err(e)?;
        if seq == self.snap_seq.get() && !force {
            return Ok(());
        }
        if !force {
            if let Some(t) = self.snap_at.get() {
                if t.elapsed().as_secs() < 20 {
                    return Ok(());
                }
            }
        }
        let tmp = self.config_dir.join("frs_snapshot.tmp");
        let _ = fs::remove_file(&tmp);
        self.db()?.execute("VACUUM INTO ?1", [tmp.to_string_lossy().to_string()]).map_err(e)?;
        let mut errs = vec![];
        for t in &targets {
            let r = (|| -> R<()> {
                let dir = t.parent().unwrap();
                fs::create_dir_all(dir).map_err(e)?;
                let part = dir.join("frs_snapshot.db.part");
                fs::copy(&tmp, &part).map_err(e)?;
                fs::rename(&part, t).map_err(e)?;
                Ok(())
            })();
            if let Err(x) = r {
                errs.push(format!("{}: {x}", t.display()));
            }
        }
        let _ = fs::remove_file(&tmp);
        self.snap_at.set(Some(Instant::now()));
        if errs.is_empty() {
            self.snap_seq.set(seq);
            *self.snap_error.borrow_mut() = None;
            Ok(())
        } else {
            let m = format!("The database copy could not be written to: {}. Check that Google Drive is running.", errs.join("; "));
            *self.snap_error.borrow_mut() = Some(m.clone());
            Err(m)
        }
    }

    /// Copies newly filed department files to the second Department folder.
    pub fn mirror_paths(&self, written: &[PathBuf]) {
        let Some(lay) = self.lay.as_ref() else { return };
        let Some(m) = lay.mirror.as_ref() else { return };
        for p in written {
            if !p.starts_with(&lay.dept) {
                continue;
            }
            let relp = vault::rel(&lay.dept, p);
            let target = vault::abs(m, &relp);
            if p.is_dir() {
                let _ = vault::seal_copy_dir(p, &target);
            } else if p.is_file() && !target.exists() {
                let _ = vault::seal_copy(p, &target);
            }
        }
    }

    /// Makes the second Department folder complete (after it was offline, or after connecting).
    pub fn mirror_sync(&self) -> R<Value> {
        let lay = self.layout()?;
        let Some(m) = lay.mirror.clone() else { return Ok(json!({"copied": 0, "different": []})) };
        let mut copied = 0;
        let mut different = vec![];
        let mut items: Vec<(String, String)> = vec![];
        for r in query(self.db()?, "SELECT rel_path, sha256, kind FROM records", &[])? {
            let relp = r["rel_path"].as_str().unwrap_or("").to_string();
            if lay.is_dept(&relp) && r["kind"].as_str() != Some("folder") {
                items.push((relp, r["sha256"].as_str().unwrap_or("").to_string()));
            }
        }
        for r in query(self.db()?, "SELECT rel_path, sha256 FROM record_files", &[])? {
            let relp = r["rel_path"].as_str().unwrap_or("").to_string();
            if lay.is_dept(&relp) {
                items.push((relp, r["sha256"].as_str().unwrap_or("").to_string()));
            }
        }
        for (relp, sha) in items {
            let src = lay.abs(&relp);
            let target = vault::abs(&m, &relp);
            if target.is_file() {
                if let Ok((h, _)) = vault::sha256_file(&target) {
                    if h != sha {
                        different.push(relp);
                    }
                }
            } else if src.is_file() {
                vault::seal_copy(&src, &target)?;
                copied += 1;
            }
        }
        let readme = lay.dept.join("README_FOR_AUDITORS.txt");
        if readme.is_file() && !m.join("README_FOR_AUDITORS.txt").is_file() {
            fs::create_dir_all(&m).map_err(e)?;
            fs::copy(&readme, m.join("README_FOR_AUDITORS.txt")).map_err(e)?;
        }
        Ok(json!({"copied": copied, "different": different, "mirror": m.to_string_lossy()}))
    }

    /// Opens an existing records folder (e.g. after moving or restoring it).
    fn open_root(&mut self, a: &Value) -> R<Value> {
        let root = PathBuf::from(s(a, "root")?);
        if !root.join("00_System").join("frs.db").is_file() {
            return Err("That folder is not an FRS records folder (00_System\\frs.db not found)".into());
        }
        self.open_db(&root)?;
        self.save_config()?;
        self.log("records_folder_opened", "system", "", json!({"root": root.to_string_lossy()}))?;
        self.app_state()
    }

    /// Creates the records folder structure and a new database (single-folder layout).
    fn setup_root(&mut self, a: &Value) -> R<Value> {
        let root = PathBuf::from(s(a, "root")?);
        if root.join("00_System").join("frs.db").is_file() {
            return self.open_root(a);
        }
        if root.is_dir() && fs::read_dir(&root).map_err(e)?.next().is_some() {
            return Err("That folder is not empty. Choose a new or empty folder for the records.".into());
        }
        fs::create_dir_all(root.join("00_System")).map_err(|x| format!("Cannot create the records folder: {x}"))?;
        self.open_db(&root)?;
        self.init_records(a)?;
        self.save_config()?;
        self.app_state()
    }

    fn split_args(a: &Value) -> R<Vec<(String, PathBuf)>> {
        let list = a.get("sims").and_then(|v| v.as_array()).ok_or("Choose a folder for each simulator")?;
        let mut out = vec![];
        for x in list {
            let id = s(x, "id")?;
            let folder = PathBuf::from(s(x, "folder").map_err(|_| format!("Choose a folder for {id}"))?);
            out.push((id, folder));
        }
        if out.len() < 2 {
            return Err("Choose a folder for each simulator".into());
        }
        for (k, (ida, pa)) in out.iter().enumerate() {
            for (idb, pb) in out.iter().skip(k + 1) {
                if pa == pb || pa.starts_with(pb) || pb.starts_with(pa) {
                    return Err(format!("{ida} and {idb} need two separate folders (one in each simulator's Google Drive)"));
                }
            }
        }
        Ok(out)
    }

    /// Reports what a chosen folder holds (for the set-up screens).
    fn inspect_folder(&self, a: &Value) -> R<Value> {
        let p = PathBuf::from(s(a, "folder")?);
        let snap = p.join(layout::DEPT_FOLDER).join("00_System").join("frs_snapshot.db");
        let info = if snap.is_file() { snapshot_info(&snap).ok() } else { None };
        let subs: Vec<String> = fs::read_dir(&p).map(|rd| rd.flatten().filter(|d| d.path().is_dir()).map(|d| d.file_name().to_string_lossy().to_string()).collect()).unwrap_or_default();
        Ok(json!({
            "folder": p.to_string_lossy(), "exists": p.is_dir(),
            "empty": p.is_dir() && fs::read_dir(&p).map(|mut r| r.next().is_none()).unwrap_or(true),
            "subfolders": subs, "snapshot": info, "single_db": p.join("00_System").join("frs.db").is_file(),
        }))
    }

    /// New records split by simulator: each simulator's folder in its own place (Google Drive),
    /// department part in the first and copied to the second.
    fn setup_split(&mut self, a: &Value) -> R<Value> {
        let sims = Self::split_args(a)?;
        for (id, p) in &sims {
            if p.join(layout::DEPT_FOLDER).join("00_System").join("frs_snapshot.db").is_file() {
                return Err(format!("{} already holds FRS records. Use \"Connect existing records\" instead.", p.display()));
            }
            if p.join(id).exists() || p.join(layout::DEPT_FOLDER).exists() {
                return Err(format!("{} already has a {id} or {} folder. Choose a new, empty folder.", p.display(), layout::DEPT_FOLDER));
            }
            fs::create_dir_all(p).map_err(|x| format!("Cannot use {}: {x}", p.display()))?;
        }
        let db = self.config_dir.join("frs.db");
        fs::create_dir_all(&self.config_dir).map_err(e)?;
        if db.is_file() {
            let keep = self.config_dir.join(format!("frs.db.previous-{}", chrono::Local::now().format("%Y%m%d_%H%M%S")));
            self.db = None;
            fs::rename(&db, keep).map_err(e)?;
        }
        self.open_layout(Layout::split(sims, db))?;
        self.init_records(a)?;
        self.save_config()?;
        self.snapshot(true)?;
        self.app_state()
    }

    /// Connects records that already exist (new computer, or a new person taking over).
    fn connect_split(&mut self, a: &Value) -> R<Value> {
        let sims = Self::split_args(a)?;
        let mut best: Option<(i64, PathBuf, Value)> = None;
        for (id, p) in &sims {
            if !p.join(id).is_dir() {
                return Err(format!("{} has no {id} folder. Choose the folder that holds the {id} records.", p.display()));
            }
            let snap = p.join(layout::DEPT_FOLDER).join("00_System").join("frs_snapshot.db");
            if snap.is_file() {
                let info = snapshot_info(&snap)?;
                let seq = info["seq"].as_i64().unwrap_or(0);
                if best.as_ref().map(|b| seq > b.0).unwrap_or(true) {
                    best = Some((seq, snap, info));
                }
            }
        }
        let Some((seq, snap, info)) = best else {
            return Err("No FRS database copy was found in the Department folders. Check that Google Drive has finished downloading.".into());
        };
        if info["chain_ok"] != json!(true) {
            return Err("The database copy failed its audit-trail check. Nothing was connected; contact the Simulator Manager.".into());
        }
        let db = self.config_dir.join("frs.db");
        fs::create_dir_all(&self.config_dir).map_err(e)?;
        let local_seq = if db.is_file() { snapshot_info(&db).ok().and_then(|v| v["seq"].as_i64()).unwrap_or(-1) } else { -1 };
        let local_same = db.is_file() && snapshot_info(&db).ok().map(|v| v["records_id"] == info["records_id"]).unwrap_or(false);
        self.db = None;
        if !(local_same && local_seq >= seq) {
            if db.is_file() {
                fs::rename(&db, self.config_dir.join(format!("frs.db.previous-{}", chrono::Local::now().format("%Y%m%d_%H%M%S")))).map_err(e)?;
            }
            fs::copy(&snap, &db).map_err(e)?;
            let mut perm = fs::metadata(&db).map_err(e)?.permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            perm.set_readonly(false);
            let _ = fs::set_permissions(&db, perm);
        }
        self.open_layout(Layout::split(sims.clone(), db))?;
        self.save_config()?;
        let m = self.mirror_sync()?;
        let who = self.user.as_ref().map(|u| u.full_name.clone());
        self.log("records_connected", "system", "", json!({"folders": sims.iter().map(|(i, p)| json!([i, p.to_string_lossy()])).collect::<Vec<_>>(), "from_copy": snap.to_string_lossy(), "events": seq, "mirror_copied": m["copied"], "person": who}))?;
        self.snapshot(true)?;
        self.app_state()
    }

    /// Folders, maintenance programme and default settings of a new records set.
    fn init_records(&mut self, a: &Value) -> R<()> {
        let lay = self.layout()?.clone();
        let dept = lay.dept.clone();
        fs::create_dir_all(dept.join("00_System").join("signatures")).map_err(|x| format!("Cannot create the records folder: {x}"))?;
        for sub in catalog::ORG_SUBFOLDERS {
            fs::create_dir_all(dept.join("01_Organisation").join(sub)).map_err(e)?;
        }
        fs::create_dir_all(dept.join("90_Audit_Packs")).map_err(e)?;
        fs::create_dir_all(dept.join("09_Reports_and_Dossiers")).map_err(e)?;
        let db = self.db()?;
        for sim in catalog::default_sims() {
            let g = |k: &str| sim.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            db.execute(
                "INSERT INTO sims(id,short,label,kind,caam_id,qualification,flight_logger_name,coq_no,coq_issued,uac_no,uac_issued,valid_until,qyear_start,sort) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![g("id"), g("short"), g("label"), g("kind"), g("caam_id"), g("qualification"), g("flight_logger_name"), g("coq_no"), g("coq_issued"), g("uac_no"), g("uac_issued"), g("valid_until"), g("qyear_start"), sim["sort"].as_i64()],
            )
            .map_err(e)?;
            for sub in catalog::SIM_SUBFOLDERS {
                fs::create_dir_all(lay.sim_dir(&g("id")).join(sub)).map_err(e)?;
            }
            for (n, p) in catalog::default_programme().into_iter().enumerate() {
                db.execute(
                    "INSERT INTO programme(sim_id,code,title,form_ref,rtype,freq,due_rule,months,f09_text,allow_na,sort) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                    params![g("id"), p.0, p.1, p.2, p.3, p.4, p.5, p.6, p.7, p.8 as i64, n as i64],
                )
                .map_err(e)?;
            }
        }
        let start_month = so(a, "programme_start").unwrap_or_else(|| dates::month_key(dates::today()));
        let rid = {
            use argon2::password_hash::rand_core::RngCore;
            format!("{:016x}{:016x}", OsRng.next_u64(), OsRng.next_u64())
        };
        for (k, v) in [
            ("org_name", "Layang Layang Flying Academy Sdn. Bhd."),
            ("dept_name", "Simulator Department"),
            ("ack_name", "Capt. Norzi Azman"),
            ("ack_title", "CFSI / CFI / Head of Training"),
            ("checked_title", "I.T. / Simulator Manager"),
            ("idle_lock_minutes", "15"),
            ("backup_reminder_days", "7"),
            ("integrity_check_days", "30"),
            ("programme_start", start_month.as_str()),
            ("default_comment", "Satisfied"),
            ("require_password", "0"),
            ("records_id", rid.as_str()),
        ] {
            db.execute("INSERT OR REPLACE INTO settings(k,v) VALUES(?1,?2)", params![k, v]).map_err(e)?;
        }
        fs::write(dept.join("README_FOR_AUDITORS.txt"), catalog::AUDITOR_README.replace('\n', "\r\n")).map_err(e)?;
        if let Some(m) = &lay.mirror {
            fs::create_dir_all(m.join("00_System")).map_err(e)?;
            fs::write(m.join("README_FOR_AUDITORS.txt"), catalog::AUDITOR_README.replace('\n', "\r\n")).map_err(e)?;
        }
        self.log("records_folder_created", "system", "", json!({"layout": lay.to_json(), "version": VERSION, "programme_start": start_month}))?;
        Ok(())
    }

    fn create_first_admin(&mut self, a: &Value) -> R<Value> {
        let db = self.db()?;
        let n: i64 = db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).map_err(e)?;
        if n > 0 {
            return Err("The first user already exists. Sign in instead.".into());
        }
        let mut args = a.clone();
        args["role"] = json!("manager");
        if so(a, "username").is_none() {
            let full = s(a, "full_name")?;
            let short = so(a, "short_name").unwrap_or_else(|| full.split_whitespace().next().unwrap_or(&full).to_string());
            let u: String = short.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            args["username"] = json!(if u.is_empty() { "manager".to_string() } else { u });
        }
        let id = self.insert_user(&args, false)?;
        let uname = s(&args, "username")?.to_lowercase();
        self.db()?.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('current_user_id', ?1)", [id.to_string()]).map_err(e)?;
        self.log("user_created", "user", &uname, json!({"role": "manager", "first_user": true, "full_name": so(a, "full_name"), "staff_id": so(a, "staff_id")}))?;
        self.load_user(id)?;
        self.app_state()
    }

    fn insert_user(&self, a: &Value, must_change: bool) -> R<i64> {
        let username = s(a, "username")?.to_lowercase();
        if !username.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-') {
            return Err("User name may use letters, digits, dot, dash and underscore only".into());
        }
        let role = so(a, "role").unwrap_or_else(|| "staff".into());
        if role != "manager" && role != "staff" {
            return Err("Role must be manager or staff".into());
        }
        let pw = match so(a, "password") {
            Some(p) => hash_password(&p)?,
            None => String::new(),
        };
        let full = s(a, "full_name")?;
        let short = so(a, "short_name").unwrap_or_else(|| full.split_whitespace().last().unwrap_or(&full).to_string());
        self.db()?
            .execute(
                "INSERT INTO users(username,full_name,short_name,staff_id,position,role,pw_hash,must_change,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![username, full, short, so(a, "staff_id"), so(a, "position"), role, pw, must_change as i64, dates::now_ts()],
            )
            .map_err(|x| if x.to_string().contains("UNIQUE") { "That user name is already taken".to_string() } else { x.to_string() })?;
        Ok(self.db()?.last_insert_rowid())
    }

    fn load_user(&mut self, id: i64) -> R<()> {
        let u = self
            .db()?
            .query_row("SELECT id,username,full_name,COALESCE(short_name,''),COALESCE(staff_id,''),COALESCE(position,''),role FROM users WHERE id=?1", [id], |r| {
                Ok(User { id: r.get(0)?, username: r.get(1)?, full_name: r.get(2)?, short_name: r.get(3)?, staff_id: r.get(4)?, position: r.get(5)?, role: r.get(6)? })
            })
            .map_err(e)?;
        self.user = Some(u);
        Ok(())
    }

    fn login(&mut self, a: &Value) -> R<Value> {
        let username = s(a, "username")?.to_lowercase();
        let pw = s(a, "password")?;
        let row: Option<(i64, String, i64, i64, Option<String>)> = self
            .db()?
            .query_row("SELECT id,pw_hash,active,failed_logins,locked_until FROM users WHERE username=?1", [&username], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .optional()
            .map_err(e)?;
        let Some((id, hash, active, failed, locked_until)) = row else {
            let _ = audit::append(self.db()?, &dates::now_ts(), &username, "login_failed", "user", &username, &json!({"reason": "unknown user"}));
            return Err("User name or password is wrong".into());
        };
        if active == 0 {
            return Err("This account is deactivated. Ask the Simulator Manager.".into());
        }
        if let Some(lu) = locked_until {
            if lu > dates::now_ts() {
                return Err("Too many wrong passwords. Try again in 5 minutes.".into());
            }
        }
        if !check_password(&pw, &hash) {
            let f = failed + 1;
            let lock = if f >= 5 { Some((chrono::Local::now() + chrono::Duration::minutes(5)).format("%Y-%m-%dT%H:%M:%S%:z").to_string()) } else { None };
            self.db()?.execute("UPDATE users SET failed_logins=?1, locked_until=?2 WHERE id=?3", params![if f >= 5 { 0 } else { f }, lock, id]).map_err(e)?;
            let _ = audit::append(self.db()?, &dates::now_ts(), &username, "login_failed", "user", &username, &json!({"reason": "wrong password"}));
            return Err("User name or password is wrong".into());
        }
        self.db()?.execute("UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=?1", [id]).map_err(e)?;
        self.load_user(id)?;
        self.log("login", "user", &username, json!({}))?;
        self.app_state()
    }

    fn logout(&mut self) -> R<Value> {
        if self.user.is_some() {
            let n = self.uname();
            self.log("logout", "user", &n, json!({}))?;
        }
        self.user = None;
        self.app_state()
    }

    fn change_password(&mut self, a: &Value) -> R<Value> {
        let me = self.me()?.clone();
        let hash: String = self.db()?.query_row("SELECT pw_hash FROM users WHERE id=?1", [me.id], |r| r.get(0)).map_err(e)?;
        if !check_password(&s(a, "old")?, &hash) {
            return Err("Current password is wrong".into());
        }
        let new = s(a, "new")?;
        let nh = hash_password(&new)?;
        self.db()?.execute("UPDATE users SET pw_hash=?1, must_change=0 WHERE id=?2", params![nh, me.id]).map_err(e)?;
        self.log("password_changed", "user", &me.username, json!({}))?;
        self.app_state()
    }

    /// Re-checks the password before an electronic signature is applied.
    fn esign_verify(&mut self, a: &Value) -> R<Value> {
        let me = self.me()?.clone();
        let hash: String = self.db()?.query_row("SELECT pw_hash FROM users WHERE id=?1", [me.id], |r| r.get(0)).map_err(e)?;
        if !hash.is_empty() && !check_password(&so(a, "password").unwrap_or_default(), &hash) {
            self.log("esign_failed", "user", &me.username, json!({"purpose": so(a, "purpose")}))?;
            return Err("Password is wrong. Nothing was signed.".into());
        }
        let ts = dates::now_ts();
        let (seq, _) = self.log("esign_authorised", "user", &me.username, json!({"purpose": so(a, "purpose")}))?;
        let sig = self.user_signature_b64(&json!({"id": me.id}))?;
        Ok(json!({"ok": true, "name": me.full_name, "short_name": me.short_name, "staff_id": me.staff_id, "position": me.position, "ts": ts, "event": seq, "signature_b64": sig["b64"]}))
    }

    // ---------- users ----------
    fn users_list(&self) -> R<Value> {
        Ok(json!(query(self.db()?, "SELECT id,username,full_name,short_name,staff_id,position,role,active,must_change,created_at,(signature_rel IS NOT NULL) AS has_signature FROM users ORDER BY active DESC, full_name", &[])?))
    }

    fn user_create(&mut self, a: &Value) -> R<Value> {
        let id = self.insert_user(a, true)?;
        self.log("user_created", "user", &s(a, "username")?.to_lowercase(), json!({"role": so(a, "role"), "full_name": so(a, "full_name"), "staff_id": so(a, "staff_id")}))?;
        Ok(json!({"id": id}))
    }

    fn user_update(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let me = self.me()?.clone();
        let active = if bo(a, "active") { 1 } else { 0 };
        let role = s(a, "role")?;
        if id == me.id && (active == 0 || role != "manager") {
            return Err("You cannot deactivate yourself or remove your own manager role".into());
        }
        self.db()?
            .execute(
                "UPDATE users SET full_name=?1, short_name=?2, staff_id=?3, position=?4, role=?5, active=?6 WHERE id=?7",
                params![s(a, "full_name")?, so(a, "short_name"), so(a, "staff_id"), so(a, "position"), role, active, id],
            )
            .map_err(e)?;
        self.log("user_updated", "user", &id.to_string(), a.clone())?;
        if id == me.id {
            self.load_user(id)?;
        }
        Ok(json!({"ok": true}))
    }

    fn user_reset_password(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let h = hash_password(&s(a, "password")?)?;
        self.db()?.execute("UPDATE users SET pw_hash=?1, must_change=1, failed_logins=0, locked_until=NULL WHERE id=?2", params![h, id]).map_err(e)?;
        self.log("password_reset", "user", &id.to_string(), json!({}))?;
        Ok(json!({"ok": true}))
    }

    fn user_set_signature(&mut self, a: &Value) -> R<Value> {
        let me = self.me()?.clone();
        let root = self.dept()?;
        let b64 = s(a, "png_b64")?;
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64.as_bytes()).map_err(|_| "Signature image is not valid".to_string())?;
        if bytes.len() < 8 || &bytes[1..4] != b"PNG" {
            return Err("Signature must be a PNG image".into());
        }
        let dir = root.join("00_System").join("signatures");
        let p = vault::unique_name(&dir, &format!("{}_{}", vault::slug(&me.username, 30), dates::today().format("%Y%m%d")), "png");
        let (sha, _) = vault::seal_bytes(&bytes, &p)?;
        let relp = vault::rel(&root, &p);
        self.db()?.execute("UPDATE users SET signature_rel=?1 WHERE id=?2", params![relp, me.id]).map_err(e)?;
        self.log("signature_image_set", "user", &me.username, json!({"file": relp, "sha256": sha}))?;
        Ok(json!({"ok": true}))
    }

    fn user_signature_b64(&self, a: &Value) -> R<Value> {
        let id = io(a, "id").unwrap_or(self.me()?.id);
        let relp: Option<String> = self.db()?.query_row("SELECT signature_rel FROM users WHERE id=?1", [id], |r| r.get(0)).optional().map_err(e)?.flatten();
        match relp {
            Some(p) => {
                use base64::Engine;
                let bytes = fs::read(self.abs(&p)?).map_err(e)?;
                Ok(json!({"b64": base64::engine::general_purpose::STANDARD.encode(bytes)}))
            }
            None => Ok(json!({"b64": null})),
        }
    }

    // ---------- settings ----------
    fn settings_get(&self) -> R<Value> {
        let db = self.db()?;
        let mut m = Map::new();
        for r in query(db, "SELECT k,v FROM settings", &[])? {
            m.insert(r["k"].as_str().unwrap_or("").to_string(), r["v"].clone());
        }
        Ok(json!({
            "settings": m,
            "sims": query(db, "SELECT * FROM sims ORDER BY sort", &[])?,
            "programme": query(db, "SELECT * FROM programme ORDER BY sim_id, sort", &[])?,
            "root": self.root()?.to_string_lossy(),
            "layout": self.layout()?.to_json(),
            "config_dir": self.config_dir.to_string_lossy(),
            "rtypes": catalog::RTYPES.iter().map(|t| json!({"code": t.code, "form_ref": t.form_ref, "title": t.title, "group": t.group})).collect::<Vec<_>>(),
            "doc_categories": catalog::DOC_CATEGORIES.iter().map(|(c, t)| json!({"code": c, "title": t})).collect::<Vec<_>>(),
        }))
    }

    fn settings_set(&mut self, a: &Value) -> R<Value> {
        let vals = a.get("values").and_then(|v| v.as_object()).ok_or("Missing values")?.clone();
        const ALLOWED: &[&str] = &[
            "org_name", "dept_name", "ack_name", "ack_title", "checked_title", "idle_lock_minutes", "backup_reminder_days", "integrity_check_days",
            "default_comment", "programme_start", "backup_dest", "qtg_checker_validation", "org_address", "org_phone", "org_email", "dossier_people", "dossier_agenda", "dossier_findings",
            "form_footer", "brand_short",
        ];
        for (k, v) in &vals {
            if !ALLOWED.contains(&k.as_str()) {
                return Err(format!("Unknown setting: {k}"));
            }
            let txt = v.as_str().map(|x| x.to_string()).unwrap_or_else(|| v.to_string());
            if k == "programme_start" {
                dates::parse_month(&txt)?;
            }
            self.db()?.execute("INSERT OR REPLACE INTO settings(k,v) VALUES(?1,?2)", params![k, txt]).map_err(e)?;
        }
        self.log("settings_changed", "settings", "", Value::Object(vals))?;
        self.settings_get()
    }

    fn sim_update(&mut self, a: &Value) -> R<Value> {
        let id = s(a, "id")?;
        let f = a.get("fields").and_then(|v| v.as_object()).ok_or("Missing fields")?.clone();
        const ALLOWED: &[&str] = &["label", "kind", "caam_id", "qualification", "flight_logger_name", "coq_no", "coq_issued", "uac_no", "uac_issued", "valid_until", "qyear_start", "status_note"];
        for (k, v) in &f {
            if !ALLOWED.contains(&k.as_str()) {
                return Err(format!("Field cannot be changed: {k}"));
            }
            let txt = v.as_str().unwrap_or("").to_string();
            if k.ends_with("issued") || k == "valid_until" {
                if !txt.is_empty() {
                    dates::parse(&txt)?;
                }
            }
            self.db()?.execute(&format!("UPDATE sims SET {k}=?1 WHERE id=?2"), params![txt, id]).map_err(e)?;
        }
        self.log("simulator_updated", "sim", &id, Value::Object(f))?;
        self.settings_get()
    }

    /// Adds a simulator (FSTD) to the records: its details, its own folder set and the
    /// standard checklist programme. In the Google Drive layout its folder goes into the
    /// Google Drive folder of an existing simulator ("host").
    fn sim_add(&mut self, a: &Value) -> R<Value> {
        let id = s(a, "id")?.trim().to_uppercase();
        if id.len() < 3 || id.len() > 40 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err("The simulator ID uses letters, numbers and dashes only (for example TRC6000-XX-001)".into());
        }
        if query_one(self.db()?, "SELECT id FROM sims WHERE id=?1", &[&id])?.is_some() {
            return Err(format!("{id} is already in the records"));
        }
        let short = s(a, "short")?.trim().to_string();
        let lay = self.layout()?.clone();
        let host = so(a, "host");
        if lay.is_split() {
            let h = host.clone().ok_or("Choose which Google Drive folder keeps this simulator's records")?;
            if !lay.sims.iter().any(|(s, _)| *s == h) {
                return Err(format!("{h} is not one of the simulator folders"));
            }
        }
        let g = |k: &str| so(a, k).unwrap_or_default();
        if !g("valid_until").is_empty() {
            dates::parse(&g("valid_until"))?;
        }
        self.tx(|app| {
            let db = app.db()?;
            let sort: i64 = db.query_row("SELECT COALESCE(MAX(sort),0)+1 FROM sims", [], |r| r.get(0)).map_err(e)?;
            db.execute(
                "INSERT INTO sims(id,short,label,kind,caam_id,qualification,flight_logger_name,coq_no,coq_issued,uac_no,uac_issued,valid_until,qyear_start,sort) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![id, short, format!("{id} ({short})"), g("kind"), g("caam_id"), g("qualification"), g("flight_logger_name"), g("coq_no"), g("coq_issued"), g("uac_no"), g("uac_issued"), g("valid_until"), if g("qyear_start").is_empty() { "06-01".to_string() } else { g("qyear_start") }, sort],
            )
            .map_err(e)?;
            for (n, p) in catalog::default_programme().into_iter().enumerate() {
                db.execute(
                    "INSERT INTO programme(sim_id,code,title,form_ref,rtype,freq,due_rule,months,f09_text,allow_na,sort) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                    params![id, p.0, p.1, p.2, p.3, p.4, p.5, p.6, p.7, p.8 as i64, n as i64],
                )
                .map_err(e)?;
            }
            if let Some(h) = &host {
                db.execute("INSERT OR REPLACE INTO settings(k,v) VALUES(?1,?2)", params![format!("sim_host:{id}"), h]).map_err(e)?;
            }
            app.log("simulator_added", "sim", &id, json!({"id": id, "short": short, "host": host, "caam_id": g("caam_id"), "qualification": g("qualification")}))?;
            Ok(())
        })?;
        if let (Some(h), true) = (&host, lay.is_split()) {
            let base = lay.sims.iter().find(|(s, _)| s == h).map(|(_, p)| p.clone()).unwrap();
            if let Some(l) = self.lay.as_mut() {
                l.sims.push((id.clone(), base));
            }
            self.save_config()?;
        }
        let dir = self.sim_dir(&id)?;
        for sub in catalog::SIM_SUBFOLDERS {
            fs::create_dir_all(dir.join(sub)).map_err(e)?;
        }
        self.ensure_all_tasks()?;
        self.app_state()
    }

    fn programme_update(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let f = a.get("fields").and_then(|v| v.as_object()).ok_or("Missing fields")?.clone();
        const ALLOWED: &[&str] = &["title", "months", "due_rule", "f09_text", "active", "allow_na"];
        for (k, v) in &f {
            if !ALLOWED.contains(&k.as_str()) {
                return Err(format!("Field cannot be changed: {k}"));
            }
            if k == "months" {
                for m in v.as_str().unwrap_or("").split(',').filter(|x| !x.trim().is_empty()) {
                    let n: u32 = m.trim().parse().map_err(|_| "Months must be numbers 1-12, separated by commas".to_string())?;
                    if !(1..=12).contains(&n) {
                        return Err("Months must be numbers 1-12".into());
                    }
                }
            }
            let val: rusqlite::types::Value = match v {
                Value::Bool(b) => (*b as i64).into(),
                Value::Number(n) => n.as_i64().unwrap_or(0).into(),
                _ => v.as_str().unwrap_or("").to_string().into(),
            };
            self.db()?.execute(&format!("UPDATE programme SET {k}=?1 WHERE id=?2"), params![val, id]).map_err(e)?;
        }
        let (sim, code): (String, String) = self.db()?.query_row("SELECT sim_id, code FROM programme WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?;
        // Open checklist items from this month on are rebuilt from the new rule.
        let removed = self.reset_future_tasks(&sim, &code)?;
        self.log("programme_changed", "programme", &id.to_string(), json!({"sim": sim, "code": code, "fields": Value::Object(f), "open_items_rebuilt": removed}))?;
        self.settings_get()
    }
}

#[cfg(test)]
mod tests;
mod home;

/// Reads the audit-trail position and identity of a database file without changing it.
pub fn snapshot_info(p: &Path) -> R<Value> {
    let c = Connection::open_with_flags(p, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|x| format!("Cannot read {}: {x}", p.display()))?;
    let seq: i64 = c.query_row("SELECT COALESCE(MAX(seq),0) FROM events", [], |r| r.get(0)).map_err(e)?;
    let ts: Option<String> = c.query_row("SELECT ts FROM events ORDER BY seq DESC LIMIT 1", [], |r| r.get(0)).optional().map_err(e)?;
    let rid: Option<String> = c.query_row("SELECT v FROM settings WHERE k='records_id'", [], |r| r.get(0)).optional().map_err(e)?;
    let chain = audit::verify(&c)?;
    let person: Option<String> = c
        .query_row("SELECT full_name FROM users WHERE active=1 ORDER BY role='manager' DESC, id LIMIT 1", [], |r| r.get(0))
        .optional()
        .map_err(e)?;
    Ok(json!({"seq": seq, "last_change": ts, "records_id": rid, "chain_ok": chain["ok"], "person": person}))
}
