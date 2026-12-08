//! Database schema. One SQLite file inside the records folder (00_System/frs.db),
//! so the database always travels with the records it describes.

use rusqlite::Connection;

pub const SCHEMA_VERSION: i64 = 4;

pub fn migrate(db: &Connection) -> Result<(), String> {
    db.execute_batch(
        r#"
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = FULL;

CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);

CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  full_name TEXT NOT NULL,
  short_name TEXT,
  staff_id TEXT,
  position TEXT,
  role TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  signature_rel TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sims(
  id TEXT PRIMARY KEY,
  short TEXT, label TEXT, kind TEXT, caam_id TEXT, qualification TEXT,
  flight_logger_name TEXT,
  coq_no TEXT, coq_issued TEXT, uac_no TEXT, uac_issued TEXT, valid_until TEXT,
  qyear_start TEXT,
  status_note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER
);

CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);

CREATE TABLE IF NOT EXISTS programme(
  id INTEGER PRIMARY KEY,
  sim_id TEXT NOT NULL, code TEXT NOT NULL, title TEXT NOT NULL,
  form_ref TEXT, rtype TEXT NOT NULL, freq TEXT NOT NULL,
  due_rule TEXT, months TEXT, f09_text TEXT, allow_na INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER,
  UNIQUE(sim_id, code)
);

CREATE TABLE IF NOT EXISTS tasks(
  id INTEGER PRIMARY KEY,
  sim_id TEXT NOT NULL, code TEXT NOT NULL, period_key TEXT NOT NULL,
  title TEXT NOT NULL, form_ref TEXT, rtype TEXT NOT NULL,
  month TEXT NOT NULL,
  window_start TEXT NOT NULL, due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  record_id INTEGER, done_on TEXT, done_by TEXT, na_reason TEXT, updated_at TEXT,
  UNIQUE(sim_id, code, period_key)
);

CREATE TABLE IF NOT EXISTS records(
  id INTEGER PRIMARY KEY,
  sim_id TEXT, rtype TEXT NOT NULL, form_ref TEXT, title TEXT NOT NULL,
  activity_date TEXT NOT NULL, period TEXT NOT NULL,
  rel_path TEXT NOT NULL, orig_name TEXT, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  signed_of INTEGER, signed_copy INTEGER, supersedes INTEGER, superseded_by INTEGER,
  linked_entity TEXT, linked_id TEXT,
  notes TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  void_reason TEXT
);
CREATE INDEX IF NOT EXISTS ix_records_sim_period ON records(sim_id, period);

CREATE TABLE IF NOT EXISTS record_files(
  record_id INTEGER NOT NULL, rel_path TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
  PRIMARY KEY(record_id, rel_path)
);

CREATE TABLE IF NOT EXISTS activities(
  id INTEGER PRIMARY KEY,
  sim_id TEXT NOT NULL, date TEXT NOT NULL, work TEXT NOT NULL,
  done_by TEXT, comments TEXT,
  record_id INTEGER, task_id INTEGER,
  created_by TEXT, created_at TEXT,
  void INTEGER NOT NULL DEFAULT 0, void_reason TEXT
);

CREATE TABLE IF NOT EXISTS defects(
  id TEXT PRIMARY KEY, year INTEGER NOT NULL, seq INTEGER NOT NULL,
  sim_id TEXT NOT NULL,
  raised_at TEXT NOT NULL, reported_by TEXT, source TEXT, severity TEXT,
  description TEXT, system TEXT, impact TEXT,
  caam_required INTEGER NOT NULL DEFAULT 0, caam_ref TEXT, caam_date TEXT,
  corrective TEXT, parts TEXT, performed_by TEXT, action_at TEXT,
  ccs_required INTEGER NOT NULL DEFAULT 0, ccs_ref TEXT,
  downtime_h REAL,
  status TEXT NOT NULL DEFAULT 'O',
  deferral_reason TEXT, deferral_caam_ref TEXT,
  back_in_service TEXT, released INTEGER, release_reason TEXT, released_by TEXT,
  closed_date TEXT,
  created_by TEXT, created_at TEXT, updated_at TEXT
);

