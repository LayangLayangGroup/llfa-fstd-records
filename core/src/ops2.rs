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
            "dir_scan" => self.dir_scan(a),
            "temp_write" => self.temp_write(a),
            "hours_import" => self.hours_import(a),
            "hours_summary" => self.hours_summary(a),
            "doc_group_rename" => self.doc_group_rename(a),
            "hours_year" => self.hours_year(a),
            "records_reorganise" => self.records_reorganise(a),
            _ => Err(format!("Unknown command: {cmd}")),
        }
    }

    /// Lists the files under a folder (sub-folders included), for folder imports.
    fn dir_scan(&self, a: &Value) -> R<Value> {
        let root = PathBuf::from(s(a, "path")?);
        if !root.is_dir() {
            return Err(format!("Folder not found: {}", root.display()));
        }
        let exts: Vec<String> = a.get("exts").and_then(|v| v.as_array()).map(|x| x.iter().filter_map(|e| e.as_str().map(|s| s.to_lowercase())).collect()).unwrap_or_default();
        let mut out = vec![];
        let mut stack = vec![(root.clone(), 0usize)];
        while let Some((d, depth)) = stack.pop() {
            let mut ents: Vec<_> = std::fs::read_dir(&d).map_err(|x| format!("Cannot read {}: {x}", d.display()))?.filter_map(|x| x.ok()).collect();
            ents.sort_by_key(|x| x.file_name());
            for ent in ents {
                let p = ent.path();
                let name = ent.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || name.starts_with("~$") || name.eq_ignore_ascii_case("desktop.ini") || name.eq_ignore_ascii_case("thumbs.db") {
                    continue;
                }
                if p.is_dir() {
                    if depth < 8 {
                        stack.push((p, depth + 1));
                    }
                    continue;
                }
                let ext = p.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
                if !exts.is_empty() && !exts.contains(&ext) {
                    continue;
                }
                let rel = p.strip_prefix(&root).map(|x| x.to_string_lossy().replace('\\', "/")).unwrap_or_else(|_| name.clone());
                let md = ent.metadata().ok();
                out.push(json!({"path": p.to_string_lossy(), "rel": rel, "name": name, "size": md.as_ref().map(|m| m.len()),
                    "mtime": md.and_then(|m| m.modified().ok()).map(|t| chrono::DateTime::<chrono::Local>::from(t).format("%Y-%m-%d").to_string())}));
                if out.len() >= 5000 {
                    return Err("More than 5000 files in this folder. Choose a smaller folder.".into());
                }
            }
        }
        out.sort_by(|x, y| vstr(x, "rel").to_lowercase().cmp(&vstr(y, "rel").to_lowercase()));
        Ok(json!({"root": root.to_string_lossy(), "folder": root.file_name().map(|x| x.to_string_lossy().to_string()), "files": out}))
    }

    /// One year month by month for each simulator: hours, sessions, and the F07 figures
    /// (scheduled, downtime, lost sessions) where an F07 exists. Sessions are listed per day.
    fn hours_year(&self, a: &Value) -> R<Value> {
        let year = crate::io(a, "year").ok_or("Year is required")?;
        let like = format!("{year}-%");
        let sims = query(self.db()?, "SELECT id, short FROM sims WHERE active=1 ORDER BY sort", &[])?;
        let mut out = vec![];
        for sm in sims {
            let id = vstr(&sm, "id");
            let hrs = query(self.db()?, "SELECT month, hours, sessions, source, sessions_json FROM sim_hours WHERE sim_id=?1 AND month LIKE ?2", &[&id, &like])?;
            let rel = query(self.db()?, "SELECT * FROM reliability WHERE sim_id=?1 AND month LIKE ?2", &[&id, &like])?;
            let mut months = vec![];
            for m in 1..=12 {
                let mk = format!("{year}-{m:02}");
                let h = hrs.iter().find(|r| vstr(r, "month") == mk);
                let r = rel.iter().find(|r| vstr(r, "month") == mk);
                let hours = h.and_then(|x| x["hours"].as_f64()).or_else(|| r.and_then(|x| x["actual_h"].as_f64()));
                let sessions = h.and_then(|x| x["sessions"].as_i64()).or_else(|| r.and_then(|x| x["sessions"].as_i64()));
                let list = h.and_then(|x| x["sessions_json"].as_str()).or_else(|| r.and_then(|x| x["sessions_json"].as_str())).and_then(|t| serde_json::from_str::<Value>(t).ok());
                let sched = r.and_then(|x| x["scheduled_h"].as_f64());
                let down = r.and_then(|x| x["downtime_h"].as_f64());
                let ta = match (sched, down) { (Some(sc), Some(d)) if sc > 0.0 => Some((sc - d) / sc * 100.0), _ => None };
                months.push(json!({"month": mk, "hours": hours, "sessions": sessions, "source": h.map(|x| x["source"].clone()).unwrap_or_else(|| if r.is_some() { json!("F07") } else { Value::Null }),
                    "scheduled_h": sched, "downtime_h": down, "sessions_lost": r.and_then(|x| x["sessions_lost"].as_i64()), "ta": ta, "list": list}));
            }
            out.push(json!({"sim": id, "short": sm["short"], "months": months}));
        }
        Ok(json!({"year": year, "sims": out}))
    }

    /// Moves monthly records filed under an older folder layout into the current one
    /// (Hand_Filled_Forms / Monthly_Reports inside each month). Each file is checked against
    /// its fingerprint before and after the move; nothing is copied or deleted.
    fn records_reorganise(&mut self, a: &Value) -> R<Value> {
        let dry = crate::bo(a, "dry_run");
        const MONTHLY: [&str; 9] = ["F01", "F02", "F03", "F04", "F06", "SUBJ", "F07", "F09", "FLOG"];
        let recs = query(self.db()?, "SELECT id, sim_id, rtype, activity_date, period, rel_path, sha256 FROM records WHERE sim_id IS NOT NULL", &[])?;
        let mut plan = vec![];
        for r in recs {
            let rtype = vstr(&r, "rtype");
            if !MONTHLY.contains(&rtype.as_str()) {
                continue;
            }
            let sim = vstr(&r, "sim_id");
            let Ok(d) = parse(&vstr(&r, "activity_date")) else { continue };
            let want = self.record_dir_pub(&sim, &rtype, d, &vstr(&r, "period"))?;
            let src = self.abs(&vstr(&r, "rel_path"))?;
            if src.parent() == Some(want.as_path()) {
                continue;
            }
            plan.push((r, src, want));
        }
        if dry {
            return Ok(json!({"to_move": plan.len(), "files": plan.iter().map(|(r, s, w)| json!({"id": r["id"], "from": s.to_string_lossy(), "to": w.to_string_lossy()})).collect::<Vec<_>>()}));
        }
        let mut moved = 0;
        let mut problems = vec![];
        for (r, src, want) in plan {
            let id = r["id"].as_i64().unwrap_or(0);
            if !src.is_file() {
                problems.push(format!("{}: file not found", format!("R{id:06}")));
                continue;
            }
            match crate::vault::sha256_file(&src) {
                Ok((sha, _)) if sha == vstr(&r, "sha256") => {}
                _ => {
                    problems.push(format!("{}: file does not match its fingerprint, left where it is", format!("R{id:06}")));
                    continue;
                }
            }
            let dest = want.join(src.file_name().unwrap_or_default());
            if dest.exists() {
                problems.push(format!("{}: a file with the same name is already in the new folder", format!("R{id:06}")));
                continue;
            }
            std::fs::create_dir_all(&want).map_err(e)?;
            if let Err(x) = std::fs::rename(&src, &dest) {
                problems.push(format!("{}: could not move ({x})", format!("R{id:06}")));
                continue;
            }
            let (sha2, _) = crate::vault::sha256_file(&dest)?;
            if sha2 != vstr(&r, "sha256") {
                let _ = std::fs::rename(&dest, &src);
                problems.push(format!("{}: check after moving failed, moved back", format!("R{id:06}")));
                continue;
            }
            let old_rel = vstr(&r, "rel_path");
            let new_rel = self.rel(&dest)?;
            self.tx(|app| {
                app.db()?
                    .execute("INSERT INTO record_moves(record_id,from_rel,to_rel,sha256,moved_by,moved_at) VALUES(?1,?2,?3,?4,?5,?6)", params![id, old_rel, new_rel, sha2, app.uname(), dates::now_ts()])
                    .map_err(e)?;
                app.db()?.execute("UPDATE records SET rel_path=?1 WHERE id=?2", params![new_rel, id]).map_err(e)?;
                app.db()?.execute("UPDATE record_files SET rel_path=?1 WHERE record_id=?2 AND rel_path=?3", params![new_rel, id, old_rel]).map_err(e)?;
                app.log("record_moved", "record", &id.to_string(), json!({"from": old_rel, "to": new_rel, "sha256": sha2, "reason": "Folder layout: hand-filled forms and monthly reports in their own month folders"}))?;
                Ok(())
            })?;
            moved += 1;
            // Tidy: an old month folder left empty is removed (only if empty)
            if let Some(p) = src.parent() {
                let _ = std::fs::remove_dir(p);
            }
        }
        Ok(json!({"moved": moved, "problems": problems}))
    }

    /// FRS 2.4.3, once: defects raised under the old department-wide numbering (D-2026-003)
    /// take their simulator's own number for the qualification year they were raised in
    /// (SEP-2026-001). The old ID is kept in `former_id`, every change is in the audit trail,
    /// linked records follow the new ID, and their files move to the new defect folder
    /// (fingerprint checked before and after; a file that fails the check stays where it is).
    pub fn defects_renumber_legacy(&self) -> R<Value> {
        let sims: Vec<String> = query(self.db()?, "SELECT id FROM sims", &[])?.into_iter().map(|r| vstr(&r, "id")).collect();
        let mut done = vec![];
        let mut problems: Vec<String> = vec![];
        for sim in sims {
            let prefix = self.defect_prefix_pub(&sim)?;
            let all = query(self.db()?, "SELECT id, raised_at FROM defects WHERE sim_id=?1 ORDER BY substr(raised_at,1,10), created_at, id", &[&sim])?;
            let mut used: std::collections::HashSet<String> = all.iter().map(|d| vstr(d, "id")).filter(|i| i.starts_with(&format!("{prefix}-"))).collect();
            for d in all {
                let old = vstr(&d, "id");
                if old.starts_with(&format!("{prefix}-")) {
                    continue;
                }
                let Ok(rd) = parse(vstr(&d, "raised_at").get(0..10).unwrap_or("")) else { continue };
                let (qy, _, _) = self.qyear_of(&sim, rd)?;
                let mut seq = 1;
                let mut new = format!("{prefix}-{qy}-{seq:03}");
                while used.contains(&new) || self.db()?.query_row("SELECT COUNT(*) FROM defects WHERE id=?1", [&new], |r| r.get::<_, i64>(0)).map_err(e)? > 0 {
                    seq += 1;
                    new = format!("{prefix}-{qy}-{seq:03}");
                }
                used.insert(new.clone());
                let recs = query(self.db()?, "SELECT id, rel_path, sha256 FROM records WHERE linked_entity='defect' AND linked_id=?1", &[&old])?;
                self.tx(|app| {
                    app.db()?.execute("UPDATE defects SET id=?1, year=?2, seq=?3, former_id=?4, updated_at=?5 WHERE id=?4", params![new, qy, seq, old, dates::now_ts()]).map_err(e)?;
                    app.db()?.execute("UPDATE records SET linked_id=?1 WHERE linked_entity='defect' AND linked_id=?2", params![new, old]).map_err(e)?;
                    app.log("defect_renumbered", "defect", &new, json!({"from": old, "to": new, "reason": "Each simulator numbers its own defects per qualification year (FRS 2.4.3)"}))?;
                    Ok(())
                })?;
                // Files of the linked records (F08 forms) move from .../<old>/ to .../<new>/
                for r in recs {
                    let id = r["id"].as_i64().unwrap_or(0);
                    let old_rel = vstr(&r, "rel_path");
                    let norm = old_rel.replace('\\', "/");
                    let seg = format!("/{old}/");
                    if !norm.contains(&seg) {
                        continue;
                    }
                    let src = self.abs(&old_rel)?;
                    let dest = self.abs(&norm.replacen(&seg, &format!("/{new}/"), 1))?;
                    let ok = src.is_file() && !dest.exists() && matches!(crate::vault::sha256_file(&src), Ok((sh, _)) if sh == vstr(&r, "sha256"));
                    if !ok {
                        problems.push(format!("R{id:06}: left in the {old} folder (file missing, changed, or already in the new folder)"));
                        continue;
                    }
                    if let Some(p) = dest.parent() {
                        std::fs::create_dir_all(p).map_err(e)?;
                    }
                    if let Err(x) = std::fs::rename(&src, &dest) {
                        problems.push(format!("R{id:06}: could not move ({x})"));
                        continue;
                    }
                    let (sha2, _) = crate::vault::sha256_file(&dest)?;
                    if sha2 != vstr(&r, "sha256") {
                        let _ = std::fs::rename(&dest, &src);
                        problems.push(format!("R{id:06}: check after moving failed, moved back"));
                        continue;
                    }
                    let new_rel = self.rel(&dest)?;
                    self.tx(|app| {
                        app.db()?
                            .execute("INSERT INTO record_moves(record_id,from_rel,to_rel,sha256,moved_by,moved_at) VALUES(?1,?2,?3,?4,?5,?6)", params![id, old_rel, new_rel, sha2, app.uname(), dates::now_ts()])
                            .map_err(e)?;
                        app.db()?.execute("UPDATE records SET rel_path=?1 WHERE id=?2", params![new_rel, id]).map_err(e)?;
                        app.db()?.execute("UPDATE record_files SET rel_path=?1 WHERE record_id=?2 AND rel_path=?3", params![new_rel, id, old_rel]).map_err(e)?;
                        app.log("record_moved", "record", &id.to_string(), json!({"from": old_rel, "to": new_rel, "sha256": sha2, "reason": format!("Defect {old} renumbered {new}")}))?;
                        Ok(())
                    })?;
                    if let Some(p) = src.parent() {
                        let _ = std::fs::remove_dir(p);
                    }
                }
                done.push(json!({"from": old, "to": new}));
            }
        }
        Ok(json!({"renumbered": done, "problems": problems}))
    }

    /// Renames a library group (every document in it); each change is in the audit trail.
    fn doc_group_rename(&mut self, a: &Value) -> R<Value> {
        let from = s(a, "from")?;
        let to = s(a, "to")?.trim().to_string();
        if to.is_empty() {
            return Err("Enter the new group name".into());
        }
        if to.chars().count() > 80 {
            return Err("Keep the group name under 80 characters".into());
        }
        self.tx(|app| {
            let n = app.db()?.execute("UPDATE documents SET grp=?1 WHERE grp=?2", params![to, from]).map_err(e)?;
            app.log("doc_group_renamed", "document", &from, json!({"from": from, "to": to, "documents": n}))?;
            Ok(json!({"ok": true, "documents": n}))
        })
    }

    /// Writes bytes made in the app (pages split from a scan) to a temporary file, for filing.
    fn temp_write(&self, a: &Value) -> R<Value> {
        let bytes = base64::engine::general_purpose::STANDARD.decode(s(a, "b64")?.as_bytes()).map_err(|_| "File data is not valid".to_string())?;
        let name: String = s(a, "name")?.chars().map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { '_' } else { c }).collect();
        let dir = std::env::temp_dir().join("frs-split").join(format!("{}", dates::now_ts().replace([':', ' ', '+'], "")));
        std::fs::create_dir_all(&dir).map_err(e)?;
        let p = dir.join(name.trim());
        std::fs::write(&p, &bytes).map_err(e)?;
        Ok(json!({"path": p.to_string_lossy()}))
    }

    /// Records the hours flown on a simulator in one month (from a Flight Logger report).
    fn hours_import(&mut self, a: &Value) -> R<Value> {
        let sim = s(a, "sim")?;
        self.sim_exists(&sim)?;
        let month = s(a, "month")?;
        let (y, m) = parse_month(&month)?;
        let hours = crate::fo(a, "hours").ok_or("Hours are required")?;
        if !(0.0..=744.0).contains(&hours) {
            return Err("Hours must be between 0 and 744 in a month".into());
        }
        let sessions = crate::io(a, "sessions");
        let source = so(a, "source").unwrap_or_else(|| "Flight Logger report".into());
        let old = query_one(self.db()?, "SELECT * FROM sim_hours WHERE sim_id=?1 AND month=?2", &[&sim, &month])?;
        if old.is_some() && !bo(a, "replace") {
            return Err(format!("{} already has hours recorded for {}", sim, month_name(&month)));
        }
        self.tx(|app| {
            let mut rid = old.as_ref().and_then(|o| o["record_id"].as_i64());
            if let Some(p) = so(a, "path") {
                let src = PathBuf::from(&p);
                let last = last_of(y, m);
                let date = std::cmp::min(last, dates::today());
                let nr = NewRec {
                    sim: Some(sim.clone()),
                    rtype: "FLOG".into(),
                    form_ref: "FLIGHTLOGGER".into(),
                    title: so(a, "report_title").unwrap_or_else(|| format!("Flight Logger report {}", month_name(&month))),
                    date: so(a, "report_date").filter(|d| d.as_str() <= ymd(dates::today()).as_str()).unwrap_or_else(|| ymd(date)),
                    period: so(a, "report_period").unwrap_or_else(|| month.clone()),
                    kind: "upload",
                    status: "official",
                    signed_of: None,
                    supersedes: None,
                    linked_entity: Some("hours".into()),
                    linked_id: Some(month.clone()),
                    notes: so(a, "notes"),
                    orig_name: src.file_name().map(|x| x.to_string_lossy().to_string()),
                    subfolder: None,
                    root_folder: None,
                };
                let (sha, _) = crate::vault::sha256_file(&src)?;
                let dup = query_one(app.db()?, "SELECT id FROM records WHERE sha256=?1 AND sim_id=?2 AND status<>'void'", &[&sha, &sim])?;
                rid = match dup {
                    Some(d) => d["id"].as_i64(),
                    None => Some(app.file_from_path(&nr, &src)?),
                };
            }
            app.db()?
                .execute(
                    "INSERT OR REPLACE INTO sim_hours(sim_id,month,hours,sessions,source,record_id,sessions_json,updated_by,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                    params![sim, month, hours, sessions, source, rid, a.get("sessions_list").map(|v| v.to_string()), app.uname(), dates::now_ts()],
                )
                .map_err(e)?;
            app.log(
                if old.is_some() { "hours_corrected" } else { "hours_recorded" },
                "hours",
                &format!("{sim}/{month}"),
                json!({"sim": sim, "month": month, "hours": hours, "sessions": sessions, "source": source, "record": rid, "was": old.as_ref().map(|o| o["hours"].clone())}),
            )?;
            Ok(json!({"ok": true, "record_id": rid}))
        })
    }

    /// Hours flown per simulator: total since first use, this month, and month by month.
    fn hours_summary(&self, a: &Value) -> R<Value> {
        let month = so(a, "month").unwrap_or_else(|| month_key(dates::today()));
        let sims = query(self.db()?, "SELECT id, short, label FROM sims WHERE active=1 ORDER BY sort", &[])?;
        let mut out = vec![];
        for sm in sims {
            let id = vstr(&sm, "id");
            // The hours log, completed by any F07 month not in it
            let rows = query(
                self.db()?,
                "SELECT month, hours, sessions, source, record_id FROM sim_hours WHERE sim_id=?1
                 UNION ALL
                 SELECT month, actual_h AS hours, sessions, 'F07' AS source, source_record AS record_id FROM reliability r
                   WHERE r.sim_id=?1 AND r.actual_h IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sim_hours h WHERE h.sim_id=r.sim_id AND h.month=r.month)
                 ORDER BY month",
                &[&id],
            )?;
            let total: f64 = rows.iter().filter_map(|r| r["hours"].as_f64()).sum();
            let sessions: i64 = rows.iter().filter_map(|r| r["sessions"].as_i64()).sum();
            let this: f64 = rows.iter().filter(|r| vstr(r, "month") == month).filter_map(|r| r["hours"].as_f64()).sum();
            let year = &month[0..4];
            let ytd: f64 = rows.iter().filter(|r| vstr(r, "month").starts_with(year) && vstr(r, "month") <= month).filter_map(|r| r["hours"].as_f64()).sum();
            let flown: Vec<&Value> = rows.iter().filter(|r| r["hours"].as_f64().unwrap_or(0.0) > 0.0).collect();
            let avg = if flown.is_empty() { 0.0 } else { flown.iter().filter_map(|r| r["hours"].as_f64()).sum::<f64>() / flown.len() as f64 };
            out.push(json!({"sim": id, "short": sm["short"], "label": sm["label"], "total_h": total + 0.0, "sessions": sessions, "month": month, "month_h": this + 0.0, "ytd_h": ytd + 0.0,
                "avg_h": avg, "first_month": rows.first().map(|r| r["month"].clone()), "months": rows}));
        }
        Ok(json!(out))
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
        if d > dates::latest_entry_date() {
            return Err("The date the work was done cannot be after the end of this month".into());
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
        if d > dates::latest_entry_date() {
            return Err("The date cannot be after the end of this month".into());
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
                "defects": query(db, "SELECT * FROM defects WHERE sim_id=?1 AND substr(raised_at,1,10)<=?3 AND (status<>'C' OR COALESCE(closed_date,'')>=?2) ORDER BY substr(raised_at,1,10), created_at, id", &[sim, &first, &last])?,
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
