//! FRS 1.1: tick-off for hand-filled forms, scan attached later, months without
//! simulator sessions, the year view, and data for the annual report and dossier.

use crate::dates::{self, *};
use crate::ops::{vstr, NewRec};
use crate::{bo, e, i, query, query_one, s, so, App, R};
use base64::Engine;
use chrono::Datelike;
use rusqlite::params;
use serde_json::{json, Value};
use std::path::PathBuf;

/// Items that only happen when the simulator is flown (closed as N/A in a month without sessions).
pub const SESSION_ITEMS: &[&str] = &["FLOG", "F04", "F06"];

impl App {
    pub fn call_ops2(&mut self, cmd: &str, a: &Value) -> R<Value> {
        match cmd {
            "tasks_year" => self.tasks_year(a),
            "task_tick" => self.task_tick(a),
            "task_attach_scan" => self.task_attach_scan(a),
            "month_no_sessions" => self.month_no_sessions(a),
            "month_flags" => self.month_flags(a),
            "report_data" => self.report_data(a),
            "report_save" => self.report_save(a),
            "reports_list" => Ok(json!(query(self.db()?, "SELECT * FROM records WHERE rtype='REPORT' AND status<>'void' ORDER BY id DESC LIMIT 100", &[])?)),
            _ => Err(format!("Unknown command: {cmd}")),
        }
    }

    /// Every checklist item of one calendar year (up to next month), with the record and F09 status.
    fn tasks_year(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let year: i32 = i(a, "year")? as i32;
        let t = dates::today();
        let (ly, lm) = add_months(t.year(), t.month(), 1);
        for m in 1..=12u32 {
            if (year, m) > (ly, lm) {
                break;
            }
            self.ensure_tasks(&sim, &format!("{year}-{m:02}"))?;
        }
        let y = format!("{year}-%");
        let tasks = query(
            self.db()?,
            "SELECT t.*, p.f09_text, p.allow_na, p.sort, r.orig_name AS record_name FROM tasks t
               LEFT JOIN programme p ON p.sim_id=t.sim_id AND p.code=t.code
               LEFT JOIN records r ON r.id=t.record_id
             WHERE t.sim_id=?1 AND t.month LIKE ?2 ORDER BY t.due_date, p.sort",
            &[&sim, &y],
        )?;
        let flags = query(self.db()?, "SELECT * FROM month_flags WHERE sim_id=?1 AND month LIKE ?2 AND no_sessions=1", &[&sim, &y])?;
        Ok(json!({"tasks": tasks, "no_sessions": flags, "programme_start": self.setting("programme_start"), "today": ymd(t)}))
    }

    /// Ticks a hand-filled check as done (the scan can be attached later).
    fn task_tick(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let t = query_one(self.db()?, "SELECT * FROM tasks WHERE id=?1", &[&id])?.ok_or("Checklist item not found")?;
        let date = s(a, "date")?;
        let d = parse(&date)?;
        if d > dates::today() {
            return Err("The date the work was done cannot be in the future".into());
        }
        let sim = vstr(&t, "sim_id");
        let note = so(a, "note");
        self.tx(|app| {
            app.complete_tasks(&sim, &[id], None, &date, a.get("f09"))?;
            if let Some(n) = &note {
                app.db()?.execute("UPDATE tasks SET note=?1 WHERE id=?2", params![n, id]).map_err(e)?;
            }
            Ok(json!({"ok": true}))
        })
    }

