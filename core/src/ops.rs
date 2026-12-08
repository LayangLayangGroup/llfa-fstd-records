//! Record keeping operations: filing, forms, defects, reliability, QTG, AIRAC,
//! documents, dashboard and alerts, integrity check, backup and audit packs.

use crate::catalog;
use crate::dates::{self, *};
use crate::vault;
use crate::{bo, e, fo, i, io, query, query_one, s, so, App, R};
use base64::Engine;
use chrono::{Datelike, NaiveDate};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

pub struct NewRec {
    pub sim: Option<String>,
    pub rtype: String,
    pub form_ref: String,
    pub title: String,
    pub date: String,
    pub period: String,
    pub kind: &'static str,
    pub status: &'static str,
    pub signed_of: Option<i64>,
    pub supersedes: Option<i64>,
    pub linked_entity: Option<String>,
    pub linked_id: Option<String>,
    pub notes: Option<String>,
    pub orig_name: Option<String>,
    pub subfolder: Option<String>,
    /// Folder relative to the records root, used instead of the simulator folder (reports, dossiers).
    pub root_folder: Option<String>,
}

pub fn vstr(v: &Value, k: &str) -> String {
    match &v[k] {
        Value::String(x) => x.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn hours_fmt(h: f64) -> String {
    let mins = (h * 60.0).round() as i64;
    format!("{}:{:02}", mins / 60, mins % 60)
}

impl App {
    pub fn call_ops(&mut self, cmd: &str, a: &Value) -> R<Value> {
        match cmd {
            // records
            "record_import" => self.record_import(a),
            "record_save_generated" => self.record_save_generated(a),
            "record_attach_signed" => self.record_attach_signed(a),
            "records_list" => self.records_list(a),
            "record_get" => self.record_get(a),
            "record_void" => self.record_void(a),
            "record_path" => self.record_path(a),
            "record_b64" => self.record_b64(a),
            "file_b64" => self.file_b64(a),
            "root_path" => Ok(json!({"root": self.root()?.to_string_lossy(), "layout": self.layout()?.to_json(), "sim_folders": query(self.db()?, "SELECT id FROM sims", &[])?.iter().map(|r| json!({"id": r["id"], "folder": self.sim_dir(r["id"].as_str().unwrap_or("")).map(|p| p.to_string_lossy().to_string()).unwrap_or_default()})).collect::<Vec<_>>()})),
            // checklist and F09 lines
            "tasks_list" => Ok(json!(self.tasks_for(&s(a, "sim")?, &s(a, "month")?)?)),
            "task_candidates" => Ok(json!(self.task_candidates(&s(a, "sim")?, &s(a, "rtype")?, &s(a, "date")?)?)),
            "task_na" => self.task_na(a),
            "task_reopen" => self.task_reopen(a),
            "task_link" => self.task_link(a),
            "activities_list" => self.activities_list(a),
            "activity_add" => self.activity_add(a),
            "activity_update" => self.activity_update(a),
            "activity_void" => self.activity_void(a),
            "month_overview" => self.month_overview(a),
            // defects
            "defects_list" => self.defects_list(a),
            "defect_get" => self.defect_get(a),
            "defect_create" => self.defect_create(a),
            "defect_update" => self.defect_update(a),
            "defect_correct" => self.defect_correct(a),
            "defect_register" => self.defect_register(a),
            // reliability
            "reliability_get" => self.reliability_get(a),
            "reliability_save" => self.reliability_save(a),
            "reliability_history" => self.reliability_history(a),
            // AIRAC
            "airac_info" => self.airac_info(),
            "airac_record" => self.airac_record(a),
            // documents
            "docs_list" => self.docs_list(a),
            "doc_add" => self.doc_add(a),
            "doc_set_status" => self.doc_set_status(a),
            "doc_edit" => self.doc_edit(a),
            "doc_remove" => self.doc_remove(a),
            "doc_import" => self.doc_import(a),
            "qtg_scan" => self.qtg_scan(a),
            "file_text" => self.file_text(a),
            "files_sha" => self.files_sha(a),
            "mqtg_import" => self.mqtg_import(a),
            "mqtg_current" => self.mqtg_current(a),
            "qtg_file_check" => self.qtg_file_check(a),
            "form_master_b64" => self.form_master_b64(a),
            "form_masters_seed" => self.form_masters_seed(a),
            // QTG
            "qtg_inspect" => self.qtg_inspect(a),
            "qtg_file" => self.qtg_file(a),
            "qtg_list" => self.qtg_list(a),
            // overview
            "dashboard" => self.dashboard(),
            "alerts" => Ok(json!(self.alerts()?)),
            // integrity, audit, backup
            "integrity_check" => self.integrity_check(),
            "integrity_history" => Ok(json!(query(self.db()?, "SELECT * FROM integrity_runs ORDER BY id DESC LIMIT 50", &[])?)),
            "events_list" => self.events_list(a),
            "seal_head" => {
                let (seq, hash) = crate::audit::head(self.db()?)?;
                Ok(json!({"seq": seq, "hash": hash}))
            }
            "backup_run" => self.backup_run(a),
            "backups_list" => Ok(json!(query(self.db()?, "SELECT * FROM backups ORDER BY id DESC LIMIT 50", &[])?)),
            "audit_pack_prepare" => self.audit_pack_prepare(a),
            "audit_pack_write" => self.audit_pack_write(a),
            "programme_reset_future" => {
                let n = self.reset_future_tasks(&s(a, "sim")?, &s(a, "code")?)?;
                self.log("programme_tasks_rebuilt", "programme", &s(a, "code")?, json!({"sim": s(a, "sim")?, "removed_open_tasks": n}))?;
                Ok(json!({"removed": n}))
            }
            _ => self.call_ops2(cmd, a),
        }
    }

    pub fn sim_exists(&self, sim: &str) -> R<()> {
        let n: i64 = self.db()?.query_row("SELECT COUNT(*) FROM sims WHERE id=?1", [sim], |r| r.get(0)).map_err(e)?;
        if n == 0 {
            return Err(format!("Unknown simulator: {sim}"));
        }
        Ok(())
    }

    pub fn short_me(&self) -> String {
        self.user.as_ref().map(|u| if u.short_name.is_empty() { u.full_name.clone() } else { u.short_name.clone() }).unwrap_or_default()
    }

    // ================= records =================
    fn next_record_id(&self) -> R<i64> {
        self.db()?.query_row("SELECT COALESCE(MAX(id),0)+1 FROM records", [], |r| r.get(0)).map_err(e)
    }

    fn record_dir(&self, sim: Option<&str>, rtype: &str, date: NaiveDate, period: &str, sub: Option<&str>) -> R<PathBuf> {
        let mut p = match sim {
            Some(sim) => {
                let t = catalog::rtype(rtype).ok_or_else(|| format!("Unknown record type {rtype}"))?;
                let qy = parse_month(period).map(|(y, _)| format!("{y}-{:02}", (y + 1) % 100)).unwrap_or_else(|_| date.year().to_string());
                let folder = t.folder.replace("{Y}", &date.year().to_string()).replace("{M}", &month_folder(period)).replace("{QY}", &qy);
                vault::abs(&self.sim_dir(sim)?, &folder)
            }
            None => self.dept()?.join("01_Organisation").join("Other_Documents"),
        };
        if let Some(sub) = sub {
            p = vault::abs(&p, sub);
        }
        Ok(p)
    }

    pub fn record_dir_pub(&self, sim: &str, rtype: &str, date: NaiveDate, period: &str) -> R<PathBuf> {
        self.record_dir(Some(sim), rtype, date, period, None)
    }

    fn insert_record(&self, nr: &NewRec, id: i64, rel_path: &str, sha: &str, size: u64) -> R<i64> {
        let now = dates::now_ts();
        self.db()?
            .execute(
                "INSERT INTO records(id,sim_id,rtype,form_ref,title,activity_date,period,rel_path,orig_name,sha256,size,kind,status,signed_of,supersedes,linked_entity,linked_id,notes,created_by,created_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)",
                params![id, nr.sim, nr.rtype, nr.form_ref, nr.title, nr.date, nr.period, rel_path, nr.orig_name, sha, size as i64, nr.kind, nr.status, nr.signed_of, nr.supersedes, nr.linked_entity, nr.linked_id, nr.notes, self.uname(), now],
            )
            .map_err(e)?;
        self.log(
            "record_filed",
            "record",
            &id.to_string(),
            json!({"id": id, "sim": nr.sim, "rtype": nr.rtype, "form_ref": nr.form_ref, "title": nr.title, "date": nr.date, "period": nr.period,
                   "file": rel_path, "sha256": sha, "size": size, "kind": nr.kind, "status": nr.status, "signed_of": nr.signed_of, "orig_name": nr.orig_name}),
        )?;
        Ok(id)
    }

    /// Copies an external file into the vault as a new sealed record.
    pub fn file_from_path(&self, nr: &NewRec, src: &Path) -> R<i64> {
        let d = parse(&nr.date)?;
        let dir = match &nr.root_folder {
            Some(f) => self.abs(f)?,
            None => self.record_dir(nr.sim.as_deref(), &nr.rtype, d, &nr.period, nr.subfolder.as_deref())?,
        };
        let id = self.next_record_id()?;
        let stem = format!("{}_{}_{}_R{:06}", nr.date, vault::slug(if nr.form_ref.is_empty() { &nr.rtype } else { &nr.form_ref }, 24), vault::slug(&nr.title, 48), id);
        let dest = vault::unique_name(&dir, &stem, &vault::ext_of(src));
        let (sha, size) = vault::seal_copy(src, &dest)?;
        self.track(&dest);
        let relp = self.rel(&dest)?;
        match self.insert_record(nr, id, &relp, &sha, size) {
            Ok(id) => Ok(id),
            Err(x) => {
                vault::discard(&dest);
                Err(x)
            }
        }
    }

    pub fn file_from_bytes(&self, nr: &NewRec, bytes: &[u8], ext: &str) -> R<i64> {
        let d = parse(&nr.date)?;
        let dir = match &nr.root_folder {
            Some(f) => self.abs(f)?,
            None => self.record_dir(nr.sim.as_deref(), &nr.rtype, d, &nr.period, nr.subfolder.as_deref())?,
        };
        let id = self.next_record_id()?;
        let stem = format!("{}_{}_{}_R{:06}", nr.date, vault::slug(if nr.form_ref.is_empty() { &nr.rtype } else { &nr.form_ref }, 24), vault::slug(&nr.title, 48), id);
        let dest = vault::unique_name(&dir, &stem, ext);
        let (sha, size) = vault::seal_bytes(bytes, &dest)?;
        self.track(&dest);
        let relp = self.rel(&dest)?;
        match self.insert_record(nr, id, &relp, &sha, size) {
            Ok(id) => Ok(id),
            Err(x) => {
                vault::discard(&dest);
                Err(x)
            }
        }
    }

    /// Marks tasks done with a record and adds the F09 line if asked.
    pub fn complete_tasks(&self, sim: &str, task_ids: &[i64], record_id: Option<i64>, date: &str, f09: Option<&Value>) -> R<Vec<i64>> {
        let mut done = vec![];
        let me = self.short_me();
        for tid in task_ids {
            let t = query_one(self.db()?, "SELECT * FROM tasks WHERE id=?1 AND sim_id=?2", &[tid, &sim])?.ok_or_else(|| format!("Checklist item {tid} not found for {sim}"))?;
            if vstr(&t, "status") != "open" {
                return Err(format!("'{}' is already closed", vstr(&t, "title")));
            }
            self.db()?
                .execute("UPDATE tasks SET status='done', record_id=?1, done_on=?2, done_by=?3, updated_at=?4 WHERE id=?5", params![record_id, date, me, dates::now_ts(), tid])
                .map_err(e)?;
            self.log("task_done", "task", &tid.to_string(), json!({"sim": sim, "task": vstr(&t, "title"), "period": vstr(&t, "period_key"), "record": record_id, "date": date}))?;
            done.push(*tid);
        }
        if let Some(f) = f09 {
            let work = vstr(f, "work");
            if !work.trim().is_empty() {
                let done_by = so(f, "done_by").unwrap_or_else(|| me.clone());
                let comments = so(f, "comments").unwrap_or_else(|| self.setting("default_comment"));
                let date_line = so(f, "date").unwrap_or_else(|| date.to_string());
                parse(&date_line)?;
                self.db()?
                    .execute(
                        "INSERT INTO activities(sim_id,date,work,done_by,comments,record_id,task_id,created_by,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                        params![sim, date_line, work.trim(), done_by, comments, record_id, task_ids.first(), self.uname(), dates::now_ts()],
                    )
                    .map_err(e)?;
                let aid = self.db()?.last_insert_rowid();
                self.log("f09_line_added", "activity", &aid.to_string(), json!({"sim": sim, "date": date_line, "work": work.trim(), "done_by": done_by, "comments": comments, "record": record_id}))?;
            }
        }
        Ok(done)
    }

    pub fn ids(a: &Value, k: &str) -> Vec<i64> {
        a.get(k).and_then(|v| v.as_array()).map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default()
    }

    fn record_import(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let rtype = s(a, "rtype")?;
        let t = catalog::rtype(&rtype).ok_or("Unknown record type")?;
        let date = s(a, "date")?;
        let d = parse(&date)?;
        if d > dates::latest_entry_date() {
            return Err("The activity date cannot be after the end of this month".into());
        }
        let paths: Vec<String> = match a.get("paths").and_then(|v| v.as_array()) {
            Some(arr) => arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect(),
            None => vec![s(a, "path")?],
        };
        if paths.is_empty() {
            return Err("Choose at least one file".into());
        }
        let period = so(a, "period").unwrap_or_else(|| month_key(d));
        parse_month(&period)?;
        let title = so(a, "title").unwrap_or_else(|| t.title.to_string());
        let task_ids = Self::ids(a, "task_ids");
        self.tx(|app| {
            let mut ids = vec![];
            for (n, p) in paths.iter().enumerate() {
                let src = PathBuf::from(p);
                let nr = NewRec {
                    sim: Some(sim.clone()),
                    rtype: rtype.clone(),
                    form_ref: so(a, "form_ref").unwrap_or_else(|| t.form_ref.to_string()),
                    title: if paths.len() > 1 { format!("{title} ({}/{})", n + 1, paths.len()) } else { title.clone() },
                    date: date.clone(),
                    period: period.clone(),
                    kind: "upload",
                    status: "official",
                    signed_of: None,
                    supersedes: None,
                    linked_entity: so(a, "linked_entity"),
                    linked_id: so(a, "linked_id"),
                    notes: so(a, "notes"),
                    orig_name: src.file_name().map(|x| x.to_string_lossy().to_string()),
                    subfolder: so(a, "linked_id").filter(|_| rtype == "F08"),
                    root_folder: None,
                };
                ids.push(app.file_from_path(&nr, &src)?);
            }
            let done = app.complete_tasks(&sim, &task_ids, ids.first().copied(), &date, a.get("f09"))?;
            Ok(json!({"record_ids": ids, "tasks_done": done}))
        })
    }

    fn record_save_generated(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let rtype = s(a, "rtype")?;
        let t = catalog::rtype(&rtype).ok_or("Unknown record type")?;
        let period = s(a, "period")?;
        parse_month(&period)?;
        let date = so(a, "date").unwrap_or_else(|| ymd(dates::today()));
        parse(&date)?;
        // "signed": issued on the approved, pre-signed form master -> official at once.
        let status = match s(a, "status")?.as_str() {
            "draft" => "draft",
            "e_signed" => "e_signed",
            "signed" => "official",
            _ => return Err("Status must be draft, e_signed or signed".into()),
        };
        let bytes = B64.decode(s(a, "b64")?.as_bytes()).map_err(|_| "Generated file is not valid".to_string())?;
        if !bytes.starts_with(b"%PDF") {
            return Err("Generated file is not a PDF".into());
        }
        let linked_id = so(a, "linked_id");
        self.tx(|app| {
            // Earlier unsigned versions of the same form are superseded (kept on file).
            // The F08A is one living register per qualification year: each new revision
            // supersedes every earlier one for that year, signed or not.
            let prev = if rtype == "F08" && linked_id.is_some() {
                query(
                    app.db()?,
                    "SELECT id, signed_copy FROM records WHERE sim_id=?1 AND rtype='F08' AND kind='generated' AND linked_id=?2 AND status NOT IN ('void','superseded') ORDER BY id DESC",
                    &[&sim, &linked_id.clone().unwrap_or_default()],
                )?
            } else if rtype == "F08A" {
                query(
                    app.db()?,
                    "SELECT id, signed_copy FROM records WHERE sim_id=?1 AND rtype='F08A' AND period=?2 AND kind='generated' AND status NOT IN ('void','superseded')
                       AND instr(replace(rel_path, '\\', '/'), '/Master_Defect_Register/') > 0 ORDER BY id DESC",
                    &[&sim, &period],
                )?
            } else {
                query(
                    app.db()?,
                    "SELECT id, signed_copy FROM records WHERE sim_id=?1 AND rtype=?2 AND period=?3 AND kind='generated' AND status IN ('draft','e_signed') AND signed_copy IS NULL AND COALESCE(linked_id,'')=?4",
                    &[&sim, &rtype, &period, &linked_id.clone().unwrap_or_default()],
                )?
            };
            let nr = NewRec {
                sim: Some(sim.clone()),
                rtype: rtype.clone(),
                form_ref: t.form_ref.to_string(),
                title: so(a, "title").unwrap_or_else(|| t.title.to_string()),
                date: date.clone(),
                period: period.clone(),
                kind: "generated",
                status,
                signed_of: None,
                supersedes: prev.first().and_then(|p| p["id"].as_i64()),
                linked_entity: so(a, "linked_entity"),
                linked_id: linked_id.clone(),
                notes: so(a, "notes"),
                orig_name: None,
                subfolder: linked_id.clone().filter(|_| rtype == "F08"),
                root_folder: None,
            };
            let id = app.file_from_bytes(&nr, &bytes, "pdf")?;
            for p in prev {
                let pid = p["id"].as_i64().unwrap();
                app.db()?.execute("UPDATE records SET status='superseded', superseded_by=?1 WHERE id=?2", params![id, pid]).map_err(e)?;
                app.log("record_superseded", "record", &pid.to_string(), json!({"by": id}))?;
                // A wet-signed scan of an earlier F08 stays current: it is the paper record.
                if let Some(sc) = p["signed_copy"].as_i64().filter(|_| rtype != "F08") {
                    app.db()?.execute("UPDATE records SET status='superseded', superseded_by=?1 WHERE id=?2 AND status NOT IN ('void','superseded')", params![id, sc]).map_err(e)?;
                    app.log("record_superseded", "record", &sc.to_string(), json!({"by": id}))?;
                }
            }
            let mut done = vec![];
            if status == "official" && ["F07", "F08A", "F09"].contains(&rtype.as_str()) {
                app.ensure_tasks(&sim, &period)?;
                if let Some(t) = query_one(app.db()?, "SELECT id FROM tasks WHERE sim_id=?1 AND code=?2 AND period_key=?3 AND status='open'", &[&sim, &rtype, &period])? {
                    done = app.complete_tasks(&sim, &[t["id"].as_i64().unwrap()], Some(id), &date, None)?;
                }
            }
            Ok(json!({"record_id": id, "tasks_done": done}))
        })
    }

    fn record_attach_signed(&mut self, a: &Value) -> R<Value> {
        let rid = i(a, "record_id")?;
        let r = query_one(self.db()?, "SELECT * FROM records WHERE id=?1", &[&rid])?.ok_or("Record not found")?;
        if vstr(&r, "kind") != "generated" {
            return Err("Signed copies are attached to forms generated by FRS".into());
        }
        if !r["signed_copy"].is_null() {
            return Err("A signed copy is already filed for this form".into());
        }
        if ["void", "superseded"].contains(&vstr(&r, "status").as_str()) {
            return Err("This version was voided or superseded; attach the signed copy to the current version".into());
        }
        let src = PathBuf::from(s(a, "path")?);
        let date = so(a, "date").unwrap_or_else(|| ymd(dates::today()));
        parse(&date)?;
        let sim = vstr(&r, "sim_id");
        let rtype = vstr(&r, "rtype");
        let period = vstr(&r, "period");
        self.tx(|app| {
            let nr = NewRec {
                sim: Some(sim.clone()),
                rtype: rtype.clone(),
                form_ref: vstr(&r, "form_ref"),
                title: format!("{} - signed", vstr(&r, "title")),
                date: date.clone(),
                period: period.clone(),
                kind: "upload",
                status: "official",
                signed_of: Some(rid),
                supersedes: None,
                linked_entity: r["linked_entity"].as_str().map(|x| x.to_string()),
                linked_id: r["linked_id"].as_str().map(|x| x.to_string()),
                notes: so(a, "notes"),
                orig_name: src.file_name().map(|x| x.to_string_lossy().to_string()),
                subfolder: r["linked_id"].as_str().map(|x| x.to_string()).filter(|_| rtype == "F08"),
                root_folder: None,
            };
            let nid = app.file_from_path(&nr, &src)?;
            app.db()?.execute("UPDATE records SET signed_copy=?1 WHERE id=?2", params![nid, rid]).map_err(e)?;
            app.log("signed_copy_filed", "record", &rid.to_string(), json!({"signed_copy": nid}))?;
            // The monthly form task is complete once the signed copy is on file.
            let mut done = vec![];
            if ["F07", "F08A", "F09"].contains(&rtype.as_str()) {
                app.ensure_tasks(&sim, &period)?;
                if let Some(t) = query_one(app.db()?, "SELECT id FROM tasks WHERE sim_id=?1 AND code=?2 AND period_key=?3 AND status='open'", &[&sim, &rtype, &period])? {
                    done = app.complete_tasks(&sim, &[t["id"].as_i64().unwrap()], Some(nid), &date, None)?;
                }
            }
            Ok(json!({"record_id": nid, "tasks_done": done}))
        })
    }

    fn records_list(&self, a: &Value) -> R<Value> {
        let mut sql = String::from("SELECT r.*, (SELECT COUNT(*) FROM record_files f WHERE f.record_id=r.id) AS file_count FROM records r WHERE 1=1");
        let mut p: Vec<Box<dyn rusqlite::ToSql>> = vec![];
        if let Some(v) = so(a, "sim") {
            p.push(Box::new(v));
            sql += &format!(" AND r.sim_id=?{}", p.len());
        }
        if let Some(v) = so(a, "rtype") {
            p.push(Box::new(v));
            sql += &format!(" AND r.rtype=?{}", p.len());
        }
        if let Some(v) = so(a, "period") {
            p.push(Box::new(v));
            sql += &format!(" AND r.period=?{}", p.len());
        }
        // Yearly registers (F08A from FRS 2.4) live in their own folder; older monthly F08As do not.
        match so(a, "yearly").as_deref() {
            // instr, not LIKE: in LIKE "_" matches any character, so "Master-Defect-Register" would match too.
            Some("1") | Some("true") => sql += " AND instr(replace(r.rel_path, '\\', '/'), '/Master_Defect_Register/') > 0",
            Some("0") | Some("false") => sql += " AND instr(replace(r.rel_path, '\\', '/'), '/Master_Defect_Register/') = 0",
            _ => {}
        }
        if let Some(v) = so(a, "from") {
            p.push(Box::new(v));
            sql += &format!(" AND r.activity_date>=?{}", p.len());
        }
        if let Some(v) = so(a, "to") {
            p.push(Box::new(v));
            sql += &format!(" AND r.activity_date<=?{}", p.len());
        }
        if let Some(v) = so(a, "q") {
            p.push(Box::new(format!("%{v}%")));
            let n = p.len();
            sql += &format!(" AND (r.title LIKE ?{n} OR r.form_ref LIKE ?{n} OR r.orig_name LIKE ?{n} OR r.notes LIKE ?{n} OR CAST(r.id AS TEXT) LIKE ?{n} OR r.linked_id LIKE ?{n})");
        }
        if !bo(a, "include_void") {
            sql += " AND r.status NOT IN ('void')";
        }
        sql += " ORDER BY r.activity_date DESC, r.id DESC LIMIT ";
        sql += &io(a, "limit").unwrap_or(500).clamp(1, 5000).to_string();
        let refs: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
        Ok(json!(query(self.db()?, &sql, &refs)?))
    }

    fn record_get(&self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let r = query_one(self.db()?, "SELECT * FROM records WHERE id=?1", &[&id])?.ok_or("Record not found")?;
        let files = query(self.db()?, "SELECT rel_path, sha256, size FROM record_files WHERE record_id=?1 ORDER BY rel_path", &[&id])?;
        let events = query(self.db()?, "SELECT seq,ts,user,action,detail FROM events WHERE entity='record' AND entity_id=?1 ORDER BY seq", &[&id.to_string()])?;
        Ok(json!({"record": r, "files": files, "events": events}))
    }

    fn record_void(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let reason = s(a, "reason")?;
        if reason.len() < 5 {
            return Err("Give a clear reason for voiding this record".into());
        }
        let r = query_one(self.db()?, "SELECT * FROM records WHERE id=?1", &[&id])?.ok_or("Record not found")?;
        if vstr(&r, "status") == "void" {
            return Err("Already voided".into());
        }
        self.tx(|app| {
            app.db()?.execute("UPDATE records SET status='void', void_reason=?1 WHERE id=?2", params![reason, id]).map_err(e)?;
            // Re-open checklist items that relied on this record.
            let tasks = query(app.db()?, "SELECT id, title FROM tasks WHERE record_id=?1", &[&id])?;
            for t in &tasks {
                app.db()?.execute("UPDATE tasks SET status='open', record_id=NULL, done_on=NULL, done_by=NULL WHERE id=?1", [t["id"].as_i64()]).map_err(e)?;
            }
            if let Some(orig) = r["signed_of"].as_i64() {
                app.db()?.execute("UPDATE records SET signed_copy=NULL WHERE id=?1 AND signed_copy=?2", params![orig, id]).map_err(e)?;
            }
            app.log("record_voided", "record", &id.to_string(), json!({"reason": reason, "reopened_tasks": tasks}))?;
            Ok(json!({"ok": true, "reopened_tasks": tasks.len()}))
        })
    }

    fn record_path(&self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let relp: String = self.db()?.query_row("SELECT rel_path FROM records WHERE id=?1", [id], |r| r.get(0)).map_err(|_| "Record not found".to_string())?;
        let p = self.abs(&relp)?;
        Ok(json!({"path": p.to_string_lossy(), "folder": p.parent().map(|x| x.to_string_lossy().to_string())}))
    }

    fn record_b64(&self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let (relp, kind): (String, String) = self.db()?.query_row("SELECT rel_path, kind FROM records WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|_| "Record not found".to_string())?;
        if kind == "folder" {
            return Err("This record is a folder".into());
        }
        let bytes = fs::read(self.abs(&relp)?).map_err(e)?;
        Ok(json!({"b64": B64.encode(bytes)}))
    }

    fn file_b64(&self, a: &Value) -> R<Value> {
        let p = PathBuf::from(s(a, "path")?);
        let meta = fs::metadata(&p).map_err(|x| format!("Cannot read {}: {x}", p.display()))?;
        if meta.len() > 80 * 1024 * 1024 {
            return Err("File is larger than 80 MB".into());
        }
        let bytes = fs::read(&p).map_err(e)?;
        Ok(json!({"b64": B64.encode(&bytes), "name": p.file_name().map(|x| x.to_string_lossy().to_string()), "size": bytes.len(), "sha256": vault::sha256_bytes(&bytes)}))
    }

    // ================= checklist =================
    fn task_na(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let reason = s(a, "reason")?;
        let t = query_one(self.db()?, "SELECT t.*, p.allow_na FROM tasks t LEFT JOIN programme p ON p.sim_id=t.sim_id AND p.code=t.code WHERE t.id=?1", &[&id])?.ok_or("Item not found")?;
        if vstr(&t, "status") != "open" {
            return Err("This item is already closed".into());
        }
        if t["allow_na"].as_i64() != Some(1) && !self.me()?.is_admin() {
            return Err("Only the Simulator Manager can mark this item Not Applicable".into());
        }
        self.db()?.execute("UPDATE tasks SET status='na', na_reason=?1, done_by=?2, done_on=?3, updated_at=?4 WHERE id=?5", params![reason, self.short_me(), ymd(dates::today()), dates::now_ts(), id]).map_err(e)?;
        self.log("task_not_applicable", "task", &id.to_string(), json!({"task": vstr(&t, "title"), "reason": reason}))?;
        Ok(json!({"ok": true}))
    }

    fn task_reopen(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let reason = s(a, "reason")?;
        let t = query_one(self.db()?, "SELECT * FROM tasks WHERE id=?1", &[&id])?.ok_or("Item not found")?;
        if vstr(&t, "status") == "open" {
            return Err("This item is already open".into());
        }
        let drop_f09 = a.get("drop_f09").and_then(|v| v.as_bool()).unwrap_or(true);
        self.tx(|app| {
            app.db()?.execute("UPDATE tasks SET status='open', record_id=NULL, done_on=NULL, done_by=NULL, na_reason=NULL, updated_at=?1 WHERE id=?2", params![dates::now_ts(), id]).map_err(e)?;
            app.log("task_reopened", "task", &id.to_string(), json!({"task": vstr(&t, "title"), "reason": reason, "was": vstr(&t, "status"), "record": t["record_id"]}))?;
            let mut voided = 0;
            if drop_f09 {
                let lines = query(app.db()?, "SELECT id, work FROM activities WHERE task_id=?1 AND void=0", &[&id])?;
                for l in lines {
                    let aid = l["id"].as_i64().unwrap_or(0);
                    app.db()?.execute("UPDATE activities SET void=1, void_reason=?1 WHERE id=?2", params![format!("Item reopened: {reason}"), aid]).map_err(e)?;
                    app.log("f09_line_voided", "activity", &aid.to_string(), json!({"work": vstr(&l, "work"), "reason": format!("Item reopened: {reason}")}))?;
                    voided += 1;
                }
            }
            Ok(json!({"ok": true, "f09_voided": voided}))
        })
    }

    /// Closes checklist items with a record that is already on file.
    fn task_link(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        let rid = i(a, "record_id")?;
        let r = query_one(self.db()?, "SELECT * FROM records WHERE id=?1 AND sim_id=?2 AND status<>'void'", &[&rid, &sim])?.ok_or("Record not found for this simulator")?;
        let date = vstr(&r, "activity_date");
        let ids = Self::ids(a, "task_ids");
        self.tx(|app| Ok(json!({"tasks_done": app.complete_tasks(&sim, &ids, Some(rid), &date, a.get("f09"))?})))
    }

    fn activities_list(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        let month = s(a, "month")?;
        Ok(json!(query(
            self.db()?,
            "SELECT * FROM activities WHERE sim_id=?1 AND substr(date,1,7)=?2 AND void=0 ORDER BY date, id",
            &[&sim, &month]
        )?))
    }

    fn activity_add(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let date = s(a, "date")?;
        parse(&date)?;
        let work = s(a, "work")?;
        let done_by = so(a, "done_by").unwrap_or_else(|| self.short_me());
        let comments = so(a, "comments").unwrap_or_else(|| self.setting("default_comment"));
        self.db()?
            .execute(
                "INSERT INTO activities(sim_id,date,work,done_by,comments,record_id,created_by,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                params![sim, date, work, done_by, comments, io(a, "record_id"), self.uname(), dates::now_ts()],
            )
            .map_err(e)?;
        let id = self.db()?.last_insert_rowid();
        self.log("f09_line_added", "activity", &id.to_string(), json!({"sim": sim, "date": date, "work": work, "done_by": done_by, "comments": comments}))?;
        Ok(json!({"id": id}))
    }

    fn activity_update(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let old = query_one(self.db()?, "SELECT * FROM activities WHERE id=?1 AND void=0", &[&id])?.ok_or("Line not found")?;
        let date = s(a, "date")?;
        parse(&date)?;
        let (work, done_by, comments) = (s(a, "work")?, so(a, "done_by").unwrap_or_default(), so(a, "comments").unwrap_or_default());
        self.db()?.execute("UPDATE activities SET date=?1, work=?2, done_by=?3, comments=?4 WHERE id=?5", params![date, work, done_by, comments, id]).map_err(e)?;
        self.log("f09_line_changed", "activity", &id.to_string(), json!({"before": old, "after": {"date": date, "work": work, "done_by": done_by, "comments": comments}}))?;
        Ok(json!({"ok": true}))
    }

    fn activity_void(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let reason = s(a, "reason")?;
        self.db()?.execute("UPDATE activities SET void=1, void_reason=?1 WHERE id=?2", params![reason, id]).map_err(e)?;
        self.log("f09_line_removed", "activity", &id.to_string(), json!({"reason": reason}))?;
        Ok(json!({"ok": true}))
    }

    fn month_overview(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        let month = s(a, "month")?;
        let (y, m) = parse_month(&month)?;
        let (first, last) = (ymd(first_of(y, m)), ymd(last_of(y, m)));
        let db = self.db()?;
        Ok(json!({
            "sim": query_one(db, "SELECT * FROM sims WHERE id=?1", &[&sim])?,
            "month": month, "month_name": month_name(&month),
            "tasks": self.tasks_for(&sim, &month)?,
            "activities": query(db, "SELECT * FROM activities WHERE sim_id=?1 AND substr(date,1,7)=?2 AND void=0 ORDER BY date, id", &[&sim, &month])?,
            "records": query(db, "SELECT * FROM records WHERE sim_id=?1 AND period=?2 AND status<>'void' ORDER BY activity_date, id", &[&sim, &month])?,
            "reliability": query_one(db, "SELECT * FROM reliability WHERE sim_id=?1 AND month=?2", &[&sim, &month])?,
            "defects": query(db, "SELECT * FROM defects WHERE sim_id=?1 AND (substr(raised_at,1,7)=?2 OR (substr(raised_at,1,10)<=?3 AND (status<>'C' OR COALESCE(closed_date,'')>=?4))) ORDER BY id", &[&sim, &month, &last, &first])?,
            "airac": query(db, "SELECT * FROM airac_updates WHERE sim_id=?1 AND substr(installed_on,1,7)=?2 ORDER BY installed_on", &[&sim, &month])?,
            "airac_cycles": airac_cycles_between(first_of(y, m), last_of(y, m)).into_iter().map(|(id, d)| json!({"cycle": id, "effective": ymd(d)})).collect::<Vec<_>>(),
            "forms": query(db, "SELECT * FROM records WHERE sim_id=?1 AND period=?2 AND kind='generated' AND status IN ('draft','e_signed') ORDER BY id DESC", &[&sim, &month])?,
        }))
    }

    // ================= defects =================
    fn defects_list(&self, a: &Value) -> R<Value> {
        let sim = so(a, "sim").unwrap_or_default();
        let status = so(a, "status").unwrap_or_else(|| "all".into());
        let rows = query(
            self.db()?,
            "SELECT d.*, (SELECT id FROM records r WHERE r.rtype='F08' AND r.linked_id=d.id AND r.status NOT IN ('void','superseded') AND r.kind='upload' ORDER BY id DESC LIMIT 1) AS signed_record
             FROM defects d WHERE (?1='' OR sim_id=?1) AND (?2='all' OR (?2='open' AND status IN ('O','D')) OR status=?2) ORDER BY substr(raised_at,1,10) DESC, created_at DESC, id DESC",
            &[&sim, &status],
        )?;
        Ok(json!(rows))
    }

    fn defect_get(&self, a: &Value) -> R<Value> {
        let id = s(a, "id")?;
        let d = query_one(self.db()?, "SELECT * FROM defects WHERE id=?1", &[&id])?.ok_or("Defect not found")?;
        let recs = query(self.db()?, "SELECT * FROM records WHERE linked_entity='defect' AND linked_id=?1 ORDER BY id", &[&id])?;
        let events = query(self.db()?, "SELECT seq,ts,user,action,detail FROM events WHERE entity='defect' AND entity_id=?1 ORDER BY seq", &[&id])?;
        Ok(json!({"defect": d, "records": recs, "events": events}))
    }

    fn defect_create(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let raised = s(a, "raised_at")?;
        let rd = parse(&raised)?;
        let severity = s(a, "severity")?;
        if !["S", "M", "m"].contains(&severity.as_str()) {
            return Err("Severity must be S (Severe), M (Moderate) or m (Minor)".into());
        }
        let impact = s(a, "impact")?;
        if !["G", "L", "N"].contains(&impact.as_str()) {
            return Err("Impact must be G (grounded), L (usable with limitation) or N (no impact)".into());
        }
        let desc = s(a, "description")?;
        let (qy, from, to) = self.qyear_of(&sim, rd)?;
        let prefix = self.defect_prefix(&sim)?;
        self.tx(|app| {
            // Each simulator numbers its own defects, restarting at 001 each qualification year.
            // Earlier defects (old D-YYYY-NNN IDs) keep their IDs and count towards the sequence.
            let n: i64 = app
                .db()?
                .query_row(
                    "SELECT COUNT(*) FROM defects WHERE sim_id=?1 AND substr(raised_at,1,10)>=?2 AND substr(raised_at,1,10)<=?3",
                    params![sim, ymd(from), ymd(to)],
                    |r| r.get(0),
                )
                .map_err(e)?;
            let mut seq = n + 1;
            let mut id = format!("{prefix}-{qy}-{seq:03}");
            while app.db()?.query_row("SELECT COUNT(*) FROM defects WHERE id=?1", [&id], |r| r.get::<_, i64>(0)).map_err(e)? > 0 {
                seq += 1;
                id = format!("{prefix}-{qy}-{seq:03}");
            }
            let year = qy;
            app.db()?
                .execute(
                    "INSERT INTO defects(id,year,seq,sim_id,raised_at,reported_by,source,severity,description,system,impact,caam_required,status,created_by,created_at,updated_at)
                     VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,'O',?13,?14,?14)",
                    params![id, year, seq, sim, raised, s(a, "reported_by")?, so(a, "source"), severity, desc, so(a, "system"), impact, bo(a, "caam_required") as i64, app.uname(), dates::now_ts()],
                )
                .map_err(e)?;
            app.log("defect_opened", "defect", &id, a.clone())?;
            Ok(json!({"id": id}))
        })
    }

    fn defect_update(&mut self, a: &Value) -> R<Value> {
        let id = s(a, "id")?;
        let d = query_one(self.db()?, "SELECT * FROM defects WHERE id=?1", &[&id])?.ok_or("Defect not found")?;
        if vstr(&d, "status") == "C" {
            return Err("This defect is closed. Closed defect records cannot be changed; raise a new defect if the fault returns.".into());
        }
        let f = a.get("fields").and_then(|v| v.as_object()).ok_or("Missing fields")?.clone();
        const ALLOWED: &[&str] = &[
            "reported_by", "source", "severity", "description", "system", "impact", "caam_required", "caam_ref", "caam_date", "corrective", "parts", "performed_by", "action_at",
            "ccs_required", "ccs_ref", "downtime_h", "deferral_reason", "deferral_caam_ref", "back_in_service", "released", "release_reason", "released_by",
        ];
        let mut merged = d.clone();
        for (k, v) in &f {
            if !ALLOWED.contains(&k.as_str()) {
                return Err(format!("Field cannot be changed: {k}"));
            }
            merged[k] = v.clone();
        }
        let new_status = so(a, "status").unwrap_or_else(|| vstr(&d, "status"));
        if !["O", "C", "D"].contains(&new_status.as_str()) {
            return Err("Status must be O, C or D".into());
        }
        let truthy = |k: &str| matches!(&merged[k], Value::Bool(true)) || merged[k].as_i64() == Some(1);
        if truthy("caam_required") && new_status != "O" && (vstr(&merged, "caam_ref").is_empty() || vstr(&merged, "caam_date").is_empty()) {
            return Err("CAAM notification is required for this defect. Record the Notification Ref. and Date before closing or deferring it [CAD 1003 para 2.3].".into());
        }
        if new_status == "C" {
            for (k, label) in [("corrective", "Corrective action taken"), ("performed_by", "Performed by"), ("action_at", "Date / time of action"), ("back_in_service", "Date back to serviceable"), ("released_by", "Released by")] {
                if vstr(&merged, k).trim().is_empty() {
                    return Err(format!("To close the defect, fill in: {label}"));
                }
            }
            if merged["downtime_h"].is_null() || vstr(&merged, "downtime_h").is_empty() {
                return Err("To close the defect, enter the downtime hours (0 if none)".into());
            }
            if truthy("ccs_required") && vstr(&merged, "ccs_ref").is_empty() {
                return Err("This fix changes the FSTD configuration. Enter the F05 CCS reference before closing [CAD 1003 para 2.3].".into());
            }
            parse(&vstr(&merged, "back_in_service"))?;
        }
        self.check_defect_times(&merged)?;
        if new_status == "D" && vstr(&merged, "deferral_reason").trim().is_empty() {
            return Err("Give the deferral reason".into());
        }
        self.tx(|app| {
            for (k, v) in &f {
                let val: rusqlite::types::Value = match v {
                    Value::Bool(b) => (*b as i64).into(),
                    Value::Number(n) => n.as_f64().map(|x| if k == "downtime_h" { rusqlite::types::Value::Real(x) } else { rusqlite::types::Value::Integer(x as i64) }).unwrap_or(rusqlite::types::Value::Null),
                    Value::Null => rusqlite::types::Value::Null,
                    _ => {
                        let t = v.as_str().unwrap_or("").to_string();
                        if k == "downtime_h" {
                            t.trim().parse::<f64>().map(rusqlite::types::Value::Real).map_err(|_| "Downtime hours must be a number".to_string())?
                        } else {
                            t.into()
                        }
                    }
                };
                app.db()?.execute(&format!("UPDATE defects SET {k}=?1 WHERE id=?2"), params![val, id]).map_err(e)?;
            }
            let closed = if new_status == "C" { Some(vstr(&merged, "back_in_service").get(0..10).unwrap_or("").to_string()) } else { None };
            app.db()?.execute("UPDATE defects SET status=?1, closed_date=?2, updated_at=?3 WHERE id=?4", params![new_status, closed, dates::now_ts(), id]).map_err(e)?;
            app.log(if new_status == "C" { "defect_closed" } else if new_status == "D" { "defect_deferred" } else { "defect_updated" }, "defect", &id, json!({"fields": f, "status": new_status}))?;
            if new_status == "C" {
                let corrective: String = vstr(&merged, "corrective").chars().take(60).collect();
                let line = json!({"work": format!("Defect {id} rectified - {corrective}"), "comments": "Closed, released to training", "done_by": app.short_me()});
                let sim = vstr(&d, "sim_id");
                app.complete_tasks(&sim, &[], None, closed.as_deref().unwrap(), Some(&line))?;
            }
            Ok(json!({"ok": true, "status": new_status}))
        })
    }

    /// Corrects a defect's entries so they match the signed paper F08, open or closed.
    /// Needs a reason; the before/after values go into the audit trail. The ID stays.
    fn defect_correct(&mut self, a: &Value) -> R<Value> {
        let id = s(a, "id")?;
        let reason = s(a, "reason")?.trim().to_string();
        if reason.len() < 5 {
            return Err("Give the reason for the correction".into());
        }
        let d = query_one(self.db()?, "SELECT * FROM defects WHERE id=?1", &[&id])?.ok_or("Defect not found")?;
        let f = a.get("fields").and_then(|v| v.as_object()).ok_or("Missing fields")?.clone();
        const ALLOWED: &[&str] = &[
            "raised_at", "reported_by", "source", "severity", "description", "system", "impact", "caam_required", "caam_ref", "caam_date",
            "corrective", "parts", "performed_by", "action_at", "ccs_required", "ccs_ref", "downtime_h", "back_in_service", "released", "release_reason", "released_by",
        ];
        let mut merged = d.clone();
        let mut before = serde_json::Map::new();
        let mut after = serde_json::Map::new();
        for (k, v) in &f {
            if !ALLOWED.contains(&k.as_str()) {
                return Err(format!("Field cannot be corrected: {k}"));
            }
            let old = &d[k.as_str()];
            let same = old == v || (old.is_null() && v.as_str() == Some("")) || (old.as_f64().is_some() && v.as_f64() == old.as_f64()) || (old.as_i64().is_some() && (v.as_bool().map(|b| b as i64) == old.as_i64()));
            if !same {
                before.insert(k.clone(), old.clone());
                after.insert(k.clone(), v.clone());
            }
            merged[k] = v.clone();
        }
        if after.is_empty() {
            return Err("Nothing was changed".into());
        }
        if !["S", "M", "m"].contains(&vstr(&merged, "severity").as_str()) {
            return Err("Severity must be S, M or m".into());
        }
        if !["G", "L", "N"].contains(&vstr(&merged, "impact").as_str()) {
            return Err("Impact must be G, L or N".into());
        }
        let raised = vstr(&merged, "raised_at");
        let rd = parse(raised.get(0..10).unwrap_or(""))?;
        let sim = vstr(&d, "sim_id");
        let (qy, _, _) = self.qyear_of(&sim, rd)?;
        if d["year"].as_i64() != Some(qy as i64) {
            return Err(format!("{id} belongs to qualification year {}/{:02}. A date in another qualification year needs a new defect.", d["year"].as_i64().unwrap_or(0), (d["year"].as_i64().unwrap_or(0) + 1) % 100));
        }
        self.check_defect_times(&merged)?;
        if vstr(&d, "status") == "C" {
            for (k, label) in [("corrective", "Corrective action taken"), ("performed_by", "Performed by"), ("action_at", "Date / time of action"), ("back_in_service", "Date back to serviceable"), ("released_by", "Released by")] {
                if vstr(&merged, k).trim().is_empty() {
                    return Err(format!("A closed defect needs: {label}"));
                }
            }
        }
        self.tx(|app| {
            for (k, v) in &after {
                let val: rusqlite::types::Value = match v {
                    Value::Bool(b) => (*b as i64).into(),
                    Value::Number(n) => {
                        if k == "downtime_h" {
                            rusqlite::types::Value::Real(n.as_f64().unwrap_or(0.0))
                        } else {
                            rusqlite::types::Value::Integer(n.as_f64().unwrap_or(0.0) as i64)
                        }
                    }
                    Value::Null => rusqlite::types::Value::Null,
                    _ => {
                        let t = v.as_str().unwrap_or("").to_string();
                        if k == "downtime_h" {
                            if t.trim().is_empty() {
                                rusqlite::types::Value::Null
                            } else {
                                t.trim().parse::<f64>().map(rusqlite::types::Value::Real).map_err(|_| "Downtime must be a number".to_string())?
                            }
                        } else if t.is_empty() {
                            rusqlite::types::Value::Null
                        } else {
                            t.into()
                        }
                    }
                };
                app.db()?.execute(&format!("UPDATE defects SET {k}=?1 WHERE id=?2"), params![val, id]).map_err(e)?;
            }
            if vstr(&d, "status") == "C" {
                let closed = vstr(&merged, "back_in_service").get(0..10).unwrap_or("").to_string();
                app.db()?.execute("UPDATE defects SET closed_date=?1 WHERE id=?2", params![closed, id]).map_err(e)?;
            }
            app.db()?.execute("UPDATE defects SET year=?1, updated_at=?2 WHERE id=?3", params![qy, dates::now_ts(), id]).map_err(e)?;
            app.log("defect_corrected", "defect", &id, json!({"reason": reason, "before": before, "after": after}))?;
            Ok(json!({"ok": true, "changed": after.keys().collect::<Vec<_>>()}))
        })
    }

    /// Times on a defect must run in order: raised, then action, then back in service.
    fn check_defect_times(&self, d: &Value) -> R<()> {
        let t = |k: &str| {
            let v = vstr(d, k);
            if v.len() >= 16 { v[0..16].to_string() } else if v.len() >= 10 { format!("{}T00:00", &v[0..10]) } else { String::new() }
        };
        let (raised, action, back) = (t("raised_at"), t("action_at"), t("back_in_service"));
        let show = |x: &str| format!("{}/{}/{} {}", &x[8..10], &x[5..7], &x[0..4], &x[11..16]);
        if !action.is_empty() && !raised.is_empty() && action < raised {
            return Err(format!("The action time ({}) is before the defect was raised ({}). Check the raised date and time (AM/PM).", show(&action), show(&raised)));
        }
        if !back.is_empty() && !raised.is_empty() && back < raised {
            return Err(format!("Back to serviceable ({}) is before the defect was raised ({}). Check the dates and times (AM/PM).", show(&back), show(&raised)));
        }
        if !back.is_empty() && !action.is_empty() && back < action {
            return Err(format!("Back to serviceable ({}) is before the action time ({}).", show(&back), show(&action)));
        }
        Ok(())
    }

    /// Qualification year that contains `d` for one simulator: (start year, first day, last day).
    /// With the year starting 1 June, 2026 = 01 Jun 2026 to 31 May 2027.
    pub fn qyear_of(&self, sim: &str, d: NaiveDate) -> R<(i32, NaiveDate, NaiveDate)> {
        let qys: String = self
            .db()?
            .query_row("SELECT COALESCE(NULLIF(qyear_start,''),'01-01') FROM sims WHERE id=?1", [sim], |r| r.get(0))
            .optional()
            .map_err(e)?
            .ok_or("Unknown simulator")?;
        let mut it = qys.split('-').filter_map(|x| x.trim().parse::<u32>().ok());
        let (m, dd) = (it.next().unwrap_or(1).clamp(1, 12), it.next().unwrap_or(1).clamp(1, 28));
        let start_in = |y: i32| NaiveDate::from_ymd_opt(y, m, dd).unwrap();
        let y = if d >= start_in(d.year()) { d.year() } else { d.year() - 1 };
        Ok((y, start_in(y), start_in(y + 1).pred_opt().unwrap()))
    }

    pub fn defect_prefix_pub(&self, sim: &str) -> R<String> {
        self.defect_prefix(sim)
    }

    /// The simulator's defect ID prefix: its short name (MEP, SEP, ...).
    fn defect_prefix(&self, sim: &str) -> R<String> {
        let short: String = self.db()?.query_row("SELECT COALESCE(short,'') FROM sims WHERE id=?1", [sim], |r| r.get(0)).map_err(e)?;
        let p: String = short.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase();
        Ok(if p.is_empty() { "D".into() } else { p })
    }

    /// Data for one simulator's F08A Master Defect Register for one qualification year.
    /// It lists every defect raised in that year, plus any raised earlier that was still open
    /// when the year began, with status as at today (or the year end, for a past year).
    fn defect_register(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let today = dates::today();
        let qy = match (io(a, "year"), so(a, "date")) {
            (Some(y), _) => y as i32,
            (None, Some(d)) => self.qyear_of(&sim, parse(d.get(0..10).unwrap_or(&d))?)?.0,
            _ => self.qyear_of(&sim, today)?.0,
        };
        let (_, first_day, _) = self.qyear_of(&sim, NaiveDate::from_ymd_opt(qy, 12, 31).unwrap_or(today))?;
        let (qy, from, to) = self.qyear_of(&sim, first_day)?;
        let (from_s, to_s) = (ymd(from), ymd(to));
        let as_at = if today < to { today } else { to };
        let as_at_s = ymd(as_at);
        let mut rows = query(
            self.db()?,
            "SELECT * FROM defects WHERE sim_id=?1 AND substr(raised_at,1,10)<=?3
               AND (substr(raised_at,1,10)>=?2 OR status<>'C' OR COALESCE(closed_date,'')>=?2)
             ORDER BY substr(raised_at,1,10), created_at, id",
            &[&sim, &from_s, &as_at_s],
        )?;
        for d in rows.iter_mut() {
            let cd = vstr(d, "closed_date");
            if vstr(d, "status") == "C" && (cd.is_empty() || cd.as_str() > as_at_s.as_str()) {
                d["status"] = json!("O");
                d["closed_date"] = Value::Null;
            }
            d["carried_in"] = json!(vstr(d, "raised_at").get(0..10).unwrap_or("") < from_s.as_str());
        }
        let in_year = |v: &str| !v.is_empty() && v >= from_s.as_str() && v <= as_at_s.as_str();
        let opened = rows.iter().filter(|d| in_year(vstr(d, "raised_at").get(0..10).unwrap_or(""))).count();
        let closed = rows.iter().filter(|d| in_year(&vstr(d, "closed_date"))).count();
        let open_now = rows.iter().filter(|d| vstr(d, "status") != "C").count();
        let carried_in = rows.iter().filter(|d| d["carried_in"] == json!(true)).count();
        // Downtime of every defect on this year's register that was raised or closed in the year
        let downtime: f64 = rows
            .iter()
            .filter(|d| in_year(vstr(d, "raised_at").get(0..10).unwrap_or("")) || in_year(&vstr(d, "closed_date")))
            .filter_map(|d| d["downtime_h"].as_f64())
            .sum::<f64>()
            + 0.0;
        let caam = rows.iter().filter(|d| d["caam_required"].as_i64() == Some(1) && in_year(vstr(d, "raised_at").get(0..10).unwrap_or(""))).count();
        let label = format!("{qy}/{:02}", (qy + 1) % 100);
        Ok(json!({
            "year": qy, "label": label, "from": from_s, "to": to_s, "as_at": as_at_s,
            "period": format!("{}-{:02}", from.year(), from.month()),
            "prefix": self.defect_prefix(&sim)?,
            "defects": rows,
            "summary": {"opened": opened, "closed": closed, "carried": open_now, "carried_in": carried_in, "downtime_h": downtime, "caam": caam}
        }))
    }

    // ================= reliability =================
    fn reliability_get(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        let month = s(a, "month")?;
        parse_month(&month)?;
        let row = query_one(self.db()?, "SELECT * FROM reliability WHERE sim_id=?1 AND month=?2", &[&sim, &month])?;
        let defects = query(self.db()?, "SELECT id, description, downtime_h, status, impact FROM defects WHERE sim_id=?1 AND (substr(raised_at,1,7)=?2 OR substr(COALESCE(closed_date,''),1,7)=?2)", &[&sim, &month])?;
        let downtime: f64 = defects.iter().filter_map(|d| d["downtime_h"].as_f64()).sum();
        let qtg = query(self.db()?, "SELECT id, title, activity_date, notes FROM records WHERE sim_id=?1 AND period=?2 AND rtype='QTG' AND status<>'void'", &[&sim, &month])?;
        let flog = query(self.db()?, "SELECT id, title, orig_name, activity_date FROM records WHERE sim_id=?1 AND period=?2 AND rtype='FLOG' AND status<>'void' ORDER BY id DESC", &[&sim, &month])?;
        Ok(json!({"saved": row, "defects": defects, "defect_downtime_h": downtime, "qtg": qtg, "flight_logger": flog}))
    }

    fn reliability_save(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let month = s(a, "month")?;
        parse_month(&month)?;
        let sched = fo(a, "scheduled_h").ok_or("Scheduled hours are required")?;
        let actual = fo(a, "actual_h").ok_or("Actual hours are required")?;
        let down = fo(a, "downtime_h").unwrap_or(0.0);
        let maint = fo(a, "maint_h").unwrap_or(0.0);
        let sessions = io(a, "sessions").unwrap_or(0);
        let lost = io(a, "sessions_lost").unwrap_or(0);
        if sched < 0.0 || actual < 0.0 || down < 0.0 || maint < 0.0 || sessions < 0 || lost < 0 {
            return Err("Hours and sessions cannot be negative".into());
        }
        if lost > sessions {
            return Err("Sessions lost cannot be more than scheduled sessions".into());
        }
        if down > sched && sched > 0.0 {
            return Err("Downtime cannot be more than scheduled hours".into());
        }
        let sessions_json = a.get("sessions_list").map(|v| v.to_string());
        self.db()?
            .execute(
                "INSERT OR REPLACE INTO reliability(sim_id,month,scheduled_h,actual_h,downtime_h,maint_h,sessions,sessions_lost,remarks,source_record,sessions_json,updated_by,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
                params![sim, month, sched, actual, down, maint, sessions, lost, so(a, "remarks"), io(a, "source_record"), sessions_json, self.uname(), dates::now_ts()],
            )
            .map_err(e)?;
        // Keep the simulator hours log in step with the F07
        self.db()?
            .execute(
                "INSERT OR REPLACE INTO sim_hours(sim_id,month,hours,sessions,source,record_id,sessions_json,updated_by,updated_at) VALUES(?1,?2,?3,?4,'F07',?5,?6,?7,?8)",
                params![sim, month, actual, sessions, io(a, "source_record"), a.get("sessions_list").map(|v| v.to_string()), self.uname(), dates::now_ts()],
            )
            .map_err(e)?;
        let ta = if sched > 0.0 { (sched - down) / sched * 100.0 } else { 0.0 };
        self.log("reliability_saved", "reliability", &format!("{sim}/{month}"), json!({"scheduled": hours_fmt(sched), "actual": hours_fmt(actual), "downtime": hours_fmt(down), "maintenance": hours_fmt(maint), "sessions": sessions, "lost": lost, "technical_availability": format!("{ta:.1}")}))?;
        Ok(json!({"ok": true}))
    }

    fn reliability_history(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        Ok(json!(query(self.db()?, "SELECT * FROM reliability WHERE sim_id=?1 ORDER BY month DESC LIMIT 24", &[&sim])?))
    }

    // ================= AIRAC =================
    fn airac_info(&self) -> R<Value> {
        let t = dates::today();
        let cur = airac_effective_on(t);
        let next = airac_cycles_between(t + chrono::Duration::days(1), t + chrono::Duration::days(200));
        let by_sim = query(
            self.db()?,
            "SELECT s.id AS sim_id, (SELECT cycle FROM airac_updates a WHERE a.sim_id=s.id ORDER BY effective DESC LIMIT 1) AS last_cycle,
                    (SELECT installed_on FROM airac_updates a WHERE a.sim_id=s.id ORDER BY effective DESC LIMIT 1) AS last_installed
             FROM sims s WHERE s.active=1 ORDER BY sort",
            &[],
        )?;
        let history = query(self.db()?, "SELECT * FROM airac_updates ORDER BY effective DESC, sim_id LIMIT 60", &[])?;
        // Every cycle that can be recorded: from the checklist start (or 1 Jan 2026) to the next one.
        // From the cycle in force when the checklist started (June 2026 -> 2605, then 2606...)
        let from = parse(&format!("{}-01", self.setting("programme_start"))).map(airac_effective_on).unwrap_or_else(|_| first_of(2026, 1));
        let mut all: Vec<Value> = airac_cycles_between(from, t + chrono::Duration::days(28)).into_iter().map(|(id, d)| json!({"cycle": id, "effective": ymd(d)})).collect();
        all.reverse();
        Ok(json!({
            "programme_start": self.setting("programme_start"),
            "cycles": all,
            "current": {"cycle": airac_id(cur), "effective": ymd(cur)},
            "upcoming": next.into_iter().take(6).map(|(id, d)| json!({"cycle": id, "effective": ymd(d)})).collect::<Vec<_>>(),
            "by_sim": by_sim, "history": history,
        }))
    }

    fn airac_record(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let cycle = s(a, "cycle")?;
        let eff = airac_by_id(&cycle).ok_or_else(|| format!("{cycle} is not a valid AIRAC cycle"))?;
        let installed = s(a, "installed_on")?;
        let d = parse(&installed)?;
        if d > dates::today() {
            return Err("Install date is in the future".into());
        }
        let mut task_ids = Self::ids(a, "task_ids");
        if task_ids.is_empty() {
            // Close the checklist item for this very cycle, however long ago it was due
            self.ensure_tasks(&sim, &month_key(eff))?;
            if let Some(t) = query_one(self.db()?, "SELECT id FROM tasks WHERE sim_id=?1 AND code='AIRAC' AND period_key=?2 AND status='open'", &[&sim, &cycle])? {
                task_ids.push(t["id"].as_i64().unwrap_or(0));
            }
        }
        self.tx(|app| {
            let mut rid = None;
            if let Some(p) = so(a, "path") {
                let nr = NewRec {
                    sim: Some(sim.clone()),
                    rtype: "AIRAC".into(),
                    form_ref: "AIRAC".into(),
                    title: format!("AIRAC cycle {cycle} update evidence"),
                    date: installed.clone(),
                    period: month_key(d),
                    kind: "upload",
                    status: "official",
                    signed_of: None,
                    supersedes: None,
                    linked_entity: Some("airac".into()),
                    linked_id: Some(cycle.clone()),
                    notes: so(a, "notes"),
                    orig_name: Path::new(&p).file_name().map(|x| x.to_string_lossy().to_string()),
                    subfolder: None,
                    root_folder: None,
                };
                rid = Some(app.file_from_path(&nr, Path::new(&p))?);
            }
            app.db()?
                .execute(
                    "INSERT INTO airac_updates(sim_id,cycle,effective,installed_on,notes,record_id,created_by,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                    params![sim, cycle, ymd(eff), installed, so(a, "notes"), rid, app.uname(), dates::now_ts()],
                )
                .map_err(|x| if x.to_string().contains("UNIQUE") { format!("AIRAC {cycle} is already recorded for {sim}") } else { x.to_string() })?;
            app.log("airac_installed", "airac", &format!("{sim}/{cycle}"), json!({"sim": sim, "cycle": cycle, "effective": ymd(eff), "installed_on": installed, "record": rid}))?;
            let done = app.complete_tasks(&sim, &task_ids, rid, &installed, a.get("f09"))?;
            Ok(json!({"ok": true, "record_id": rid, "tasks_done": done}))
        })
    }

    // ================= documents =================
    fn docs_list(&self, a: &Value) -> R<Value> {
        let cat = so(a, "category").unwrap_or_default();
        let st = so(a, "status").unwrap_or_default();
        let removed = if bo(a, "include_removed") { "1" } else { "0" }.to_string();
        Ok(json!(query(
            self.db()?,
            "SELECT d.*, r.rel_path, r.sha256, r.size, r.orig_name, r.void_reason AS removed_reason FROM documents d LEFT JOIN records r ON r.id=d.record_id
             WHERE (?1='' OR d.category=?1) AND (?2='' OR d.status=?2) AND (?3='1' OR d.status<>'removed') ORDER BY COALESCE(d.grp, ''), d.category, d.doc_no, d.title, d.id DESC",
            &[&cat, &st, &removed]
        )?))
    }

    fn doc_add(&mut self, a: &Value) -> R<Value> {
        let cat = s(a, "category")?;
        if !catalog::DOC_CATEGORIES.iter().any(|(c, _)| *c == cat) {
            return Err("Unknown document category".into());
        }
        let title = s(a, "title")?;
        let applies = so(a, "applies_to").unwrap_or_else(|| "ALL".into());
        if applies != "ALL" {
            self.sim_exists(&applies)?;
        }
        let status = so(a, "status").unwrap_or_else(|| "current".into());
        if !["current", "draft", "awaiting_caam", "superseded", "withdrawn"].contains(&status.as_str()) {
            return Err("Unknown document status".into());
        }
        for k in ["effective", "review_due"] {
            if let Some(v) = so(a, k) {
                parse(&v)?;
            }
        }
        let src = PathBuf::from(s(a, "path")?);
        if !src.is_file() {
            return Err(format!("File not found: {}", src.display()));
        }
        // The same file filed twice for the same simulator is almost always a slip.
        if !bo(a, "allow_duplicate") {
            let (sha0, _) = vault::sha256_file(&src)?;
            let rid = io(a, "replace_id").unwrap_or(-1);
            let dup = query_one(
                self.db()?,
                "SELECT d.id, d.title, d.applies_to FROM documents d JOIN records r ON r.id=d.record_id WHERE r.sha256=?1 AND d.applies_to=?2 AND d.status<>'removed' AND d.id<>?3 LIMIT 1",
                &[&sha0, &applies, &rid],
            )?;
            if let Some(d) = dup {
                if bo(a, "skip_duplicate") {
                    return Ok(json!({"skipped": true, "existing": d["id"], "why": format!("same file already filed as {}", vstr(&d, "title"))}));
                }
                return Err(format!("This file is already in the library as \"{}\" ({}). Use Correct / remove on that entry, or add a new revision.", vstr(&d, "title"), if vstr(&d, "applies_to") == "ALL" { "whole department".to_string() } else { vstr(&d, "applies_to") }));
            }
        }
        if bo(a, "skip_duplicate") && cat == "FORM" {
            let dn = so(a, "doc_no").unwrap_or_default();
            if !dn.is_empty() {
                if let Some(d) = query_one(self.db()?, "SELECT id, title FROM documents WHERE category='FORM' AND doc_no=?1 AND status='current' LIMIT 1", &[&dn])? {
                    return Ok(json!({"skipped": true, "existing": d["id"], "why": format!("{dn} master already current")}));
                }
            }
        }
        let date = so(a, "effective").unwrap_or_else(|| ymd(dates::today()));
        let dir = if applies != "ALL" && cat == "CERT" {
            self.sim_dir(&applies)?.join("01_Certificates")
        } else if applies != "ALL" && ["TPM", "MQTG", "MANUAL"].contains(&cat.as_str()) {
            self.sim_dir(&applies)?.join("07_Manuals_TPM")
        } else {
            self.dept()?.join("01_Organisation").join(catalog::doc_folder(&cat))
        };
        let supersede = io(a, "supersede_id");
        let replace = io(a, "replace_id");
        let replace_reason = so(a, "replace_reason").unwrap_or_default();
        if let Some(old) = replace {
            if replace_reason.trim().len() < 5 {
                return Err("Say why the file is being replaced (at least a few words)".into());
            }
            let d = query_one(self.db()?, "SELECT status FROM documents WHERE id=?1", &[&old])?.ok_or("Document to replace not found")?;
            if vstr(&d, "status") == "removed" {
                return Err("That document was already removed".into());
            }
        }
        self.tx(|app| {
            let id = app.next_record_id()?;
            let doc_no = so(a, "doc_no").unwrap_or_default();
            let stem = format!(
                "{}{}{}_{}_R{:06}",
                vault::slug(if doc_no.is_empty() { &title } else { &doc_no }, 40),
                so(a, "issue").map(|x| format!("_Iss{}", vault::slug(&x, 6))).unwrap_or_default(),
                so(a, "revision").map(|x| format!("_Rev{}", vault::slug(&x, 6))).unwrap_or_default(),
                vault::slug(&title, 40),
                id
            );
            let dest = vault::unique_name(&dir, &stem, &vault::ext_of(&src));
            let (sha, size) = vault::seal_copy(&src, &dest)?;
            app.track(&dest);
            let relp = app.rel(&dest)?;
            let nr = NewRec {
                sim: if applies == "ALL" { None } else { Some(applies.clone()) },
                rtype: "DOC".into(),
                form_ref: doc_no.clone(),
                title: title.clone(),
                date: date.clone(),
                period: date.get(0..7).unwrap_or("").to_string(),
                kind: "upload",
                status: "official",
                signed_of: None,
                supersedes: None,
                linked_entity: Some("document".into()),
                linked_id: None,
                notes: so(a, "notes"),
                orig_name: src.file_name().map(|x| x.to_string_lossy().to_string()),
                subfolder: None,
                root_folder: None,
            };
            if let Err(x) = app.insert_record(&nr, id, &relp, &sha, size) {
                vault::discard(&dest);
                return Err(x);
            }
            app.db()?
                .execute(
                    "INSERT INTO documents(category,doc_no,title,issue,revision,effective,review_due,applies_to,status,record_id,notes,created_by,created_at,grp) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                    params![cat, doc_no, title, so(a, "issue"), so(a, "revision"), so(a, "effective"), so(a, "review_due"), applies, status, id, so(a, "notes"), app.uname(), dates::now_ts(), so(a, "grp")],
                )
                .map_err(e)?;
            let did = app.db()?.last_insert_rowid();
            app.log("document_added", "document", &did.to_string(), json!({"category": cat, "group": so(a, "grp"), "doc_no": doc_no, "title": title, "issue": so(a, "issue"), "revision": so(a, "revision"), "status": status, "record": id, "sha256": sha}))?;
            if let Some(old) = supersede {
                app.db()?.execute("UPDATE documents SET status='superseded', superseded_by=?1 WHERE id=?2", params![did, old]).map_err(e)?;
                app.log("document_superseded", "document", &old.to_string(), json!({"by": did}))?;
            }
            if let Some(old) = replace {
                // The new upload takes the wrong one's place, including its place in the revision history.
                app.db()?.execute("UPDATE documents SET superseded_by=?1 WHERE superseded_by=?2", params![did, old]).map_err(e)?;
                app.remove_doc_in_tx(old, &replace_reason, Some(did))?;
            }
            Ok(json!({"id": did, "record_id": id}))
        })
    }

    fn doc_set_status(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let status = s(a, "status")?;
        if !["current", "draft", "awaiting_caam", "superseded", "withdrawn"].contains(&status.as_str()) {
            return Err("Unknown document status".into());
        }
        let d = query_one(self.db()?, "SELECT status FROM documents WHERE id=?1", &[&id])?.ok_or("Document not found")?;
        if vstr(&d, "status") == "removed" {
            return Err("This document was removed; upload it again if it is needed".into());
        }
        self.db()?.execute("UPDATE documents SET status=?1 WHERE id=?2", params![status, id]).map_err(e)?;
        self.log("document_status_changed", "document", &id.to_string(), json!({"status": status, "note": so(a, "note")}))?;
        Ok(json!({"ok": true}))
    }

    /// Files a list of documents from a CSV (path, category, title, doc_no, issue, revision,
    /// effective, review_due, applies_to, status, notes). Paths may be relative to the CSV.
    /// With check=true nothing is filed; each row is only checked.
    fn doc_import(&mut self, a: &Value) -> R<Value> {
        let list = PathBuf::from(s(a, "path")?);
        let text = fs::read_to_string(&list).map_err(|x| format!("Cannot read {}: {x}", list.display()))?;
        let rows = parse_csv(text.trim_start_matches('\u{feff}'));
        let mut it = rows.into_iter();
        let head: Vec<String> = it.next().ok_or("The list is empty")?.into_iter().map(|h| h.trim().to_lowercase()).collect();
        let col = |n: &str| head.iter().position(|h| h == n);
        for need in ["path", "category", "title"] {
            if col(need).is_none() {
                return Err(format!("The list needs a \"{need}\" column"));
            }
        }
        let base = list.parent().map(|p| p.to_path_buf()).unwrap_or_default();
        let check = bo(a, "check");
        let mut out = vec![];
        for (n, r) in it.enumerate() {
            if r.iter().all(|c| c.trim().is_empty()) {
                continue;
            }
            let get = |k: &str| col(k).and_then(|i| r.get(i)).map(|v| v.trim().to_string()).unwrap_or_default();
            let mut p = PathBuf::from(get("path").replace('\\', std::path::MAIN_SEPARATOR_STR).replace('/', std::path::MAIN_SEPARATOR_STR));
            if p.is_relative() {
                p = base.join(p);
            }
            let mut args = serde_json::Map::new();
            for k in ["category", "title", "doc_no", "issue", "revision", "effective", "review_due", "applies_to", "status", "notes"] {
                let v = get(k);
                if !v.is_empty() {
                    args.insert(k.into(), json!(v));
                }
            }
            args.insert("path".into(), json!(p.to_string_lossy()));
            args.insert("skip_duplicate".into(), json!(true));
            let title = get("title");
            let res = if !p.is_file() {
                json!({"row": n + 2, "title": title, "result": "error", "detail": format!("File not found: {}", p.display())})
            } else if check {
                json!({"row": n + 2, "title": title, "category": get("category"), "applies_to": get("applies_to"), "file": p.file_name().map(|x| x.to_string_lossy().to_string()), "result": "ready"})
            } else {
                match self.doc_add(&Value::Object(args)) {
                    Ok(v) if v["skipped"] == true => json!({"row": n + 2, "title": title, "result": "skipped", "detail": v["why"]}),
                    Ok(v) => json!({"row": n + 2, "title": title, "result": "added", "id": v["id"]}),
                    Err(x) => json!({"row": n + 2, "title": title, "result": "error", "detail": x}),
                }
            };
            out.push(res);
        }
        if !check {
            let added = out.iter().filter(|r| r["result"] == "added").count();
            self.log("documents_imported", "document", "", json!({"list": list.to_string_lossy(), "added": added, "rows": out.len()}))?;
        }
        Ok(json!({"rows": out}))
    }

    /// Corrects the details of a document entry (typing mistakes). The filed file is not touched.
    fn doc_edit(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let old = query_one(self.db()?, "SELECT * FROM documents WHERE id=?1", &[&id])?.ok_or("Document not found")?;
        if vstr(&old, "status") == "removed" {
            return Err("This document was removed; it cannot be edited".into());
        }
        let reason = s(a, "reason")?;
        if reason.trim().len() < 3 {
            return Err("Say what you are correcting".into());
        }
        let title = s(a, "title")?;
        let applies = so(a, "applies_to").unwrap_or_else(|| vstr(&old, "applies_to"));
        if applies != "ALL" {
            self.sim_exists(&applies)?;
        }
        for k in ["effective", "review_due"] {
            if let Some(v) = so(a, k) {
                parse(&v)?;
            }
        }
        let fields = ["doc_no", "title", "issue", "revision", "effective", "review_due", "notes", "grp"];
        let mut changes = serde_json::Map::new();
        for k in fields {
            let nv = so(a, k).unwrap_or_default();
            let ov = vstr(&old, k);
            if nv != ov {
                changes.insert(k.into(), json!({"from": ov, "to": nv}));
            }
        }
        if applies != vstr(&old, "applies_to") {
            changes.insert("applies_to".into(), json!({"from": vstr(&old, "applies_to"), "to": applies}));
        }
        if changes.is_empty() {
            return Err("Nothing was changed".into());
        }
        self.tx(|app| {
            app.db()?
                .execute(
                    "UPDATE documents SET doc_no=?1, title=?2, issue=?3, revision=?4, effective=?5, review_due=?6, notes=?7, applies_to=?8, grp=?9 WHERE id=?10",
                    params![so(a, "doc_no").unwrap_or_default(), title, so(a, "issue"), so(a, "revision"), so(a, "effective"), so(a, "review_due"), so(a, "notes"), applies, so(a, "grp"), id],
                )
                .map_err(e)?;
            if let Some(rid) = old["record_id"].as_i64() {
                let sim: Option<String> = if applies == "ALL" { None } else { Some(applies.clone()) };
                app.db()?
                    .execute("UPDATE records SET title=?1, form_ref=?2, sim_id=?3 WHERE id=?4", params![title, so(a, "doc_no").unwrap_or_default(), sim, rid])
                    .map_err(e)?;
            }
            app.log("document_corrected", "document", &id.to_string(), json!({"reason": reason, "changes": changes}))?;
            Ok(json!({"ok": true}))
        })
    }

    /// Takes a wrongly uploaded document out of the library. Nothing is deleted:
    /// the file stays sealed in the vault as a voided record, with the reason.
    fn doc_remove(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let reason = s(a, "reason")?;
        if reason.trim().len() < 5 {
            return Err("Say why this document is being removed (at least a few words)".into());
        }
        let d = query_one(self.db()?, "SELECT status FROM documents WHERE id=?1", &[&id])?.ok_or("Document not found")?;
        if vstr(&d, "status") == "removed" {
            return Err("Already removed".into());
        }
        self.tx(|app| Ok(json!({"restored": app.remove_doc_in_tx(id, &reason, None)?})))
    }

    /// Marks a document removed and voids its record. If it had replaced an older
    /// revision (and is not itself being replaced), that revision becomes current again.
    pub(crate) fn remove_doc_in_tx(&self, id: i64, reason: &str, replaced_by: Option<i64>) -> R<Option<i64>> {
        let d = query_one(self.db()?, "SELECT * FROM documents WHERE id=?1", &[&id])?.ok_or("Document not found")?;
        self.db()?.execute("UPDATE documents SET status='removed', superseded_by=?1 WHERE id=?2", params![replaced_by, id]).map_err(e)?;
        if let Some(rid) = d["record_id"].as_i64() {
            self.db()?
                .execute("UPDATE records SET status='void', void_reason=?1 WHERE id=?2 AND status<>'void'", params![reason, rid])
                .map_err(e)?;
        }
        let mut restored = None;
        if replaced_by.is_none() {
            if let Some(prev) = query_one(self.db()?, "SELECT id FROM documents WHERE superseded_by=?1 AND status='superseded' ORDER BY id DESC LIMIT 1", &[&id])? {
                let pid = prev["id"].as_i64().unwrap_or(0);
                self.db()?.execute("UPDATE documents SET status='current', superseded_by=NULL WHERE id=?1", [pid]).map_err(e)?;
                restored = Some(pid);
            }
        }
        self.log(
            "document_removed",
            "document",
            &id.to_string(),
            json!({"title": vstr(&d, "title"), "doc_no": vstr(&d, "doc_no"), "reason": reason, "record": d["record_id"], "replaced_by": replaced_by, "previous_revision_restored": restored}),
        )?;
        Ok(restored)
    }

    fn form_master_b64(&self, a: &Value) -> R<Value> {
        let fr = s(a, "form_ref")?;
        let d = query_one(
            self.db()?,
            "SELECT d.issue, d.revision, r.rel_path, r.sha256 FROM documents d JOIN records r ON r.id=d.record_id WHERE d.category='FORM' AND d.doc_no=?1 AND d.status='current' ORDER BY d.id DESC LIMIT 1",
            &[&fr],
        )?;
        match d {
            Some(d) => {
                let bytes = fs::read(self.abs(&vstr(&d, "rel_path"))?).map_err(e)?;
                Ok(json!({"b64": B64.encode(bytes), "issue": d["issue"], "revision": d["revision"], "sha256": d["sha256"]}))
            }
            None => Ok(json!({"b64": null})),
        }
    }

    /// Files the built-in blank form masters into the library once (first run).
    fn form_masters_seed(&mut self, a: &Value) -> R<Value> {
        let items = a.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let root = self.root()?.to_path_buf();
        let mut added = 0;
        for it in items {
            let fr = s(&it, "form_ref")?;
            let exists: i64 = self.db()?.query_row("SELECT COUNT(*) FROM documents WHERE category='FORM' AND doc_no=?1 AND status<>'removed'", [&fr], |r| r.get(0)).map_err(e)?;
            if exists > 0 {
                continue;
            }
            let bytes = B64.decode(s(&it, "b64")?.as_bytes()).map_err(e)?;
            let title = s(&it, "title")?;
            self.tx(|app| {
                let id = app.next_record_id()?;
                let dir = root.join("01_Organisation").join("Form_Masters");
                let dest = vault::unique_name(&dir, &format!("{}_Iss{}_Rev{}_{}_R{:06}", vault::slug(&fr, 24), so(&it, "issue").unwrap_or_default(), so(&it, "revision").unwrap_or_default(), vault::slug(&title, 40), id), "pdf");
                let (sha, size) = vault::seal_bytes(&bytes, &dest)?;
                app.track(&dest);
                let relp = vault::rel(&root, &dest);
                let today = ymd(dates::today());
                let nr = NewRec {
                    sim: None, rtype: "DOC".into(), form_ref: fr.clone(), title: title.clone(), date: today.clone(), period: today[0..7].to_string(),
                    kind: "seed", status: "official", signed_of: None, supersedes: None, linked_entity: Some("document".into()), linked_id: None,
                    notes: Some("Blank form master supplied with FRS".into()), orig_name: None, subfolder: None, root_folder: None,
                };
                app.insert_record(&nr, id, &relp, &sha, size)?;
                app.db()?
                    .execute(
                        "INSERT INTO documents(category,doc_no,title,issue,revision,applies_to,status,record_id,notes,created_by,created_at) VALUES('FORM',?1,?2,?3,?4,'ALL','current',?5,'Built-in master',?6,?7)",
                        params![fr, title, so(&it, "issue"), so(&it, "revision"), id, app.uname(), dates::now_ts()],
                    )
                    .map_err(e)?;
                app.log("form_master_added", "document", &fr, json!({"record": id, "sha256": sha}))?;
                Ok(())
            })?;
            added += 1;
        }
        Ok(json!({"added": added}))
    }

    // ================= QTG =================
    fn qtg_inspect(&self, a: &Value) -> R<Value> {
        let folder = find_qrt_run(&PathBuf::from(s(a, "folder")?))?;
        let rr = folder.join("QRT_run_record.json");
        let v: Value = serde_json::from_str(&fs::read_to_string(&rr).map_err(e)?).map_err(|x| format!("QRT_run_record.json cannot be read: {x}"))?;
        let mut blocks = vec![];
        if let Some(q) = v.get("quarters").and_then(|x| x.as_object()) {
            for (k, b) in q {
                let tests = b.get("tests").and_then(|t| t.as_array()).cloned().unwrap_or_default();
                let mut c: HashMap<String, i64> = HashMap::new();
                let mut fails = vec![];
                for t in &tests {
                    let st = t.get("csfstdResult").or_else(|| t.get("status")).and_then(|x| x.as_str()).unwrap_or("?").to_string();
                    let st_simple = t.get("status").and_then(|x| x.as_str()).unwrap_or("?").to_string();
                    *c.entry(st_simple.clone()).or_default() += 1;
                    if st_simple != "OK" || (st != "PASS" && st != "OK") {
                        fails.push(json!({"ref": t.get("ref"), "test": t.get("test"), "status": st_simple, "result": st}));
                    }
                }
                let results: Vec<Value> = tests
                    .iter()
                    .map(|t| json!({"ref": t.get("ref"), "test": t.get("test"), "status": t.get("status"), "result": t.get("csfstdResult")}))
                    .collect();
                blocks.push(json!({"block": k, "tests": tests.len(), "counts": c, "from": b.get("from"), "to": b.get("to"), "attention": fails, "results": results}));
            }
        }
        let mut files = 0;
        let mut bytes = 0u64;
        for en in walkdir::WalkDir::new(&folder).into_iter().flatten() {
            if en.file_type().is_file() {
                files += 1;
                bytes += en.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
        let has_f03a = fs::read_dir(&folder).map_err(e)?.flatten().any(|f| f.file_name().to_string_lossy().contains("F03A"));
        Ok(json!({
            "folder": folder.to_string_lossy(), "name": folder.file_name().map(|x| x.to_string_lossy().to_string()),
            "device": v.get("device"), "tool": v.get("tool"), "archived": v.get("archived"), "purpose": v.get("purpose"), "label": v.get("label"),
            "mqtg": v.get("mqtgReference").map(|m| json!({"identical": m.get("identical"), "total": m.get("total"), "different": m.get("different").and_then(|x| x.as_array()).map(|x| x.len()), "missing": m.get("missing").and_then(|x| x.as_array()).map(|x| x.len())})),
            "findings": v.get("runFindings").and_then(|x| x.as_array()).map(|x| x.len()).unwrap_or(0),
            "blocks": blocks, "files": files, "bytes": bytes, "has_f03a": has_f03a,
        }))
    }

    fn qtg_file(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let info = self.qtg_inspect(a)?;
        let device = vstr(&info, "device");
        if !device.is_empty() && device != sim && !bo(a, "force") {
            return Err(format!("This QRT run is for {device}, not {sim}. Nothing was filed."));
        }
        let date = s(a, "date")?;
        let d = parse(&date)?;
        let src = find_qrt_run(&PathBuf::from(s(a, "folder")?))?;
        let block = so(a, "block").unwrap_or_default();
        let task_ids = Self::ids(a, "task_ids");
        self.tx(|app| {
            let id = app.next_record_id()?;
            let base = app.sim_dir(&sim)?.join("04_QTG").join(d.year().to_string());
            let mut dest = base.join(format!("{}_{}_{}_R{:06}", date, vault::slug(&block, 12), vault::slug(&vstr(&info, "name"), 60), id));
            if dest.exists() {
                dest = base.join(format!("{}_R{:06}_b", date, id));
            }
            app.track(&dest);
            let files = vault::seal_copy_dir(&src, &dest)?;
            let mut manifest = String::from("# FRS manifest - SHA-256 of every file in this QTG run folder\r\n");
            for (p, sha, _) in &files {
                manifest += &format!("{sha}  {p}\r\n");
            }
            let mpath = dest.join("FRS_MANIFEST_SHA256SUMS.txt");
            let (msha, _) = vault::seal_bytes(manifest.as_bytes(), &mpath)?;
            let total: u64 = files.iter().map(|f| f.2).sum();
            let relp = app.rel(&dest)?;
            let nr = NewRec {
                sim: Some(sim.clone()),
                rtype: "QTG".into(),
                form_ref: "LLFA-SIM-F03A".into(),
                title: so(a, "title").unwrap_or_else(|| format!("QTG run {} ({})", block, vstr(&info, "name"))),
                date: date.clone(),
                period: month_key(d),
                kind: "folder",
                status: "official",
                signed_of: None,
                supersedes: None,
                linked_entity: Some("qtg".into()),
                linked_id: Some(block.clone()),
                notes: Some(serde_json::to_string(&json!({"blocks": info["blocks"], "mqtg": info["mqtg"], "tool": info["tool"], "device": info["device"], "purpose": info["purpose"], "comments": so(a, "comments")})).unwrap()),
                orig_name: Some(vstr(&info, "name")),
                subfolder: None,
                root_folder: None,
            };
            app.insert_record(&nr, id, &relp, &msha, total)?;
            for (p, sha, size) in &files {
                app.db()?.execute("INSERT INTO record_files(record_id,rel_path,sha256,size) VALUES(?1,?2,?3,?4)", params![id, format!("{relp}/{p}"), sha, *size as i64]).map_err(e)?;
            }
            app.db()?.execute("INSERT INTO record_files(record_id,rel_path,sha256,size) VALUES(?1,?2,?3,?4)", params![id, format!("{relp}/FRS_MANIFEST_SHA256SUMS.txt"), msha, manifest.len() as i64]).map_err(e)?;
            let done = app.complete_tasks(&sim, &task_ids, Some(id), &date, a.get("f09"))?;
            Ok(json!({"record_id": id, "files": files.len() + 1, "tasks_done": done}))
        })
    }

    /// Lists the files of a NyaPlane folder that matter for a QTG check (data, reports, test definitions).
    fn qtg_scan(&self, a: &Value) -> R<Value> {
        let root = PathBuf::from(s(a, "folder")?);
        if !root.is_dir() {
            return Err(format!("Folder not found: {}", root.display()));
        }
        const SKIP: &[&str] = &["fms", "afcs", "nyaplug", "pictures", "plot pdf", "about nyaplane", "fast result analysis", "patch", "aqtg validation", "aqtg plot ref", "aqtg nyaplot ref", "force qtg results", "plot texts", "simulink nyaplane c172"];
        let mut files = vec![];
        let it = walkdir::WalkDir::new(&root).max_depth(8).into_iter().filter_entry(|en| {
            !(en.file_type().is_dir() && en.depth() > 0 && SKIP.contains(&en.file_name().to_string_lossy().to_lowercase().as_str()))
        });
        for en in it.flatten() {
            if !en.file_type().is_file() {
                continue;
            }
            let name = en.file_name().to_string_lossy().to_string();
            let low = name.to_lowercase();
            if low.contains("passw") || !(low.ends_with(".txt") || low.ends_with(".pdf") || low.ends_with(".csv")) {
                continue;
            }
            let md = en.metadata().map_err(e)?;
            let mtime = md.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0);
            let rel = en.path().strip_prefix(&root).unwrap_or(en.path()).to_string_lossy().replace('\\', "/");
            files.push(json!({"rel": rel, "path": en.path().to_string_lossy(), "size": md.len(), "mtime": mtime}));
            if files.len() > 20000 {
                return Err("This folder holds too many files. Choose the NyaPlane run folder itself.".into());
            }
        }
        Ok(json!({"root": root.to_string_lossy(), "name": root.file_name().map(|x| x.to_string_lossy().to_string()), "files": files}))
    }

    fn file_text(&self, a: &Value) -> R<Value> {
        let p = PathBuf::from(s(a, "path")?);
        let md = fs::metadata(&p).map_err(|x| format!("Cannot read {}: {x}", p.display()))?;
        if md.len() > 120 * 1024 * 1024 {
            return Err(format!("{} is larger than 120 MB", p.display()));
        }
        let bytes = fs::read(&p).map_err(e)?;
        Ok(json!(String::from_utf8_lossy(&bytes)))
    }

    fn files_sha(&self, a: &Value) -> R<Value> {
        let list = a.get("paths").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let mut out = vec![];
        for p in list {
            let p = PathBuf::from(p.as_str().unwrap_or(""));
            match vault::sha256_file(&p) {
                Ok((sha, size)) => out.push(json!({"path": p.to_string_lossy(), "sha256": sha, "size": size})),
                Err(x) => out.push(json!({"path": p.to_string_lossy(), "error": x})),
            }
        }
        Ok(json!(out))
    }

    /// Copies chosen source files (and generated files) into one sealed record folder.
    fn seal_items(dest: &Path, a: &Value) -> R<Vec<(String, String, u64)>> {
        let mut out = vec![];
        for it in a.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            let src = PathBuf::from(s(&it, "src")?);
            let rel = s(&it, "as")?.replace('\\', "/");
            if rel.contains("..") || rel.starts_with('/') {
                return Err(format!("Bad file name {rel}"));
            }
            let target = vault::abs(dest, &rel);
            let (sha, size) = vault::seal_copy(&src, &target)?;
            out.push((rel, sha, size));
        }
        for it in a.get("generated").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            let rel = s(&it, "as")?.replace('\\', "/");
            if rel.contains("..") || rel.starts_with('/') {
                return Err(format!("Bad file name {rel}"));
            }
            let bytes = match so(&it, "b64") {
                Some(b) => B64.decode(b.as_bytes()).map_err(e)?,
                None => s(&it, "text")?.into_bytes(),
            };
            let (sha, size) = vault::seal_bytes(&bytes, &vault::abs(dest, &rel))?;
            out.push((rel, sha, size));
        }
        if out.is_empty() {
            return Err("No files to file".into());
        }
        Ok(out)
    }

    fn insert_folder_record(&self, nr: &NewRec, id: i64, dest: &Path, files: &[(String, String, u64)]) -> R<()> {
        let mut manifest = String::from("# FRS manifest - SHA-256 of every file in this folder\r\n");
        for (p, sha, _) in files {
            manifest += &format!("{sha}  {p}\r\n");
        }
        let mpath = dest.join("FRS_MANIFEST_SHA256SUMS.txt");
        let (msha, _) = vault::seal_bytes(manifest.as_bytes(), &mpath)?;
        let total: u64 = files.iter().map(|f| f.2).sum();
        let relp = self.rel(dest)?;
        self.insert_record(nr, id, &relp, &msha, total)?;
        for (p, sha, size) in files {
            self.db()?.execute("INSERT INTO record_files(record_id,rel_path,sha256,size) VALUES(?1,?2,?3,?4)", params![id, format!("{relp}/{p}"), sha, *size as i64]).map_err(e)?;
        }
        self.db()?.execute("INSERT INTO record_files(record_id,rel_path,sha256,size) VALUES(?1,?2,?3,?4)", params![id, format!("{relp}/FRS_MANIFEST_SHA256SUMS.txt"), msha, manifest.len() as i64]).map_err(e)?;
        Ok(())
    }

    /// Files the approved MQTG (reference data, MQTG plots, test definitions) of a simulator once.
    fn mqtg_import(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let label = s(a, "label")?;
        let date = so(a, "date").unwrap_or_else(|| ymd(dates::today()));
        let d = parse(&date)?;
        let prev = query_one(self.db()?, "SELECT id FROM records WHERE sim_id=?1 AND rtype='MQTG' AND status='official' ORDER BY id DESC LIMIT 1", &[&sim])?;
        self.tx(|app| {
            let id = app.next_record_id()?;
            let dest = app.sim_dir(&sim)?.join("04_QTG").join("MQTG").join(format!("{}_{}_R{:06}", date, vault::slug(&label, 30), id));
            app.track(&dest);
            let files = Self::seal_items(&dest, a)?;
            let nr = NewRec {
                sim: Some(sim.clone()),
                rtype: "MQTG".into(),
                form_ref: "MQTG".into(),
                title: format!("Approved MQTG {label}"),
                date: date.clone(),
                period: month_key(d),
                kind: "folder",
                status: "official",
                signed_of: None,
                supersedes: prev.as_ref().and_then(|p| p["id"].as_i64()),
                linked_entity: Some("mqtg".into()),
                linked_id: Some(label.clone()),
                notes: Some(serde_json::to_string(&a.get("info").cloned().unwrap_or(json!({}))).unwrap()),
                orig_name: so(a, "source"),
                subfolder: None,
                root_folder: None,
            };
            app.insert_folder_record(&nr, id, &dest, &files)?;
            if let Some(p) = prev.as_ref().and_then(|p| p["id"].as_i64()) {
                app.db()?.execute("UPDATE records SET status='superseded', superseded_by=?1 WHERE id=?2", params![id, p]).map_err(e)?;
            }
            app.log("mqtg_filed", "record", &id.to_string(), json!({"sim": sim, "label": label, "files": files.len(), "source": so(a, "source")}))?;
            Ok(json!({"record_id": id, "files": files.len() + 1}))
        })
    }

    fn mqtg_current(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        let Some(r) = query_one(self.db()?, "SELECT * FROM records WHERE sim_id=?1 AND rtype='MQTG' AND status='official' ORDER BY id DESC LIMIT 1", &[&sim])? else {
            return Ok(Value::Null);
        };
        let folder = self.abs(&vstr(&r, "rel_path"))?;
        let rid = r["id"].as_i64().unwrap_or(0);
        let files = query(self.db()?, "SELECT rel_path, sha256, size FROM record_files WHERE record_id=?1", &[&rid])?;
        let base = vstr(&r, "rel_path");
        let files: Vec<Value> = files
            .iter()
            .map(|f| {
                let rp = vstr(f, "rel_path");
                let inner = rp.strip_prefix(&format!("{base}/")).unwrap_or(&rp).to_string();
                json!({"rel": inner, "path": vault::abs(&folder, &inner).to_string_lossy(), "sha256": f["sha256"], "size": f["size"]})
            })
            .collect();
        Ok(json!({"record": r, "folder": folder.to_string_lossy(), "files": files}))
    }

    /// Files a quarterly QTG check: the run files for the quarter's tests, the generated report and results.
    fn qtg_file_check(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let date = s(a, "date")?;
        let d = parse(&date)?;
        if d > dates::today() {
            return Err("The date cannot be in the future".into());
        }
        let block = s(a, "block")?;
        let task_ids = Self::ids(a, "task_ids");
        self.tx(|app| {
            let id = app.next_record_id()?;
            let base = app.sim_dir(&sim)?.join("04_QTG").join(d.year().to_string());
            let dest = base.join(format!("{}_{}_QTG_check_R{:06}", date, vault::slug(&block, 12), id));
            app.track(&dest);
            let files = Self::seal_items(&dest, a)?;
            let nr = NewRec {
                sim: Some(sim.clone()),
                rtype: "QTG".into(),
                form_ref: "LLFA-SIM-F03A".into(),
                title: so(a, "title").unwrap_or_else(|| format!("QTG {block} check")),
                date: date.clone(),
                period: month_key(d),
                kind: "folder",
                status: "official",
                signed_of: None,
                supersedes: None,
                linked_entity: Some("qtg".into()),
                linked_id: Some(block.clone()),
                notes: Some(serde_json::to_string(&a.get("summary").cloned().unwrap_or(json!({}))).unwrap()),
                orig_name: so(a, "source"),
                subfolder: None,
                root_folder: None,
            };
            app.insert_folder_record(&nr, id, &dest, &files)?;
            let done = app.complete_tasks(&sim, &task_ids, Some(id), &date, a.get("f09"))?;
            Ok(json!({"record_id": id, "files": files.len() + 1, "tasks_done": done, "folder": dest.to_string_lossy()}))
        })
    }

    fn qtg_list(&self, a: &Value) -> R<Value> {
        let sim = so(a, "sim").unwrap_or_default();
        Ok(json!(query(self.db()?, "SELECT * FROM records WHERE rtype='QTG' AND status<>'void' AND (?1='' OR sim_id=?1) ORDER BY activity_date DESC", &[&sim])?))
    }

    // ================= dashboard & alerts =================
    fn dashboard(&self) -> R<Value> {
        self.ensure_all_tasks()?;
        let t = dates::today();
        let tk = ymd(t);
        let month = month_key(t);
        let (py, pm) = add_months(t.year(), t.month(), -1);
        let prev = format!("{py}-{pm:02}");
        let cur_airac = airac_id(airac_effective_on(t));
        let db = self.db()?;
        let mut sims = vec![];
        for sim in query(db, "SELECT * FROM sims WHERE active=1 ORDER BY sort", &[])? {
            let id = vstr(&sim, "id");
            let days_left = parse(&vstr(&sim, "valid_until")).map(|d| (d - t).num_days()).ok();
            let open = query(db, "SELECT id, impact, status, severity, description FROM defects WHERE sim_id=?1 AND status IN ('O','D')", &[&id])?;
            let service = if open.iter().any(|d| vstr(d, "impact") == "G") {
                "unserviceable"
            } else if open.iter().any(|d| vstr(d, "impact") == "L") {
                "limitation"
            } else {
                "serviceable"
            };
            let tasks = self.tasks_for(&id, &month)?;
            let done = tasks.iter().filter(|x| vstr(x, "status") != "open").count();
            let overdue: i64 = db.query_row("SELECT COUNT(*) FROM tasks WHERE sim_id=?1 AND status='open' AND due_date<?2", params![id, tk], |r| r.get(0)).map_err(e)?;
            let airac_ok: i64 = db.query_row("SELECT COUNT(*) FROM airac_updates WHERE sim_id=?1 AND cycle=?2", params![id, cur_airac], |r| r.get(0)).map_err(e)?;
            let last_qtg = query_one(db, "SELECT id, title, activity_date, linked_id FROM records WHERE sim_id=?1 AND rtype='QTG' AND status<>'void' ORDER BY activity_date DESC LIMIT 1", &[&id])?;
            let _ = &prev;
            // Latest F07 on file (not only this or last month), and the last three for a trend
            let rels = query(db, "SELECT * FROM reliability WHERE sim_id=?1 AND month<=?2 AND (COALESCE(scheduled_h,0)>0 OR COALESCE(actual_h,0)>0) ORDER BY month DESC LIMIT 3", &[&id, &month])?;
            let rel = rels.first().cloned();
            let tas: Vec<f64> = rels.iter().filter_map(|r| {
                let sc = r["scheduled_h"].as_f64()?;
                if sc <= 0.0 { return None; }
                Some((sc - r["downtime_h"].as_f64().unwrap_or(0.0)) / sc * 100.0)
            }).collect();
            let ta3 = if tas.is_empty() { Value::Null } else { json!(tas.iter().sum::<f64>() / tas.len() as f64) };
            let last_airac = query_one(db, "SELECT cycle, installed_on FROM airac_updates WHERE sim_id=?1 ORDER BY effective DESC, installed_on DESC LIMIT 1", &[&id])?;
            let next_qtg = query_one(db, "SELECT title, due_date, window_start FROM tasks WHERE sim_id=?1 AND code='QTG' AND status='open' ORDER BY due_date LIMIT 1", &[&id])?;
            let mqtg = query_one(db, "SELECT id, title, activity_date FROM records WHERE sim_id=?1 AND rtype='MQTG' AND status<>'void' ORDER BY id DESC LIMIT 1", &[&id])?;
            let coming = query(db, "SELECT title, code, due_date, month FROM tasks WHERE sim_id=?1 AND status='open' AND due_date>=?2 AND code<>'WEEKLY' ORDER BY due_date LIMIT 4", &[&id, &tk])?;
            let defects_year: i64 = db.query_row("SELECT COUNT(*) FROM defects WHERE sim_id=?1 AND substr(raised_at,1,4)=?2", params![id, &tk[0..4]], |r| r.get(0)).map_err(e)?;
            let done_year: i64 = db.query_row("SELECT COUNT(*) FROM tasks WHERE sim_id=?1 AND status<>'open' AND substr(month,1,4)=?2 AND due_date<?3", params![id, &tk[0..4], tk], |r| r.get(0)).map_err(e)?;
            let due_year: i64 = db.query_row("SELECT COUNT(*) FROM tasks WHERE sim_id=?1 AND substr(month,1,4)=?2 AND due_date<?3", params![id, &tk[0..4], tk], |r| r.get(0)).map_err(e)?;
            sims.push(json!({
                "sim": sim, "days_left": days_left, "service": service, "open_defects": open,
                "month_total": tasks.len(), "month_done": done, "overdue": overdue,
                "airac_current": cur_airac, "airac_installed": airac_ok > 0, "last_airac": last_airac,
                "last_qtg": last_qtg, "next_qtg": next_qtg, "mqtg": mqtg, "reliability": rel, "ta3": ta3, "coming": coming,
                "defects_year": defects_year, "compliance_year": if due_year > 0 { json!(done_year as f64 / due_year as f64 * 100.0) } else { Value::Null },
            }));
        }
        let (seq, hash) = crate::audit::head(db)?;
        Ok(json!({
            "today": tk, "month": month, "month_name": month_name(&month),
            "sims": sims, "alerts": self.alerts()?,
            "last_backup": query_one(db, "SELECT * FROM backups WHERE ok=1 ORDER BY id DESC LIMIT 1", &[])?,
            "last_integrity": query_one(db, "SELECT * FROM integrity_runs ORDER BY id DESC LIMIT 1", &[])?,
            "seal": {"seq": seq, "hash": hash},
            "airac": {"cycle": cur_airac, "effective": ymd(airac_effective_on(t)), "next": airac_id(airac_effective_on(t) + chrono::Duration::days(28)), "next_effective": ymd(airac_effective_on(t) + chrono::Duration::days(28))},
            "recent": query(db, "SELECT seq, ts, user, action, entity, entity_id, detail FROM events ORDER BY seq DESC LIMIT 8", &[])?,
            "reviews_due": query(db, "SELECT id, title, review_due FROM documents WHERE status='current' AND review_due IS NOT NULL AND review_due<>'' AND review_due<=?1 ORDER BY review_due LIMIT 5", &[&ymd(t + chrono::Duration::days(60))])?,
        }))
    }

    pub fn alerts(&self) -> R<Vec<Value>> {
        let t = dates::today();
        let tk = ymd(t);
        let soon = ymd(t + chrono::Duration::days(7));
        let db = self.db()?;
        let mut out: Vec<Value> = vec![];
        let mut push = |level: &str, sim: &str, title: String, detail: String, due: String, target: &str| {
            out.push(json!({"level": level, "sim": sim, "title": title, "detail": detail, "due": due, "target": target}));
        };
        for x in query(db, "SELECT * FROM tasks WHERE status='open' AND due_date<?1 ORDER BY due_date", &[&tk])? {
            let days = (t - parse(&vstr(&x, "due_date"))?).num_days();
            push("overdue", &vstr(&x, "sim_id"), vstr(&x, "title"), format!("Overdue by {days} day{}", if days == 1 { "" } else { "s" }), vstr(&x, "due_date"), &format!("month:{}:{}:{}", vstr(&x, "sim_id"), vstr(&x, "month"), vstr(&x, "code")));
        }
        for x in query(db, "SELECT * FROM tasks WHERE status='open' AND due_date>=?1 AND due_date<=?2 AND window_start<=?1 ORDER BY due_date", &[&tk, &soon])? {
            push("due", &vstr(&x, "sim_id"), vstr(&x, "title"), format!("Due {}", parse(&vstr(&x, "due_date"))?.format("%a %d %b")), vstr(&x, "due_date"), &format!("month:{}:{}:{}", vstr(&x, "sim_id"), vstr(&x, "month"), vstr(&x, "code")));
        }
        for sim in query(db, "SELECT * FROM sims WHERE active=1", &[])? {
            let id = vstr(&sim, "id");
            if let Ok(v) = parse(&vstr(&sim, "valid_until")) {
                let days = (v - t).num_days();
                let lvl = if days < 0 { "critical" } else if days <= 30 { "overdue" } else if days <= 90 { "due" } else if days <= 180 { "info" } else { "" };
                if !lvl.is_empty() {
                    let msg = if days < 0 { format!("CoQ / UAC expired on {}", v.format("%d %b %Y")) } else { format!("CoQ / UAC valid to {} ({days} days). Renewal window is open - plan the CAAM application (FSTD Manual 2.11).", v.format("%d %b %Y")) };
                    push(lvl, &id, "Certificate renewal".into(), msg, ymd(v), "settings");
                }
            }
        }
        for d in query(db, "SELECT * FROM defects WHERE status IN ('O','D')", &[])? {
            let id = vstr(&d, "id");
            if d["caam_required"].as_i64() == Some(1) && vstr(&d, "caam_ref").is_empty() {
                push("critical", &vstr(&d, "sim_id"), format!("{id}: CAAM notification not recorded"), "Record the Notification Ref. and Date on the F08 [CAD 1003 2.3]".into(), String::new(), &format!("defect:{id}"));
            }
            let age = parse(&vstr(&d, "raised_at")).map(|r| (t - r).num_days()).unwrap_or(0);
            let impact = match vstr(&d, "impact").as_str() { "G" => "FSTD grounded", "L" => "usable with limitation", _ => "no impact on training" };
            let lvl = if vstr(&d, "impact") == "G" { "critical" } else if age > 30 { "due" } else { "info" };
            push(lvl, &vstr(&d, "sim_id"), format!("{id} {} ({impact})", if vstr(&d, "status") == "D" { "deferred" } else { "open" }), format!("{} - open {age} days", vstr(&d, "description").chars().take(80).collect::<String>()), vstr(&d, "raised_at"), &format!("defect:{id}"));
        }
        let cutoff = ymd(t - chrono::Duration::days(14));
        for r in query(db, "SELECT * FROM records WHERE kind='generated' AND status IN ('draft','e_signed') AND signed_copy IS NULL AND activity_date<?1 AND rtype IN ('F07','F08','F08A','F09')", &[&cutoff])? {
            push("due", &vstr(&r, "sim_id"), format!("Signed copy not filed: {}", vstr(&r, "title")), format!("Generated {} (R{:06}). Print, sign, scan and attach the signed copy.", vstr(&r, "activity_date"), r["id"].as_i64().unwrap_or(0)), String::new(), &format!("record:{}", r["id"]));
        }
        let soon30 = ymd(t + chrono::Duration::days(30));
        for d in query(db, "SELECT * FROM documents WHERE status IN ('current','awaiting_caam') AND review_due IS NOT NULL AND review_due<>'' AND review_due<=?1", &[&soon30])? {
            let lvl = if vstr(&d, "review_due") < tk { "overdue" } else { "due" };
            push(lvl, &vstr(&d, "applies_to"), format!("Document review: {}", vstr(&d, "title")), format!("{} Issue {} Rev {} - review due {}", vstr(&d, "doc_no"), vstr(&d, "issue"), vstr(&d, "revision"), vstr(&d, "review_due")), vstr(&d, "review_due"), "library");
        }
        for d in query(db, "SELECT * FROM documents WHERE status='awaiting_caam'", &[])? {
            push("info", &vstr(&d, "applies_to"), format!("Awaiting CAAM acceptance: {}", vstr(&d, "title")), format!("{} Issue {} Rev {}", vstr(&d, "doc_no"), vstr(&d, "issue"), vstr(&d, "revision")), String::new(), "library");
        }
        let bdays: i64 = self.setting("backup_reminder_days").parse().unwrap_or(7);
        let lastb: Option<String> = db.query_row("SELECT ts FROM backups WHERE ok=1 ORDER BY id DESC LIMIT 1", [], |r| r.get(0)).optional().map_err(e)?;
        match lastb {
            None => push("due", "", "No backup on file".into(), "Back up the records to a USB drive or OneDrive.".into(), String::new(), "backup"),
            Some(ts) => {
                let days = parse(&ts).map(|d| (t - d).num_days()).unwrap_or(999);
                if days >= bdays {
                    push("due", "", "Backup due".into(), format!("Last backup {days} days ago"), String::new(), "backup");
                }
            }
        }
        let idays: i64 = self.setting("integrity_check_days").parse().unwrap_or(30);
        let lasti: Option<(String, i64)> = db.query_row("SELECT ts, ok FROM integrity_runs ORDER BY id DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(e)?;
        match lasti {
            None => push("due", "", "Integrity check not run yet".into(), "Run the integrity check to confirm every record is intact.".into(), String::new(), "integrity"),
            Some((ts, ok)) => {
                if ok == 0 {
                    push("critical", "", "Last integrity check found problems".into(), format!("Run on {}. Open Integrity to see the details.", &ts[0..10]), String::new(), "integrity");
                } else if parse(&ts).map(|d| (t - d).num_days()).unwrap_or(999) >= idays {
                    push("due", "", "Integrity check due".into(), format!("Last run {}", &ts[0..10]), String::new(), "integrity");
                }
            }
        }
        let rank = |l: &str| match l { "critical" => 0, "overdue" => 1, "due" => 2, _ => 3 };
        out.sort_by(|a, b| rank(&vstr(a, "level")).cmp(&rank(&vstr(b, "level"))).then(vstr(a, "due").cmp(&vstr(b, "due"))));
        Ok(out)
    }

    // ================= integrity =================
    pub fn integrity_check(&mut self) -> R<Value> {
        let lay = self.layout()?.clone();
        let mirror = self.mirror_sync().ok();
        let db = self.db()?;
        let chain = crate::audit::verify(db)?;
        // fingerprints as written in the audit trail when each record was filed
        let mut filed: HashMap<i64, String> = HashMap::new();
        for ev in query(db, "SELECT detail FROM events WHERE action='record_filed'", &[])? {
            if let Ok(v) = serde_json::from_str::<Value>(&vstr(&ev, "detail")) {
                if let (Some(id), Some(sha)) = (v["id"].as_i64(), v["sha256"].as_str()) {
                    filed.insert(id, sha.to_string());
                }
            }
        }
        let mut problems: Vec<Value> = vec![];
        let mut checked = 0;
        let mut registered: HashSet<String> = HashSet::new();
        for r in query(db, "SELECT id, rel_path, sha256, kind, status, title FROM records", &[])? {
            let id = r["id"].as_i64().unwrap_or(0);
            let relp = vstr(&r, "rel_path");
            registered.insert(relp.clone());
            if filed.get(&id).map(|x| x != &vstr(&r, "sha256")).unwrap_or(true) {
                problems.push(json!({"record": id, "file": relp, "problem": "Database fingerprint does not match the audit trail"}));
            }
            if vstr(&r, "kind") == "folder" {
                for f in query(db, "SELECT rel_path, sha256 FROM record_files WHERE record_id=?1", &[&id])? {
                    let fp = vstr(&f, "rel_path");
                    registered.insert(fp.clone());
                    checked += 1;
                    let p = lay.abs(&fp);
                    match vault::sha256_file(&p) {
                        Ok((sha, _)) if sha == vstr(&f, "sha256") => {}
                        Ok(_) => problems.push(json!({"record": id, "file": fp, "problem": "File content changed"})),
                        Err(_) => problems.push(json!({"record": id, "file": fp, "problem": "File missing"})),
                    }
                }
            } else {
                checked += 1;
                let p = lay.abs(&relp);
                match vault::sha256_file(&p) {
                    Ok((sha, _)) if sha == vstr(&r, "sha256") => {}
                    Ok(_) => problems.push(json!({"record": id, "file": relp, "problem": "File content changed"})),
                    Err(_) => problems.push(json!({"record": id, "file": relp, "problem": "File missing"})),
                }
            }
        }
        for sig in query(db, "SELECT signature_rel FROM users WHERE signature_rel IS NOT NULL", &[])? {
            registered.insert(vstr(&sig, "signature_rel"));
        }
        // files that were put in the folders by hand (not filed through FRS)
        let mut unregistered = vec![];
        let skip_sims: Vec<PathBuf> = lay.sims.iter().map(|(id, b)| b.join(id)).collect();
        for w in lay.walk_roots() {
        let is_dept = w == lay.dept;
        for en in walkdir::WalkDir::new(&w).into_iter().flatten() {
            if !en.file_type().is_file() {
                continue;
            }
            if is_dept && skip_sims.iter().any(|sd| en.path().starts_with(sd)) {
                continue;
            }
            let Ok(relp) = lay.rel(en.path()) else { continue };
            if relp.starts_with("00_System/") || relp.starts_with("90_Audit_Packs/") || relp == "README_FOR_AUDITORS.txt" || relp.ends_with("desktop.ini") || relp.ends_with("Thumbs.db") {
                continue;
            }
            if !registered.contains(&relp) {
                unregistered.push(relp);
            }
        }
        }
        if let Some(m) = &mirror {
            for d in m["different"].as_array().cloned().unwrap_or_default() {
                problems.push(json!({"record": null, "file": d, "problem": "The copy in the second Department folder is different"}));
            }
        }
        let ok = problems.is_empty() && chain["ok"].as_bool() == Some(true);
        let summary = json!({"ok": ok, "files_checked": checked, "problems": problems, "chain": chain, "unregistered": unregistered, "mirror": mirror});
        let ts = dates::now_ts();
        db.execute(
            "INSERT INTO integrity_runs(ts, ok, summary, by_user) VALUES(?1,?2,?3,?4)",
            params![ts, ok as i64, summary.to_string(), self.uname()],
        )
        .map_err(e)?;
        self.log("integrity_check", "system", "", json!({"ok": ok, "files_checked": checked, "problems": summary["problems"].as_array().map(|x| x.len()), "events": chain["events"], "unregistered": summary["unregistered"].as_array().map(|x| x.len())}))?;
        Ok(json!({"ts": ts, "report": summary}))
    }

    fn events_list(&self, a: &Value) -> R<Value> {
        let from = so(a, "from").unwrap_or_else(|| "0000".into());
        let to = so(a, "to").map(|t| format!("{t}T99")).unwrap_or_else(|| "9999".into());
        let q = so(a, "q").map(|x| format!("%{x}%")).unwrap_or_else(|| "%".into());
        let limit = io(a, "limit").unwrap_or(300).clamp(1, 20000);
        Ok(json!(query(
            self.db()?,
            "SELECT * FROM events WHERE ts>=?1 AND ts<=?2 AND (action LIKE ?3 OR user LIKE ?3 OR detail LIKE ?3 OR entity_id LIKE ?3) ORDER BY seq DESC LIMIT ?4",
            &[&from, &to, &q, &limit]
        )?))
    }

    // ================= backup =================
    fn backup_run(&mut self, a: &Value) -> R<Value> {
        let dest_base = PathBuf::from(s(a, "dest")?);
        let lay = self.layout()?.clone();
        if lay.contains(&dest_base) {
            return Err("Choose a backup location outside the records folders (for example a USB drive)".into());
        }
        fs::create_dir_all(&dest_base).map_err(|x| format!("Cannot use {}: {x}", dest_base.display()))?;
        let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S");
        let dest = dest_base.join(format!("LLFA_FRS_Backup_{stamp}"));
        // Log first so the backup's database copy contains this event.
        self.log("backup_started", "system", "", json!({"dest": dest.to_string_lossy()}))?;
        let mut manifest = String::new();
        let mut files = 0i64;
        let mut bytes = 0i64;
        let skip_sims: Vec<PathBuf> = lay.sims.iter().map(|(id, b)| b.join(id)).collect();
        for w in lay.walk_roots() {
        let is_dept = w == lay.dept;
        for en in walkdir::WalkDir::new(&w).sort_by_file_name().into_iter().flatten() {
            if !en.file_type().is_file() {
                continue;
            }
            if is_dept && skip_sims.iter().any(|sd| en.path().starts_with(sd)) {
                continue;
            }
            let Ok(relp) = lay.rel(en.path()) else { continue };
            if relp.starts_with("00_System/frs.db") || relp.starts_with("00_System/frs_snapshot") {
                continue;
            }
            let target = vault::abs(&dest, &relp);
            let (sha, size) = vault::seal_copy(en.path(), &target)?;
            manifest += &format!("{sha}  {relp}\r\n");
            files += 1;
            bytes += size as i64;
        }
        }
        let dbdest = dest.join("00_System").join("frs.db");
        fs::create_dir_all(dbdest.parent().unwrap()).map_err(e)?;
        {
            let mut dst = rusqlite::Connection::open(&dbdest).map_err(e)?;
            let b = rusqlite::backup::Backup::new(self.db()?, &mut dst).map_err(e)?;
            b.run_to_completion(256, std::time::Duration::from_millis(0), None).map_err(e)?;
        }
        let (dsha, dsize) = vault::sha256_file(&dbdest)?;
        manifest += &format!("{dsha}  00_System/frs.db\r\n");
        files += 1;
        bytes += dsize as i64;
        let (seq, head) = crate::audit::head(self.db()?)?;
        let header = format!("# LLFA FSTD Records System backup {stamp}\r\n# Records folder: {}\r\n# Audit trail head: event #{seq} {head}\r\n# Files: {files}\r\n", lay.dept.display());
        vault::seal_bytes(format!("{header}{manifest}").as_bytes(), &dest.join("BACKUP_MANIFEST_SHA256SUMS.txt"))?;
        self.db()?.execute("INSERT INTO backups(ts,dest,files,bytes,ok,by_user) VALUES(?1,?2,?3,?4,1,?5)", params![dates::now_ts(), dest.to_string_lossy(), files, bytes, self.uname()]).map_err(e)?;
        self.db()?.execute("INSERT OR REPLACE INTO settings(k,v) VALUES('backup_dest', ?1)", [dest_base.to_string_lossy()]).map_err(e)?;
        self.log("backup_completed", "system", "", json!({"dest": dest.to_string_lossy(), "files": files, "bytes": bytes, "head_seq": seq}))?;
        Ok(json!({"dest": dest.to_string_lossy(), "files": files, "bytes": bytes}))
    }

    // ================= audit pack =================
    fn pack_scope(&self, a: &Value) -> R<(Vec<String>, String, String)> {
        let sims: Vec<String> = a.get("sims").and_then(|v| v.as_array()).map(|x| x.iter().filter_map(|y| y.as_str().map(|z| z.to_string())).collect()).unwrap_or_default();
        if sims.is_empty() {
            return Err("Choose at least one simulator".into());
        }
        let from = s(a, "from")?;
        let to = s(a, "to")?;
        parse(&from)?;
        parse(&to)?;
        if from > to {
            return Err("'From' is after 'To'".into());
        }
        Ok((sims, from, to))
    }

    fn audit_pack_prepare(&self, a: &Value) -> R<Value> {
        let (sims, from, to) = self.pack_scope(a)?;
        let db = self.db()?;
        let mut records = vec![];
        for sim in &sims {
            records.extend(query(db, "SELECT * FROM records WHERE sim_id=?1 AND activity_date>=?2 AND activity_date<=?3 AND status NOT IN ('void') AND rtype<>'DOC' ORDER BY activity_date, id", &[sim, &from, &to])?);
        }
        let docs = if bo(a, "include_docs") {
            query(db, "SELECT d.*, r.rel_path, r.sha256 FROM documents d JOIN records r ON r.id=d.record_id WHERE d.status IN ('current','awaiting_caam') ORDER BY d.category, d.doc_no", &[])?
        } else {
            vec![]
        };
        let mut defects = vec![];
        for sim in &sims {
            defects.extend(query(db, "SELECT * FROM defects WHERE sim_id=?1 AND substr(raised_at,1,10)<=?3 AND (status<>'C' OR COALESCE(closed_date,'')>=?2) ORDER BY substr(raised_at,1,10), created_at, id", &[sim, &from, &to])?);
        }
        let sim_rows = query(db, "SELECT * FROM sims ORDER BY sort", &[])?;
        let (seq, head) = crate::audit::head(db)?;
        let last_int = query_one(db, "SELECT ts, ok FROM integrity_runs ORDER BY id DESC LIMIT 1", &[])?;
        let events: i64 = db.query_row("SELECT COUNT(*) FROM events WHERE ts>=?1 AND ts<=?2", params![from, format!("{to}T99")], |r| r.get(0)).map_err(e)?;
        Ok(json!({"sims": sims, "sim_rows": sim_rows, "from": from, "to": to, "records": records, "documents": docs, "defects": defects, "seal": {"seq": seq, "hash": head}, "last_integrity": last_int, "events": events, "org": self.setting("org_name")}))
    }

    fn audit_pack_write(&mut self, a: &Value) -> R<Value> {
        let (sims, from, to) = self.pack_scope(a)?;
        let prep = self.audit_pack_prepare(a)?;
        let integ = self.integrity_check()?;
        let lay = self.layout()?.clone();
        let root = lay.dept.clone();
        let label = format!("{}_{}_to_{}", if sims.len() > 1 { "ALL".to_string() } else { vault::slug(&sims[0], 30) }, from, to);
        let dest = root.join("90_Audit_Packs").join(format!("{}_{}", chrono::Local::now().format("%Y%m%d_%H%M"), label));
        if dest.exists() {
            return Err("An audit pack with this name was just created. Wait a minute and try again.".into());
        }
        fs::create_dir_all(&dest).map_err(e)?;
        let mut sums = String::new();
        let mut copy = |relp: &str| -> R<()> {
            let src = lay.abs(relp);
            let target = vault::abs(&dest, relp);
            if src.is_dir() {
                for (p, sha, _) in vault::seal_copy_dir(&src, &target)? {
                    sums += &format!("{sha}  {relp}/{p}\r\n");
                }
            } else {
                let (sha, _) = vault::seal_copy(&src, &target)?;
                sums += &format!("{sha}  {relp}\r\n");
            }
            Ok(())
        };
        let mut n = 0;
        for r in prep["records"].as_array().unwrap() {
            copy(&vstr(r, "rel_path"))?;
            n += 1;
        }
        for d in prep["documents"].as_array().unwrap() {
            copy(&vstr(d, "rel_path"))?;
            n += 1;
        }
        if let Some(b) = so(a, "index_pdf_b64") {
            let bytes = B64.decode(b.as_bytes()).map_err(e)?;
            let (sha, _) = vault::seal_bytes(&bytes, &dest.join("00_INDEX.pdf"))?;
            sums += &format!("{sha}  00_INDEX.pdf\r\n");
        }
        let mut csv = String::from("seq,timestamp,user,action,entity,entity_id,detail,prev_hash,hash\r\n");
        for ev in query(self.db()?, "SELECT * FROM events WHERE ts>=?1 AND ts<=?2 ORDER BY seq", &[&from, &format!("{to}T99")])? {
            let q = |k: &str| format!("\"{}\"", vstr(&ev, k).replace('"', "\"\""));
            csv += &format!("{},{},{},{},{},{},{},{},{}\r\n", ev["seq"], q("ts"), q("user"), q("action"), q("entity"), q("entity_id"), q("detail"), q("prev_hash"), q("hash"));
        }
        let (csha, _) = vault::seal_bytes(csv.as_bytes(), &dest.join("AUDIT_TRAIL.csv"))?;
        sums += &format!("{csha}  AUDIT_TRAIL.csv\r\n");
        let rep = &integ["report"];
        let itxt = format!(
            "LLFA FSTD Records System - Integrity report\r\nRun: {}\r\nResult: {}\r\nFiles checked: {}\r\nProblems: {}\r\nAudit trail events: {}  chain intact: {}\r\nAudit trail head: {}\r\nFiles in the folders that were not filed through FRS: {}\r\n\r\n{}\r\n",
            integ["ts"].as_str().unwrap_or(""),
            if rep["ok"].as_bool() == Some(true) { "PASS - every record matches its sealed fingerprint" } else { "PROBLEMS FOUND - see list below" },
            rep["files_checked"], rep["problems"].as_array().map(|x| x.len()).unwrap_or(0), rep["chain"]["events"], rep["chain"]["ok"], rep["chain"]["head"].as_str().unwrap_or(""),
            rep["unregistered"].as_array().map(|x| x.len()).unwrap_or(0),
            serde_json::to_string_pretty(&rep["problems"]).unwrap_or_default().replace('\n', "\r\n")
        );
        let (isha, _) = vault::seal_bytes(itxt.as_bytes(), &dest.join("INTEGRITY_REPORT.txt"))?;
        sums += &format!("{isha}  INTEGRITY_REPORT.txt\r\n");
        let readme = format!(
            "{} - Simulator Department\r\nAudit pack: {} from {} to {}\r\nCreated: {} by {}\r\n\r\n00_INDEX.pdf          list of every record in this pack with its record number and SHA-256 fingerprint\r\nSHA256SUMS.txt        fingerprint of every file in this pack\r\nAUDIT_TRAIL.csv       every action recorded in FRS during the period (hash-chained)\r\nINTEGRITY_REPORT.txt  integrity check run when this pack was made\r\n\r\nTo check a file:  certutil -hashfile \"<file>\" SHA256  and compare with SHA256SUMS.txt\r\n",
            self.setting("org_name"), sims.join(", "), from, to, dates::now_ts(), self.me()?.full_name
        );
        vault::seal_bytes(readme.as_bytes(), &dest.join("README.txt"))?;
        vault::seal_bytes(sums.as_bytes(), &dest.join("SHA256SUMS.txt"))?;
        self.log("audit_pack_created", "system", "", json!({"folder": vault::rel(&root, &dest), "sims": sims, "from": from, "to": to, "items": n, "integrity_ok": rep["ok"]}))?;
        Ok(json!({"folder": dest.to_string_lossy(), "items": n, "integrity_ok": rep["ok"]}))
    }
}

/// Minimal CSV reader (RFC 4180 quoting, comma separated).
pub(crate) fn parse_csv(t: &str) -> Vec<Vec<String>> {
    let mut rows = vec![];
    let mut row = vec![];
    let mut cell = String::new();
    let mut q = false;
    let mut ch = t.chars().peekable();
    while let Some(c) = ch.next() {
        if q {
            if c == '"' {
                if ch.peek() == Some(&'"') {
                    cell.push('"');
                    ch.next();
                } else {
                    q = false;
                }
            } else {
                cell.push(c);
            }
        } else {
            match c {
                '"' => q = true,
                ',' => row.push(std::mem::take(&mut cell)),
                '\r' => {}
                '\n' => {
                    row.push(std::mem::take(&mut cell));
                    rows.push(std::mem::take(&mut row));
                }
                _ => cell.push(c),
            }
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

/// Finds the QRT run folder from what was picked: the run folder itself, a folder inside it
/// (QTG Data, QTG Plots...), or a folder holding exactly one archived run.
pub(crate) fn find_qrt_run(picked: &Path) -> Result<PathBuf, String> {
    const RR: &str = "QRT_run_record.json";
    if picked.join(RR).is_file() {
        return Ok(picked.to_path_buf());
    }
    for up in picked.ancestors().skip(1).take(2) {
        if up.join(RR).is_file() {
            return Ok(up.to_path_buf());
        }
    }
    let mut found: Vec<PathBuf> = walkdir::WalkDir::new(picked)
        .min_depth(1)
        .max_depth(3)
        .into_iter()
        .flatten()
        .filter(|en| en.file_type().is_file() && en.file_name() == RR)
        .filter_map(|en| en.path().parent().map(|p| p.to_path_buf()))
        .collect();
    found.sort();
    match found.len() {
        1 => Ok(found.remove(0)),
        0 => {
            let nyaplane = picked.join("QTG Data").is_dir()
                || picked.join("AQTG Results Cur").is_dir()
                || picked.file_name().map(|n| n.to_string_lossy().contains("QTG")).unwrap_or(false);
            if nyaplane {
                Err("This folder has QTG data but has not been archived by QRT yet. Open the \"QTG Review Tool\" tab, load this folder, review it and press Archive. Then file the folder QRT creates (it contains QRT_run_record.json). If QRT saved a .zip, extract it first.".into())
            } else {
                Err("No QRT run found in this folder. Choose the run folder that QRT archived (for example ...\\QTG Review Tool\\TRC5000_2026-11-20_1221_Run). It contains QRT_run_record.json. If QRT saved a .zip, extract it first.".into())
            }
        }
        _ => Err(format!(
            "This folder holds {} QRT runs: {}. Choose the one for this quarter.",
            found.len(),
            found.iter().map(|p| p.strip_prefix(picked).unwrap_or(p).to_string_lossy().to_string()).collect::<Vec<_>>().join(", ")
        )),
    }
}
