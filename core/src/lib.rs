//! LLFA FSTD Records System (FRS) - records core.
//!
//! The desktop shell (Tauri) and the development server both call
//! `App::call(command, args)`; every command returns JSON.

pub mod audit;
pub mod catalog;
pub mod dates;
pub mod db;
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

const OPEN_CMDS: &[&str] = &["app_state", "setup_root", "open_root", "create_first_admin", "login", "logout", "suggest_roots"];
const ADMIN_CMDS: &[&str] = &[
    "user_create", "user_update", "user_reset_password", "sim_update", "settings_set", "programme_update", "programme_add",
];

impl App {
    pub fn new(config_dir: PathBuf) -> App {
        let mut app = App { config_dir, root: None, db: None, user: None, last_call: Instant::now(), pending: Default::default() };
        if let Ok(txt) = fs::read_to_string(app.config_file()) {
            if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                if let Some(r) = v.get("root").and_then(|x| x.as_str()) {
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
        if self.user.is_some() && self.last_call.elapsed().as_secs() > idle_min * 60 && cmd != "logout" {
            let name = self.uname();
            let _ = self.log("session_timeout", "user", &name, json!({}));
            self.user = None;
        }
        self.last_call = Instant::now();
        if !OPEN_CMDS.contains(&cmd) {
            let u = self.me()?;
            if ADMIN_CMDS.contains(&cmd) && !u.is_admin() {
                return Err("Only the Simulator Manager can do this".into());
            }
        }
        match cmd {
            "app_state" => self.app_state(),
            "suggest_roots" => self.suggest_roots(),
            "setup_root" => self.setup_root(a),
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
        let dbp = root.join("00_System").join("frs.db");
        let db = Connection::open(&dbp).map_err(|x| format!("Cannot open the records database: {x}"))?;
        db.busy_timeout(std::time::Duration::from_secs(5)).map_err(e)?;
        db::migrate(&db)?;
        self.db = Some(db);
        self.root = Some(root.to_path_buf());
        self.user = None;
        Ok(())
    }

    fn save_config(&self) -> R<()> {
        fs::create_dir_all(&self.config_dir).map_err(e)?;
        let root = self.root.as_ref().map(|p| p.to_string_lossy().to_string());
        fs::write(self.config_file(), serde_json::to_string_pretty(&json!({"root": root})).unwrap()).map_err(e)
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

    /// Creates the records folder structure and a new database.
    fn setup_root(&mut self, a: &Value) -> R<Value> {
        let root = PathBuf::from(s(a, "root")?);
        if root.join("00_System").join("frs.db").is_file() {
            return self.open_root(a);
        }
        if root.is_dir() && fs::read_dir(&root).map_err(e)?.next().is_some() {
            return Err("That folder is not empty. Choose a new or empty folder for the records.".into());
        }
        fs::create_dir_all(root.join("00_System").join("signatures")).map_err(|x| format!("Cannot create the records folder: {x}"))?;
        for sub in catalog::ORG_SUBFOLDERS {
            fs::create_dir_all(root.join("01_Organisation").join(sub)).map_err(e)?;
        }
        fs::create_dir_all(root.join("90_Audit_Packs")).map_err(e)?;
        fs::create_dir_all(root.join("09_Reports_and_Dossiers")).map_err(e)?;
        self.open_db(&root)?;
        let db = self.db()?;
        for sim in catalog::default_sims() {
            let g = |k: &str| sim.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            db.execute(
                "INSERT INTO sims(id,short,label,kind,caam_id,qualification,flight_logger_name,coq_no,coq_issued,uac_no,uac_issued,valid_until,qyear_start,sort) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![g("id"), g("short"), g("label"), g("kind"), g("caam_id"), g("qualification"), g("flight_logger_name"), g("coq_no"), g("coq_issued"), g("uac_no"), g("uac_issued"), g("valid_until"), g("qyear_start"), sim["sort"].as_i64()],
            )
            .map_err(e)?;
            for sub in catalog::SIM_SUBFOLDERS {
                fs::create_dir_all(root.join(g("id")).join(sub)).map_err(e)?;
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
        ] {
            db.execute("INSERT OR REPLACE INTO settings(k,v) VALUES(?1,?2)", params![k, v]).map_err(e)?;
        }
        fs::write(root.join("README_FOR_AUDITORS.txt"), catalog::AUDITOR_README.replace('\n', "\r\n")).map_err(e)?;
        self.log("records_folder_created", "system", "", json!({"root": root.to_string_lossy(), "version": VERSION, "programme_start": start_month}))?;
        self.save_config()?;
        self.app_state()
    }

    fn create_first_admin(&mut self, a: &Value) -> R<Value> {
        let db = self.db()?;
        let n: i64 = db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).map_err(e)?;
        if n > 0 {
            return Err("The first user already exists. Sign in instead.".into());
        }
        let mut args = a.clone();
        args["role"] = json!("manager");
        let id = self.insert_user(&args, false)?;
        self.log("user_created", "user", &s(a, "username")?, json!({"role": "manager", "first_user": true}))?;
        self.load_user(id)?;
        self.log("login", "user", &self.uname(), json!({}))?;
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
        let pw = hash_password(&s(a, "password")?)?;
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
        if !check_password(&s(a, "password")?, &hash) {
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
        let root = self.root()?.to_path_buf();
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
                let bytes = fs::read(vault::abs(self.root()?, &p)).map_err(e)?;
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
            "config_dir": self.config_dir.to_string_lossy(),
            "rtypes": catalog::RTYPES.iter().map(|t| json!({"code": t.code, "form_ref": t.form_ref, "title": t.title, "group": t.group})).collect::<Vec<_>>(),
            "doc_categories": catalog::DOC_CATEGORIES.iter().map(|(c, t)| json!({"code": c, "title": t})).collect::<Vec<_>>(),
        }))
    }

    fn settings_set(&mut self, a: &Value) -> R<Value> {
        let vals = a.get("values").and_then(|v| v.as_object()).ok_or("Missing values")?.clone();
        const ALLOWED: &[&str] = &[
            "org_name", "dept_name", "ack_name", "ack_title", "checked_title", "idle_lock_minutes", "backup_reminder_days", "integrity_check_days",
            "default_comment", "programme_start", "backup_dest", "org_address", "org_phone", "org_email", "dossier_people", "dossier_agenda", "dossier_findings",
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