    /// Files the scanned form for a checklist item (closing it if it is still open).
    fn task_attach_scan(&mut self, a: &Value) -> R<Value> {
        let id = i(a, "id")?;
        let t = query_one(self.db()?, "SELECT t.*, p.f09_text FROM tasks t LEFT JOIN programme p ON p.sim_id=t.sim_id AND p.code=t.code WHERE t.id=?1", &[&id])?
            .ok_or("Checklist item not found")?;
        let replace_reason = so(a, "replace_reason").unwrap_or_default();
        let old_rec = t["record_id"].as_i64();
        if old_rec.is_some() && replace_reason.trim().len() < 5 {
            return Err("A scan is already filed for this item. Use Replace scan and say why.".into());
        }
        if vstr(&t, "status") == "na" {
            return Err("This item is marked not applicable. Reopen it first.".into());
        }
        let sim = vstr(&t, "sim_id");
        let rtype = vstr(&t, "rtype");
        let rt = crate::catalog::rtype(&rtype).ok_or("This item does not take a scan")?;
        let date = match so(a, "date") {
            Some(d) => d,
            None if vstr(&t, "status") == "done" => vstr(&t, "done_on"),
            None => ymd(dates::today()),
        };
        let d = parse(&date)?;
        if d > dates::today() {
            return Err("The date cannot be in the future".into());
        }
        let src = PathBuf::from(s(a, "path")?);
        let title = vstr(&t, "title");
        self.tx(|app| {
            let nr = NewRec {
                sim: Some(sim.clone()),
                rtype: rtype.clone(),
                form_ref: rt.form_ref.to_string(),
                title: title.clone(),
                date: date.clone(),
                period: vstr(&t, "month"),
                kind: "upload",
                status: "official",
                signed_of: None,
                supersedes: None,
                linked_entity: Some("task".into()),
                linked_id: Some(id.to_string()),
                notes: so(a, "notes"),
                orig_name: src.file_name().map(|x| x.to_string_lossy().to_string()),
                subfolder: None,
                root_folder: None,
            };
            let rid = app.file_from_path(&nr, &src)?;
            if let Some(old) = old_rec {
                // Wrong scan: it stays sealed in the vault as a voided record.
                app.db()?.execute("UPDATE records SET status='void', void_reason=?1 WHERE id=?2 AND status<>'void'", params![replace_reason, old]).map_err(e)?;
                app.db()?.execute("UPDATE tasks SET record_id=?1, updated_at=?2 WHERE id=?3", params![rid, dates::now_ts(), id]).map_err(e)?;
                app.log("task_scan_replaced", "task", &id.to_string(), json!({"task": title, "old_record": old, "record": rid, "reason": replace_reason}))?;
                return Ok(json!({"record_id": rid, "replaced": old}));
            }
            if vstr(&t, "status") == "open" {
                app.complete_tasks(&sim, &[id], Some(rid), &date, a.get("f09"))?;
            } else {
                app.db()?.execute("UPDATE tasks SET record_id=?1, updated_at=?2 WHERE id=?3", params![rid, dates::now_ts(), id]).map_err(e)?;
                app.log("task_scan_filed", "task", &id.to_string(), json!({"task": title, "record": rid}))?;
            }
            Ok(json!({"record_id": rid}))
        })
    }