CREATE TABLE IF NOT EXISTS reliability(
  sim_id TEXT NOT NULL, month TEXT NOT NULL,
  scheduled_h REAL, actual_h REAL, downtime_h REAL, maint_h REAL,
  sessions INTEGER, sessions_lost INTEGER,
  remarks TEXT, source_record INTEGER, sessions_json TEXT,
  updated_by TEXT, updated_at TEXT,
  PRIMARY KEY(sim_id, month)
);

CREATE TABLE IF NOT EXISTS airac_updates(
  id INTEGER PRIMARY KEY,
  sim_id TEXT NOT NULL, cycle TEXT NOT NULL, effective TEXT NOT NULL,
  installed_on TEXT NOT NULL, notes TEXT, record_id INTEGER,
  created_by TEXT, created_at TEXT,
  UNIQUE(sim_id, cycle)
);

CREATE TABLE IF NOT EXISTS documents(
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL, doc_no TEXT, title TEXT NOT NULL,
  issue TEXT, revision TEXT, effective TEXT, review_due TEXT,
  applies_to TEXT, status TEXT NOT NULL,
  record_id INTEGER, superseded_by INTEGER, notes TEXT,
  created_by TEXT, created_at TEXT
);

CREATE TABLE IF NOT EXISTS events(
  seq INTEGER PRIMARY KEY,
  ts TEXT NOT NULL, user TEXT NOT NULL, action TEXT NOT NULL,
  entity TEXT, entity_id TEXT, detail TEXT NOT NULL,
  prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backups(
  id INTEGER PRIMARY KEY, ts TEXT, dest TEXT, files INTEGER, bytes INTEGER, ok INTEGER, by_user TEXT
);
CREATE TABLE IF NOT EXISTS integrity_runs(
  id INTEGER PRIMARY KEY, ts TEXT, ok INTEGER, summary TEXT, by_user TEXT
);

-- The audit trail is append-only. Records can be voided or superseded, never deleted.
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'The audit trail is append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'The audit trail is append-only'); END;
CREATE TRIGGER IF NOT EXISTS records_no_delete BEFORE DELETE ON records
  BEGIN SELECT RAISE(ABORT, 'Records cannot be deleted; void them with a reason'); END;
CREATE TABLE IF NOT EXISTS record_moves(
  id INTEGER PRIMARY KEY, record_id INTEGER NOT NULL, from_rel TEXT NOT NULL, to_rel TEXT NOT NULL,
  sha256 TEXT NOT NULL, moved_by TEXT, moved_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS record_moves_append_only BEFORE UPDATE ON record_moves
  BEGIN SELECT RAISE(ABORT, 'The move log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS record_moves_no_delete BEFORE DELETE ON record_moves
  BEGIN SELECT RAISE(ABORT, 'The move log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS records_seal2 BEFORE UPDATE OF sha256, size, created_at, created_by ON records
  BEGIN SELECT RAISE(ABORT, 'A sealed record file cannot be changed'); END;
-- A record's file may only change folder through a logged move of the same, unchanged file
CREATE TRIGGER IF NOT EXISTS records_path_seal BEFORE UPDATE OF rel_path ON records
  WHEN NOT EXISTS (SELECT 1 FROM record_moves m WHERE m.record_id=OLD.id AND m.from_rel=OLD.rel_path AND m.to_rel=NEW.rel_path AND m.sha256=OLD.sha256)
  BEGIN SELECT RAISE(ABORT, 'A sealed record file cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS defects_no_delete BEFORE DELETE ON defects
  BEGIN SELECT RAISE(ABORT, 'Defect IDs are never deleted or reused'); END;
CREATE TRIGGER IF NOT EXISTS users_no_delete BEFORE DELETE ON users
  BEGIN SELECT RAISE(ABORT, 'Users are deactivated, never deleted'); END;
"#,
    )
    .map_err(|e| format!("Database setup failed: {e}"))?;
    // v2 (FRS 1.1): a note on ticked checklist items, and months with no simulator sessions.
    let has_note: i64 = db
        .query_row("SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name='note'", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if has_note == 0 {
        db.execute_batch("ALTER TABLE tasks ADD COLUMN note TEXT;").map_err(|e| e.to_string())?;
    }
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS month_flags(
           sim_id TEXT NOT NULL, month TEXT NOT NULL, no_sessions INTEGER NOT NULL DEFAULT 0,
           note TEXT, set_by TEXT, set_at TEXT, PRIMARY KEY(sim_id, month));",
    )
    .map_err(|e| e.to_string())?;
    // FRS 2.3: the old all-in-one seal trigger is replaced by records_seal2 + records_path_seal
    db.execute_batch("DROP TRIGGER IF EXISTS records_seal;").map_err(|e| e.to_string())?;
    // v3 (FRS 2.2): library groups taken from the folder structure, and the simulator hours log.
    let has_grp: i64 = db
        .query_row("SELECT COUNT(*) FROM pragma_table_info('documents') WHERE name='grp'", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if has_grp == 0 {
        db.execute_batch("ALTER TABLE documents ADD COLUMN grp TEXT;").map_err(|e| e.to_string())?;
    }
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS sim_hours(
           sim_id TEXT NOT NULL, month TEXT NOT NULL, hours REAL NOT NULL, sessions INTEGER,
           source TEXT, record_id INTEGER, sessions_json TEXT, updated_by TEXT, updated_at TEXT,
           PRIMARY KEY(sim_id, month));",
    )
    .map_err(|e| e.to_string())?;
    // v4 (FRS 2.4): each simulator numbers its own defects (MEP-2026-001, SEP-2026-001), so the
    // old department-wide UNIQUE(year, seq) goes. SQLite cannot drop a constraint, so the table is
    // rebuilt with every row and column kept as it is; the defect ID stays the primary key.
    let old_sql: String = db
        .query_row("SELECT COALESCE(sql,'') FROM sqlite_master WHERE type='table' AND name='defects'", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if old_sql.replace(' ', "").contains("UNIQUE(year,seq)") {
        let cols: Vec<String> = {
            let mut st = db.prepare("SELECT name FROM pragma_table_info('defects') ORDER BY cid").map_err(|e| e.to_string())?;
            let v = st.query_map([], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?.filter_map(|x| x.ok()).collect();
            v
        };
        let new_sql = old_sql.replacen("CREATE TABLE defects", "CREATE TABLE defects_v4", 1).replacen("CREATE TABLE IF NOT EXISTS defects", "CREATE TABLE defects_v4", 1);
        let new_sql = {
            let i = new_sql.rfind("UNIQUE").ok_or("defects table definition not recognised")?;
            let j = new_sql[i..].find(')').map(|k| i + k + 1).ok_or("defects table definition not recognised")?;
            let head = new_sql[..i].trim_end().trim_end_matches(',');
            format!("{}{}", head, &new_sql[j..])
        };
        let list = cols.join(", ");
        let before: i64 = db.query_row("SELECT COUNT(*) FROM defects", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        db.execute_batch(&format!(
            "PRAGMA foreign_keys = OFF;
             BEGIN IMMEDIATE;
             {new_sql};
             INSERT INTO defects_v4({list}) SELECT {list} FROM defects;
             DROP TRIGGER IF EXISTS defects_no_delete;
             DROP TABLE defects;
             ALTER TABLE defects_v4 RENAME TO defects;
             CREATE TRIGGER defects_no_delete BEFORE DELETE ON defects
               BEGIN SELECT RAISE(ABORT, 'Defect IDs are never deleted or reused'); END;
             COMMIT;
             PRAGMA foreign_keys = ON;"
        ))
        .map_err(|e| {
            let _ = db.execute_batch("ROLLBACK; PRAGMA foreign_keys = ON;");
            format!("Database upgrade (defects) failed: {e}")
        })?;
        let after: i64 = db.query_row("SELECT COUNT(*) FROM defects", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        if after != before {
            return Err(format!("Database upgrade (defects) did not keep every defect ({before} before, {after} after)"));
        }
    }
    // FRS 2.4.3: a defect renumbered to the per-simulator format keeps its earlier ID here.
    let has_former: i64 = db
        .query_row("SELECT COUNT(*) FROM pragma_table_info('defects') WHERE name='former_id'", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if has_former == 0 {
        db.execute_batch("ALTER TABLE defects ADD COLUMN former_id TEXT;").map_err(|e| e.to_string())?;
    }
    db.execute(
        "INSERT OR REPLACE INTO meta(k,v) VALUES('schema_version', ?1)",
        [SCHEMA_VERSION.to_string()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