    /// Marks a month as having no simulator sessions (or clears it).
    fn month_no_sessions(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let month = s(a, "month")?;
        let (y, m) = parse_month(&month)?;
        let on = bo(a, "on");
        let reason = format!("No simulator sessions in {}", month_name(&month));
        let now = dates::now_ts();
        let who = self.short_me();
        self.tx(|app| {
            app.ensure_tasks(&sim, &month)?;
            let mut changed = 0;
            if on {
                app.db()?
                    .execute("INSERT OR REPLACE INTO month_flags(sim_id,month,no_sessions,note,set_by,set_at) VALUES(?1,?2,1,?3,?4,?5)", params![sim, month, so(a, "note"), app.uname(), now])
                    .map_err(e)?;
                for code in SESSION_ITEMS {
                    changed += app
                        .db()?
                        .execute(
                            "UPDATE tasks SET status='na', na_reason=?1, done_by=?2, done_on=?3, updated_at=?4 WHERE sim_id=?5 AND month=?6 AND code=?7 AND status='open'",
                            params![reason, who, ymd(last_of(y, m).min(dates::today())), now, sim, month, code],
                        )
                        .map_err(e)?;
                }
                let has_rel: i64 = app.db()?.query_row("SELECT COUNT(*) FROM reliability WHERE sim_id=?1 AND month=?2", params![sim, month], |r| r.get(0)).map_err(e)?;
                if has_rel == 0 {
                    app.db()?
                        .execute(
                            "INSERT INTO reliability(sim_id,month,scheduled_h,actual_h,downtime_h,maint_h,sessions,sessions_lost,remarks,updated_by,updated_at) VALUES(?1,?2,0,0,0,0,0,0,?3,?4,?5)",
                            params![sim, month, format!("No simulator training sessions were scheduled or flown on {sim} in {}.", month_name(&month)), app.uname(), now],
                        )
                        .map_err(e)?;
                }
                app.log("month_no_sessions_set", "month", &format!("{sim}/{month}"), json!({"items_closed_na": changed, "note": so(a, "note")}))?;
            } else {
                app.db()?.execute("DELETE FROM month_flags WHERE sim_id=?1 AND month=?2", params![sim, month]).map_err(e)?;
                changed = app
                    .db()?
                    .execute(
                        "UPDATE tasks SET status='open', na_reason=NULL, done_by=NULL, done_on=NULL, updated_at=?1 WHERE sim_id=?2 AND month=?3 AND status='na' AND na_reason=?4",
                        params![now, sim, month, reason],
                    )
                    .map_err(e)?;
                app.log("month_no_sessions_cleared", "month", &format!("{sim}/{month}"), json!({"items_reopened": changed}))?;
            }
            Ok(json!({"ok": true, "changed": changed}))
        })
    }

    fn month_flags(&self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        let month = s(a, "month")?;
        Ok(json!(query_one(self.db()?, "SELECT * FROM month_flags WHERE sim_id=?1 AND month=?2 AND no_sessions=1", &[&sim, &month])?))
    }

    /// Everything the annual report and the dossier need for a period of months.
    fn report_data(&self, a: &Value) -> R<Value> {
        let sims: Vec<String> = a.get("sims").and_then(|v| v.as_array()).map(|x| x.iter().filter_map(|y| y.as_str().map(String::from)).collect()).unwrap_or_default();
        if sims.is_empty() {
            return Err("Choose at least one simulator".into());
        }
        let from = s(a, "from")?;
        let to = s(a, "to")?;
        let (fy, fm) = parse_month(&from)?;
        let (ty, tm) = parse_month(&to)?;
        if (fy, fm) > (ty, tm) {
            return Err("'From' is after 'To'".into());
        }
        let first = ymd(first_of(fy, fm));
        let last = ymd(last_of(ty, tm));
        let t = dates::today();
        let (ly, lm) = add_months(t.year(), t.month(), 1);
        let db = self.db()?;
        let mut out_sims = vec![];
        for sim in &sims {
            self.sim_exists(sim)?;
            let (mut y, mut m) = (fy, fm);
            while (y, m) <= (ty, tm) && (y, m) <= (ly, lm) {
                self.ensure_tasks(sim, &format!("{y}-{m:02}"))?;
                (y, m) = add_months(y, m, 1);
            }
            out_sims.push(json!({
                "sim": query_one(db, "SELECT * FROM sims WHERE id=?1", &[sim])?,
                "tasks": query(db, "SELECT t.*, p.sort FROM tasks t LEFT JOIN programme p ON p.sim_id=t.sim_id AND p.code=t.code WHERE t.sim_id=?1 AND t.month>=?2 AND t.month<=?3 ORDER BY t.month, p.sort, t.due_date", &[sim, &from, &to])?,
                "reliability": query(db, "SELECT * FROM reliability WHERE sim_id=?1 AND month>=?2 AND month<=?3 ORDER BY month", &[sim, &from, &to])?,
                "defects": query(db, "SELECT * FROM defects WHERE sim_id=?1 AND substr(raised_at,1,10)<=?3 AND (status<>'C' OR COALESCE(closed_date,'')>=?2) ORDER BY year, seq", &[sim, &first, &last])?,
                "records": query(db, "SELECT id, rtype, form_ref, title, activity_date, period, kind, status, signed_copy, signed_of, linked_id, notes, sha256, created_by FROM records WHERE sim_id=?1 AND activity_date>=?2 AND activity_date<=?3 AND status NOT IN ('void','superseded') AND rtype<>'DOC' ORDER BY activity_date, id", &[sim, &first, &last])?,
                "airac": query(db, "SELECT * FROM airac_updates WHERE sim_id=?1 AND installed_on>=?2 AND installed_on<=?3 ORDER BY installed_on", &[sim, &first, &last])?,
                "no_sessions": query(db, "SELECT month FROM month_flags WHERE sim_id=?1 AND month>=?2 AND month<=?3 AND no_sessions=1", &[sim, &from, &to])?,
                "documents": query(db, "SELECT * FROM documents WHERE applies_to=?1 AND status IN ('current','awaiting_caam') ORDER BY category, doc_no", &[sim])?,
            }));
        }
        let mut settings = serde_json::Map::new();
        for r in query(db, "SELECT k,v FROM settings", &[])? {
            settings.insert(vstr(&r, "k"), r["v"].clone());
        }
        let (seq, hash) = crate::audit::head(db)?;
        Ok(json!({
            "from": from, "to": to, "first": first, "last": last, "today": ymd(t),
            "sims": out_sims,
            "documents": query(db, "SELECT * FROM documents WHERE applies_to='ALL' AND status IN ('current','awaiting_caam') ORDER BY category, doc_no", &[])?,
            "users": query(db, "SELECT full_name, short_name, staff_id, position, role FROM users WHERE active=1 ORDER BY role, full_name", &[])?,
            "settings": settings,
            "last_integrity": query_one(db, "SELECT ts, ok FROM integrity_runs ORDER BY id DESC LIMIT 1", &[])?,
            "last_backup": query_one(db, "SELECT ts, files FROM backups WHERE ok=1 ORDER BY id DESC LIMIT 1", &[])?,
            "events": db.query_row("SELECT COUNT(*) FROM events WHERE ts>=?1 AND ts<=?2", params![first, format!("{last}T99")], |r| r.get::<_, i64>(0)).map_err(e)?,
            "seal": {"seq": seq, "hash": hash},
        }))
    }

    /// Saves a generated annual report or dossier (PDF) in 09_Reports_and_Dossiers.
    fn report_save(&mut self, a: &Value) -> R<Value> {
        let kind = s(a, "kind")?;
        let form_ref = match kind.as_str() {
            "annual" => "FRS-ANNUAL-REPORT",
            "dossier" => "FRS-CAAM-DOSSIER",
            _ => return Err("Unknown report kind".into()),
        };
        let sims: Vec<String> = a.get("sims").and_then(|v| v.as_array()).map(|x| x.iter().filter_map(|y| y.as_str().map(String::from)).collect()).unwrap_or_default();
        let to = s(a, "to")?;
        let (ty, _) = parse_month(&to)?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(s(a, "b64")?.as_bytes()).map_err(|_| "Report file is not valid".to_string())?;
        if !bytes.starts_with(b"%PDF") {
            return Err("Report is not a PDF".into());
        }
        let today = ymd(dates::today());
        self.tx(|app| {
            let nr = NewRec {
                sim: if sims.len() == 1 { Some(sims[0].clone()) } else { None },
                rtype: "REPORT".into(),
                form_ref: form_ref.into(),
                title: s(a, "title")?,
                date: today.clone(),
                period: to.clone(),
                kind: "generated",
                status: "official",
                signed_of: None,
                supersedes: None,
                linked_entity: Some(kind.clone()),
                linked_id: Some(format!("{}..{}", s(a, "from")?, to)),
                notes: Some(json!({"sims": sims, "from": so(a, "from"), "to": to}).to_string()),
                orig_name: None,
                subfolder: None,
                root_folder: Some(format!("09_Reports_and_Dossiers/{ty}")),
            };
            let id = app.file_from_bytes(&nr, &bytes, "pdf")?;
            Ok(json!({"record_id": id}))
        })
    }
}
