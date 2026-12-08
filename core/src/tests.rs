//! End-to-end test: a month of Simulator Department work run through the core.

use super::*;
use base64::Engine;
use serde_json::json;
use std::fs;

fn ok(app: &mut App, cmd: &str, a: Value) -> Value {
    match app.call(cmd, &a) {
        Ok(v) => v,
        Err(x) => panic!("{cmd} failed: {x}\nargs: {a}"),
    }
}
fn err(app: &mut App, cmd: &str, a: Value) -> String {
    match app.call(cmd, &a) {
        Ok(v) => panic!("{cmd} should have failed, got {v}"),
        Err(x) => x,
    }
}

fn make_pdf(dir: &Path, name: &str, body: &str) -> String {
    let p = dir.join(name);
    fs::write(&p, format!("%PDF-1.4\n% {body}\n%%EOF\n")).unwrap();
    p.to_string_lossy().to_string()
}

#[test]
fn full_month_and_tamper_detection() {
    let tmp = tempfile::tempdir().unwrap();
    let cfg = tmp.path().join("cfg");
    let root = tmp.path().join("records");
    let inbox = tmp.path().join("inbox");
    fs::create_dir_all(&inbox).unwrap();

    let mut app = App::new(cfg.clone());
    // Commands need a records folder and a signed-in user.
    assert!(err(&mut app, "dashboard", json!({})).contains("sign in"));
    ok(&mut app, "setup_root", json!({"root": root.to_string_lossy(), "programme_start": "2026-11"}));
    assert!(root.join("TRC5000-P2834-014/02_Monthly_Records").is_dir());
    assert!(root.join("01_Organisation/Form_Masters").is_dir());
    assert!(root.join("README_FOR_AUDITORS.txt").is_file());
    let st = ok(&mut app, "create_first_admin", json!({"username": "shakirin", "full_name": "Mohamad Shakirin b Abdullah", "short_name": "Shakirin", "staff_id": "IPH081", "position": "Simulator Manager", "password": "Layang2026!"}));
    assert_eq!(st["user"]["role"], "manager");

    // Weak passwords and a second "first admin" are refused.
    assert!(err(&mut app, "user_create", json!({"username": "tech1", "full_name": "New Tech", "password": "short"})).contains("8 characters"));
    assert!(err(&mut app, "create_first_admin", json!({"username": "x", "full_name": "x", "password": "12345678"})).contains("already exists"));

    let sim = "TRC5000-P2834-014";
    let tasks = ok(&mut app, "tasks_list", json!({"sim": sim, "month": "2026-11"}));
    let arr = tasks.as_array().unwrap();
    let count = |code: &str| arr.iter().filter(|t| t["code"] == code).count();
    assert_eq!(count("WEEKLY"), 5, "five Mondays in Nov 2026");
    assert_eq!(count("MONTHLY"), 1);
    assert_eq!(count("QTR"), 1);
    assert_eq!(count("SEMI"), 1);
    assert_eq!(count("QTG"), 1);
    assert_eq!(count("AIRAC"), 1);
    let qtg_task = arr.iter().find(|t| t["code"] == "QTG").unwrap();
    assert!(qtg_task["title"].as_str().unwrap().contains("Q2 2026/27"), "{}", qtg_task["title"]);
    assert_eq!(qtg_task["window_start"], "2026-09-01");
    let airac_task = arr.iter().find(|t| t["code"] == "AIRAC").unwrap();
    assert_eq!(airac_task["period_key"], "2612");

    // File the weekly checks as the user listed them.
    for d in ["2026-11-02", "2026-11-10", "2026-11-16", "2026-11-23", "2026-11-30"] {
        let cands = ok(&mut app, "task_candidates", json!({"sim": sim, "rtype": "F01", "date": d}));
        let tid = cands[0]["id"].as_i64().unwrap();
        let f = make_pdf(&inbox, &format!("weekly_{d}.pdf"), d);
        let r = ok(&mut app, "record_import", json!({"sim": sim, "rtype": "F01", "path": f, "date": d, "task_ids": [tid], "f09": {"work": "Weekly Check", "comments": "Satisfied"}}));
        assert_eq!(r["tasks_done"].as_array().unwrap().len(), 1);
    }
    // 30 Nov: Monthly, 3 Month (+6 Month on the same F03), Subjective test.
    let t = ok(&mut app, "tasks_list", json!({"sim": sim, "month": "2026-11"}));
    let id_of = |code: &str| t.as_array().unwrap().iter().find(|x| x["code"] == code).unwrap()["id"].as_i64().unwrap();
    let f = make_pdf(&inbox, "monthly.pdf", "monthly");
    ok(&mut app, "record_import", json!({"sim": sim, "rtype": "F02", "path": f, "date": "2026-11-30", "task_ids": [id_of("MONTHLY")], "f09": {"work": "Monthly Check"}}));
    let f = make_pdf(&inbox, "f03.pdf", "3-6 month");
    ok(&mut app, "record_import", json!({"sim": sim, "rtype": "F03", "path": f, "date": "2026-11-30", "task_ids": [id_of("QTR"), id_of("SEMI")], "f09": {"work": "3 Month Check"}}));
    let f = make_pdf(&inbox, "subj.pdf", "subjective");
    ok(&mut app, "record_import", json!({"sim": sim, "rtype": "SUBJ", "path": f, "date": "2026-11-30", "task_ids": [id_of("SUBJ")], "f09": {"work": "Subjective Test"}}));
    // Closing the same task twice is refused.
    let f = make_pdf(&inbox, "dup.pdf", "dup");
    assert!(err(&mut app, "record_import", json!({"sim": sim, "rtype": "F02", "path": f, "date": "2026-11-30", "task_ids": [id_of("MONTHLY")]})).contains("already closed"));

    // AIRAC 2612.
    let f = make_pdf(&inbox, "navigraph.pdf", "navigraph 2612");
    ok(&mut app, "airac_record", json!({"sim": sim, "cycle": "2612", "installed_on": "2026-11-26", "path": f, "task_ids": [id_of("AIRAC")], "f09": {"work": "AIRAC Update (Cycle 2612)"}}));
    assert!(err(&mut app, "airac_record", json!({"sim": sim, "cycle": "2612", "installed_on": "2026-11-26"})).contains("already recorded"));
    assert!(err(&mut app, "airac_record", json!({"sim": sim, "cycle": "2699", "installed_on": "2026-11-26"})).contains("not a valid AIRAC"));

    // QTG run folder from QRT.
    let run = inbox.join("TRC5000_2026-11-20_1221_Run");
    fs::create_dir_all(run.join("QTG Plots")).unwrap();
    fs::write(run.join("QRT_run_record.json"), json!({"tool": "LLFA QRT v0.2", "device": sim, "purpose": "Recurrent QTG (quarterly block)",
        "mqtgReference": {"identical": 30, "total": 30, "different": [], "missing": []}, "runFindings": [],
        "quarters": {"Q2": {"from": "x", "to": "y", "tests": [{"ref": "2c(5a)", "test": "Longitudinal Trim", "status": "OK", "csfstdResult": "PASS"}]}}}).to_string()).unwrap();
    fs::write(run.join("QTG Plots/plot1.pdf"), "%PDF-1.4 plot").unwrap();
    fs::write(run.join("QRT_F03A_draft_Q2.html"), "<html>F03A</html>").unwrap();
    let info = ok(&mut app, "qtg_inspect", json!({"folder": run.to_string_lossy()}));
    assert_eq!(info["files"], 3);
    // Picking a folder inside the run, or the folder that holds it, still finds the run.
    let sub = ok(&mut app, "qtg_inspect", json!({"folder": run.join("QTG Plots").to_string_lossy()}));
    assert_eq!(sub["folder"], info["folder"]);
    let up = ok(&mut app, "qtg_inspect", json!({"folder": inbox.to_string_lossy()}));
    assert_eq!(up["folder"], info["folder"]);
    let raw = tmp.path().join("NyaPlane_copy");
    fs::create_dir_all(raw.join("QTG Data")).unwrap();
    assert!(err(&mut app, "qtg_inspect", json!({"folder": raw.to_string_lossy()})).contains("not been archived by QRT"));
    assert!(info["has_f03a"].as_bool().unwrap());
    assert!(err(&mut app, "qtg_file", json!({"sim": "TRC4000-C172G-31", "folder": run.to_string_lossy(), "date": "2026-11-19", "block": "Q2"})).contains("not TRC4000"));
    let q = ok(&mut app, "qtg_file", json!({"sim": sim, "folder": run.to_string_lossy(), "date": "2026-11-19", "block": "Q2", "task_ids": [id_of("QTG")], "f09": {"work": "QTG Run (Q2)", "comments": "Completed - see QTG report"}}));
    assert_eq!(q["files"], 4);

    // F09 lines come out in date order.
    let lines = ok(&mut app, "activities_list", json!({"sim": sim, "month": "2026-11"}));
    let works: Vec<String> = lines.as_array().unwrap().iter().map(|l| format!("{} {}", l["date"].as_str().unwrap(), l["work"].as_str().unwrap())).collect();
    assert_eq!(works.len(), 10, "{works:?}");
    assert_eq!(works[0], "2026-11-02 Weekly Check");
    assert_eq!(works[3], "2026-11-19 QTG Run (Q2)");
    assert_eq!(works[5], "2026-11-26 AIRAC Update (Cycle 2612)");

    // Defect lifecycle with the CAAM-notification and close-out rules.
    let d = ok(&mut app, "defect_create", json!({"sim": sim, "raised_at": "2026-11-12T09:30", "reported_by": "Capt. Norzi Azman (CFI)", "source": "Flight Session", "severity": "M", "description": "Left PFD blank after start", "system": "Avionics / PFD", "impact": "L", "caam_required": true}));
    let did = d["id"].as_str().unwrap().to_string();
    assert_eq!(did, "MEP-2026-001", "each simulator numbers its own defects");
    let r = err(&mut app, "defect_update", json!({"id": did, "status": "C", "fields": {"corrective": "Reseated DVI cable", "performed_by": "Mohamad Shakirin", "action_at": "2026-11-12T14:00", "back_in_service": "2026-11-12T15:00", "released_by": "Mohamad Shakirin", "downtime_h": 2.5, "released": true}}));
    assert!(r.contains("CAAM notification"), "{r}");
    ok(&mut app, "defect_update", json!({"id": did, "status": "C", "fields": {"caam_ref": "CAAM/FSTD/2026/11", "caam_date": "2026-11-12", "corrective": "Reseated DVI cable", "performed_by": "Mohamad Shakirin", "action_at": "2026-11-12T14:00", "back_in_service": "2026-11-12T15:00", "released_by": "Mohamad Shakirin", "downtime_h": "2.5", "released": true}}));
    assert!(err(&mut app, "defect_update", json!({"id": did, "fields": {"description": "edited"}})).contains("closed"));
    let d2 = ok(&mut app, "defect_create", json!({"sim": sim, "raised_at": "2026-12-01", "reported_by": "Shakirin", "severity": "m", "description": "IOS lamp", "impact": "N"}));
    assert_eq!(d2["id"], "MEP-2026-002", "IDs are sequential and never reused");
    let d4 = ok(&mut app, "defect_create", json!({"sim": "TRC4000-C172G-31", "raised_at": "2026-11-20", "reported_by": "Shakirin", "severity": "m", "description": "Parking brake", "impact": "N"}));
    assert_eq!(d4["id"], "SEP-2026-001", "TRC4000 has its own sequence");
    let d0 = ok(&mut app, "defect_create", json!({"sim": "TRC4000-C172G-31", "raised_at": "2026-05-20", "reported_by": "Shakirin", "severity": "m", "description": "Old fault", "impact": "N"}));
    assert_eq!(d0["id"], "SEP-2025-001", "May 2026 belongs to qualification year 2025/26 (starts 1 June)");
    // One register per simulator per qualification year (1 Jun 2026 - 31 May 2027).
    let reg = ok(&mut app, "defect_register", json!({"sim": sim, "year": 2026}));
    assert_eq!(reg["label"], "2026/27");
    assert_eq!(reg["from"], "2026-06-01");
    assert_eq!(reg["to"], "2027-05-31");
    assert_eq!(reg["period"], "2026-06");
    assert_eq!(reg["defects"].as_array().unwrap().len(), 2, "only TRC5000 defects");
    assert_eq!(reg["summary"]["opened"], 2);
    assert_eq!(reg["summary"]["closed"], 1);
    assert_eq!(reg["summary"]["carried"], 1);
    let reg4 = ok(&mut app, "defect_register", json!({"sim": "TRC4000-C172G-31", "year": 2026}));
    let ids4: Vec<&str> = reg4["defects"].as_array().unwrap().iter().map(|d| d["id"].as_str().unwrap()).collect();
    assert_eq!(ids4, vec!["SEP-2025-001", "SEP-2026-001"], "an open defect from last year is carried into this year's register");
    assert_eq!(reg4["summary"]["carried_in"], 1);
    assert_eq!(reg4["summary"]["opened"], 1);
    // Each new F08A revision for the year supersedes the earlier ones, signed or not.
    let rpdf = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.7 register");
    // An old monthly F08A for June 2026 (same period key) must never be superseded by the yearly register.
    let june = ok(&mut app, "record_save_generated", json!({"sim": sim, "rtype": "F07", "period": "2026-06", "date": "2026-07-05", "status": "signed", "b64": rpdf}));
    app.db().unwrap().execute("UPDATE records SET rtype='F08A', title='Master Defect Register June 2026' WHERE id=?1", [june["record_id"].as_i64().unwrap()]).unwrap();
    // Its file name carries "Master-Defect-Register" (hyphens), as the real June 2026 F08A does.
    let jrel: String = app.db().unwrap().query_row("SELECT rel_path FROM records WHERE id=?1", [june["record_id"].as_i64().unwrap()], |r| r.get(0)).unwrap();
    let jnew = jrel.replace("LLFA-SIM-F07", "LLFA-SIM-F08A_Master-Defect-Register-June-2026");
    let jid = june["record_id"].as_i64().unwrap();
    let jold = std::path::PathBuf::from(ok(&mut app, "record_path", json!({"id": jid}))["path"].as_str().unwrap());
    std::fs::rename(&jold, jold.with_file_name(std::path::Path::new(&jnew.replace('\\', "/")).file_name().unwrap())).unwrap();
    let jsha: String = app.db().unwrap().query_row("SELECT sha256 FROM records WHERE id=?1", [jid], |r| r.get(0)).unwrap();
    app.db().unwrap().execute("INSERT INTO record_moves(record_id,from_rel,to_rel,sha256,moved_by,moved_at) VALUES(?1,?2,?3,?4,'test','2026-12-08')", rusqlite::params![jid, jrel, jnew, jsha]).unwrap();
    app.db().unwrap().execute("UPDATE records SET rel_path=?1 WHERE id=?2", rusqlite::params![jnew, jid]).unwrap();
    let r1 = ok(&mut app, "record_save_generated", json!({"sim": sim, "rtype": "F08A", "period": "2026-06", "date": "2026-12-01", "status": "signed", "b64": rpdf}));
    let r2 = ok(&mut app, "record_save_generated", json!({"sim": sim, "rtype": "F08A", "period": "2026-06", "date": "2026-12-02", "status": "signed", "b64": rpdf}));
    assert_eq!(ok(&mut app, "record_get", json!({"id": r1["record_id"]}))["record"]["status"], "superseded");
    assert_eq!(ok(&mut app, "record_get", json!({"id": june["record_id"]}))["record"]["status"], "official", "old monthly F08A untouched");
    let yearly = ok(&mut app, "records_list", json!({"sim": sim, "rtype": "F08A", "period": "2026-06", "yearly": "1"}));
    assert_eq!(yearly.as_array().unwrap().len(), 2, "two yearly revisions (one superseded), not the June monthly");
    let cur = ok(&mut app, "record_get", json!({"id": r2["record_id"]}));
    assert!(cur["record"]["rel_path"].as_str().unwrap().replace('\\', "/").contains("03_Defects/Master_Defect_Register/2026-27/"), "{}", cur["record"]["rel_path"]);
    // Old department-wide IDs take each simulator's own number (FRS 2.4.3), with a linked F08 moved along.
    {
        let db = app.db().unwrap();
        db.execute("INSERT INTO defects(id,year,seq,sim_id,raised_at,description,status,created_at) VALUES('D-2026-090',2026,90,'TRC4000-C172G-31','2026-09-09T10:00','Brake pin','C','2026-09-09T10:00')", []).unwrap();
    }
    let f08pdf = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.7 F08 D-2026-090");
    let f08 = ok(&mut app, "record_save_generated", json!({"sim": "TRC4000-C172G-31", "rtype": "F08", "period": "2026-09", "date": "2026-09-09", "status": "signed", "b64": f08pdf, "linked_entity": "defect", "linked_id": "D-2026-090"}));
    let res = app.defects_renumber_legacy().unwrap();
    let pairs: Vec<(String, String)> = res["renumbered"].as_array().unwrap().iter().map(|p| (p["from"].as_str().unwrap().to_string(), p["to"].as_str().unwrap().to_string())).collect();
    assert!(pairs.contains(&("D-2026-090".to_string(), "SEP-2026-002".to_string())), "{pairs:?}");
    assert!(res["problems"].as_array().unwrap().is_empty(), "{res}");
    let dg = ok(&mut app, "defect_get", json!({"id": "SEP-2026-002"}));
    assert_eq!(dg["defect"]["former_id"], "D-2026-090");
    assert_eq!(dg["records"].as_array().unwrap().len(), 1, "the F08 follows the new ID");
    let rp = ok(&mut app, "record_get", json!({"id": f08["record_id"]}));
    assert!(rp["record"]["rel_path"].as_str().unwrap().replace('\\', "/").contains("/SEP-2026-002/"), "{}", rp["record"]["rel_path"]);
    let ints = ok(&mut app, "integrity_check", json!({}));
    assert_eq!(ints["report"]["ok"], true, "{ints}");
    // Correcting a defect to match the paper form: needs a reason, keeps times in order, is logged.
    assert!(err(&mut app, "defect_correct", json!({"id": "SEP-2026-002", "fields": {"raised_at": "2026-09-09T11:25"}, "reason": ""})).contains("reason"));
    ok(&mut app, "defect_update", json!({"id": "SEP-2026-001", "fields": {"corrective": "Fixed", "performed_by": "S", "action_at": "2026-11-20T11:30", "back_in_service": "2026-11-20T11:35", "released_by": "S", "downtime_h": 0.25, "released": true}, "status": "C"}));
    let e1 = err(&mut app, "defect_correct", json!({"id": "SEP-2026-001", "fields": {"raised_at": "2026-11-20T23:25"}, "reason": "Match the signed F08"}));
    assert!(e1.contains("before the defect was raised"), "{e1}");
    ok(&mut app, "defect_correct", json!({"id": "SEP-2026-001", "fields": {"raised_at": "2026-11-20T11:25", "reported_by": "Capt. Mardiana"}, "reason": "Match the signed F08"}));
    let dc = ok(&mut app, "defect_get", json!({"id": "SEP-2026-001"}));
    assert_eq!(dc["defect"]["raised_at"], "2026-11-20T11:25");
    assert!(dc["events"].as_array().unwrap().iter().any(|e| e["action"] == "defect_corrected"));
    assert!(err(&mut app, "defect_correct", json!({"id": "SEP-2026-001", "fields": {"raised_at": "2026-04-01T09:00"}, "reason": "Match the signed F08"})).contains("qualification year"));
    let f08a_open: i64 = app.db().unwrap().query_row("SELECT COUNT(*) FROM tasks WHERE code='F08A' AND status='open'", [], |r| r.get(0)).unwrap();
    assert_eq!(f08a_open, 0, "no monthly F08A checklist item any more");

    // Reliability, then a generated F09 that is e-signed and later signed by hand.
    let rel = ok(&mut app, "reliability_get", json!({"sim": sim, "month": "2026-11"}));
    assert_eq!(rel["defect_downtime_h"].as_f64().unwrap(), 2.5);
    assert!(err(&mut app, "reliability_save", json!({"sim": sim, "month": "2026-11", "scheduled_h": 20, "actual_h": 20, "sessions": 2, "sessions_lost": 3})).contains("cannot be more"));
    ok(&mut app, "reliability_save", json!({"sim": sim, "month": "2026-11", "scheduled_h": 20, "actual_h": 20, "downtime_h": 2.5, "maint_h": 0, "sessions": 10, "sessions_lost": 0, "remarks": "10 sessions"}));
    let pdf = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.7 generated F09");
    assert!(err(&mut app, "esign_verify", json!({"password": "wrong-pass"})).contains("Nothing was signed"));
    let sig = ok(&mut app, "esign_verify", json!({"password": "Layang2026!", "purpose": "F09 2026-11"}));
    assert_eq!(sig["staff_id"], "IPH081");
    let g1 = ok(&mut app, "record_save_generated", json!({"sim": sim, "rtype": "F09", "period": "2026-11", "date": "2026-12-01", "status": "draft", "b64": pdf}));
    let g2 = ok(&mut app, "record_save_generated", json!({"sim": sim, "rtype": "F09", "period": "2026-11", "date": "2026-12-01", "status": "e_signed", "b64": pdf}));
    let old = ok(&mut app, "record_get", json!({"id": g1["record_id"]}));
    assert_eq!(old["record"]["status"], "superseded");
    let f = make_pdf(&inbox, "f09_signed_scan.pdf", "wet signed");
    let g3 = ok(&mut app, "record_save_generated", json!({"sim": sim, "rtype": "F07", "period": "2026-11", "date": "2026-12-01", "status": "signed", "b64": pdf}));
    assert_eq!(g3["tasks_done"].as_array().unwrap().len(), 1, "issued on the signed form closes the F07 item");
    let s1 = ok(&mut app, "record_attach_signed", json!({"record_id": g2["record_id"], "path": f, "date": "2026-12-02"}));
    assert_eq!(s1["tasks_done"].as_array().unwrap().len(), 1, "F09 task closes when the signed copy is filed");

    // Dashboard and alerts work.
    let dash = ok(&mut app, "dashboard", json!({}));
    assert_eq!(dash["sims"].as_array().unwrap().len(), 2);
    assert!(dash["alerts"].as_array().unwrap().iter().any(|a| a["title"] == "No backup on file"));

    // Integrity: clean run, then tamper with a filed record and with the database.
    let rep = ok(&mut app, "integrity_check", json!({}));
    assert_eq!(rep["report"]["ok"], true, "{}", rep["report"]);
    let rec = ok(&mut app, "records_list", json!({"sim": sim, "rtype": "F02"}));
    let path = ok(&mut app, "record_path", json!({"id": rec[0]["id"]}));
    let p = PathBuf::from(path["path"].as_str().unwrap());
    let mut perm = fs::metadata(&p).unwrap().permissions();
    assert!(perm.readonly(), "filed records are read-only");
    #[allow(clippy::permissions_set_readonly_false)]
    perm.set_readonly(false);
    fs::set_permissions(&p, perm).unwrap();
    fs::write(&p, "%PDF-1.4 altered").unwrap();
    fs::write(root.join(sim).join("02_Monthly_Records").join("stray.pdf"), "x").unwrap();
    let rep = ok(&mut app, "integrity_check", json!({}));
    assert_eq!(rep["report"]["ok"], false);
    assert!(rep["report"]["problems"].as_array().unwrap().iter().any(|x| x["problem"] == "File content changed"));
    assert_eq!(rep["report"]["unregistered"].as_array().unwrap().len(), 1, "{}", rep["report"]["unregistered"]);

    // The database refuses deletes and edits of sealed values.
    let db = app.db.as_ref().unwrap();
    assert!(db.execute("DELETE FROM records WHERE id=1", []).is_err());
    assert!(db.execute("UPDATE events SET user='x' WHERE seq=3", []).is_err());
    assert!(db.execute("UPDATE records SET sha256='00' WHERE id=1", []).is_err());
    // Even with the triggers dropped, an edited audit event is detected.
    db.execute_batch("DROP TRIGGER events_no_update; UPDATE events SET user='intruder' WHERE seq=5;").unwrap();
    let rep = ok(&mut app, "integrity_check", json!({}));
    assert_eq!(rep["report"]["chain"]["ok"], false);

    // Backup and audit pack.
    let bk = ok(&mut app, "backup_run", json!({"dest": tmp.path().join("usb").to_string_lossy()}));
    assert!(bk["files"].as_i64().unwrap() > 10);
    assert!(err(&mut app, "backup_run", json!({"dest": root.join("x").to_string_lossy()})).contains("outside"));
    let pack = ok(&mut app, "audit_pack_write", json!({"sims": [sim], "from": "2026-11-01", "to": "2026-11-30", "include_docs": true, "index_pdf_b64": pdf}));
    let pf = PathBuf::from(pack["folder"].as_str().unwrap());
    assert!(pf.join("SHA256SUMS.txt").is_file());
    assert!(pf.join("AUDIT_TRAIL.csv").is_file());
    assert!(pf.join("00_INDEX.pdf").is_file());

    // Voiding re-opens the checklist item and keeps the file.
    let wk = ok(&mut app, "records_list", json!({"sim": sim, "rtype": "F01"}));
    let v = ok(&mut app, "record_void", json!({"id": wk[0]["id"], "reason": "Wrong simulator scanned"}));
    assert_eq!(v["reopened_tasks"], 1);

    // Staff accounts cannot change settings; session survives re-open of the app.
    ok(&mut app, "user_create", json!({"username": "tech1", "full_name": "Ali Tech", "password": "Password123", "role": "staff"}));
    ok(&mut app, "logout", json!({}));
    assert!(err(&mut app, "login", json!({"username": "tech1", "password": "bad-password"})).contains("wrong"));
    ok(&mut app, "login", json!({"username": "tech1", "password": "Password123"}));
    assert!(err(&mut app, "settings_set", json!({"values": {"org_name": "x"}})).contains("Simulator Manager"));
    let mut app2 = App::new(cfg);
    let st = ok(&mut app2, "app_state", json!({}));
    assert_eq!(st["root"].as_str().unwrap(), root.to_string_lossy());
    assert_eq!(st["user"]["username"], "shakirin", "a restarted app opens as the department's person, no sign-in");
}

#[test]
fn tick_scan_no_sessions_and_reports() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("records");
    let mut app = App::new(tmp.path().join("cfg"));
    ok(&mut app, "setup_root", json!({"root": root.to_string_lossy(), "programme_start": "2026-10"}));
    ok(&mut app, "create_first_admin", json!({"username": "shakirin", "full_name": "Mohamad Shakirin b Abdullah", "short_name": "Shakirin", "staff_id": "IPH081", "password": "Layang2026!"}));
    let sim = "TRC4000-C172G-31";
    let y = ok(&mut app, "tasks_year", json!({"sim": sim, "year": 2026}));
    let tasks = y["tasks"].as_array().unwrap();
    assert!(tasks.iter().all(|t| t["month"].as_str().unwrap() >= "2026-10"), "nothing before the programme start");
    let wk = tasks.iter().find(|t| t["code"] == "WEEKLY" && t["month"] == "2026-11").unwrap()["id"].as_i64().unwrap();
    // Tick without a scan, then attach the scan later.
    assert!(err(&mut app, "task_tick", json!({"id": wk, "date": "2099-01-01"})).contains("end of this month"));
    ok(&mut app, "task_tick", json!({"id": wk, "date": "2026-11-02", "f09": {"work": "Weekly Check"}}));
    let lines = ok(&mut app, "activities_list", json!({"sim": sim, "month": "2026-11"}));
    assert_eq!(lines.as_array().unwrap().len(), 1);
    let scan = tmp.path().join("scan.pdf");
    fs::write(&scan, "%PDF-1.4 scan").unwrap();
    let r = ok(&mut app, "task_attach_scan", json!({"id": wk, "path": scan.to_string_lossy()}));
    assert!(r["record_id"].as_i64().unwrap() > 0);
    assert!(err(&mut app, "task_attach_scan", json!({"id": wk, "path": scan.to_string_lossy()})).contains("already filed"));
    // Wrong scan: replace it; the old one stays on file as void.
    let scan2 = tmp.path().join("scan2.pdf");
    fs::write(&scan2, "%PDF-1.4 right scan").unwrap();
    let r2 = ok(&mut app, "task_attach_scan", json!({"id": wk, "path": scan2.to_string_lossy(), "replace_reason": "Wrong week's sheet scanned"}));
    assert_eq!(r2["replaced"], r["record_id"]);
    let old = ok(&mut app, "record_get", json!({"id": r["record_id"]}));
    assert_eq!(old["record"]["status"], "void");
    let r = r2;
    let rec = ok(&mut app, "record_get", json!({"id": r["record_id"]}));
    assert_eq!(rec["record"]["activity_date"], "2026-11-02", "scan takes the date the check was ticked");
    // Attaching a scan to an open item closes it.
    let mon = tasks.iter().find(|t| t["code"] == "MONTHLY" && t["month"] == "2026-11").unwrap()["id"].as_i64().unwrap();
    ok(&mut app, "task_attach_scan", json!({"id": mon, "path": scan.to_string_lossy(), "date": "2026-11-30", "f09": {"work": "Monthly Check"}}));
    // A month without simulator sessions.
    let r = ok(&mut app, "month_no_sessions", json!({"sim": sim, "month": "2026-10", "on": true}));
    assert_eq!(r["changed"], 3);
    let rel = ok(&mut app, "reliability_get", json!({"sim": sim, "month": "2026-10"}));
    assert_eq!(rel["saved"]["sessions"], 0);
    let r = ok(&mut app, "month_no_sessions", json!({"sim": sim, "month": "2026-10", "on": false}));
    assert_eq!(r["changed"], 3);
    ok(&mut app, "month_no_sessions", json!({"sim": sim, "month": "2026-10", "on": true}));
    // Report data and saving a report.
    let d = ok(&mut app, "report_data", json!({"sims": [sim, "TRC5000-P2834-014"], "from": "2026-06", "to": "2027-05"}));
    assert_eq!(d["sims"].as_array().unwrap().len(), 2);
    assert_eq!(d["sims"][0]["no_sessions"].as_array().unwrap().len(), 1);
    let pdf = base64::engine::general_purpose::STANDARD.encode(b"%PDF-1.7 dossier");
    let s1 = ok(&mut app, "report_save", json!({"kind": "dossier", "title": "CAAM dossier 2026/27", "sims": [sim, "TRC5000-P2834-014"], "from": "2026-06", "to": "2027-05", "b64": pdf}));
    let p = ok(&mut app, "record_path", json!({"id": s1["record_id"]}));
    assert!(p["path"].as_str().unwrap().replace('\\', "/").contains("09_Reports_and_Dossiers/2027/"));
    // Documents: correct details, replace a wrong file, remove a duplicate.
    let coq = tmp.path().join("coq.pdf");
    fs::write(&coq, "%PDF-1.4 coq").unwrap();
    let d1 = ok(&mut app, "doc_add", json!({"category": "CERT", "title": "Certificate of Qualification (CoQ)", "applies_to": sim, "path": coq.to_string_lossy()}));
    assert!(err(&mut app, "doc_add", json!({"category": "CERT", "title": "Certificate of Qualification (CoQ)", "applies_to": sim, "path": coq.to_string_lossy()})).contains("already in the library"));
    let d2 = ok(&mut app, "doc_add", json!({"category": "CERT", "title": "Certificate of Qualification (CoQ)", "applies_to": sim, "path": coq.to_string_lossy(), "allow_duplicate": true}));
    assert!(err(&mut app, "doc_remove", json!({"id": d2["id"], "reason": "dup"})).contains("why"));
    ok(&mut app, "doc_remove", json!({"id": d2["id"], "reason": "Uploaded twice by mistake"}));
    let list = ok(&mut app, "docs_list", json!({}));
    assert_eq!(list.as_array().unwrap().iter().filter(|d| d["applies_to"] == sim).count(), 1, "removed document is hidden");
    let all = ok(&mut app, "docs_list", json!({"include_removed": true}));
    assert!(all.as_array().unwrap().iter().any(|d| d["id"] == d2["id"] && d["status"] == "removed" && d["removed_reason"] == "Uploaded twice by mistake"));
    assert!(err(&mut app, "doc_edit", json!({"id": d1["id"], "title": "Certificate of Qualification (CoQ)", "applies_to": sim, "reason": "no change"})).contains("Nothing"));
    ok(&mut app, "doc_edit", json!({"id": d1["id"], "title": "Certificate of Qualification (CoQ)", "doc_no": "CAAM/BOP/55", "issue": "1", "applies_to": sim, "reason": "Add certificate number"}));
    let uac = tmp.path().join("uac.pdf");
    fs::write(&uac, "%PDF-1.4 uac").unwrap();
    let d3 = ok(&mut app, "doc_add", json!({"category": "CERT", "title": "User Approval Certificate (UAC)", "applies_to": sim, "path": uac.to_string_lossy(), "replace_id": d1["id"], "replace_reason": "Wrong file chosen for the CoQ entry"}));
    let all = ok(&mut app, "docs_list", json!({"include_removed": true}));
    let st = |id: &Value| all.as_array().unwrap().iter().find(|d| d["id"] == *id).unwrap()["status"].clone();
    assert_eq!(st(&d1["id"]), "removed");
    assert_eq!(st(&d3["id"]), "current");
    // Removing a new revision brings the previous one back.
    let uac2 = tmp.path().join("uac2.pdf");
    fs::write(&uac2, "%PDF-1.4 uac rev").unwrap();
    let d4 = ok(&mut app, "doc_add", json!({"category": "CERT", "title": "User Approval Certificate (UAC)", "applies_to": sim, "path": uac2.to_string_lossy(), "supersede_id": d3["id"]}));
    let r = ok(&mut app, "doc_remove", json!({"id": d4["id"], "reason": "Revision filed by mistake"}));
    assert_eq!(r["restored"], d3["id"]);
    // Importing a list: relative paths, quoted commas, duplicates skipped, missing files reported.
    let lib = tmp.path().join("lib");
    fs::create_dir_all(lib.join("Regs")).unwrap();
    fs::write(lib.join("Regs/CAD 1003.pdf"), "%PDF-1.4 cad1003").unwrap();
    fs::write(lib.join("import.csv"), "\u{feff}path,category,title,doc_no,issue,revision,applies_to\r\nRegs/CAD 1003.pdf,REG,\"CAD 1003 - FSTD, ISS01/REV02\",CAD 1003,01,02,ALL\r\n../uac.pdf,CERT,User Approval Certificate (UAC),,,,TRC5000-P2834-014\r\nmissing.pdf,REG,Missing,,,,ALL\r\n").unwrap();
    let chk = ok(&mut app, "doc_import", json!({"path": lib.join("import.csv").to_string_lossy(), "check": true}));
    let res: Vec<String> = chk["rows"].as_array().unwrap().iter().map(|r| r["result"].as_str().unwrap().to_string()).collect();
    assert_eq!(res, ["ready", "ready", "error"]);
    let imp = ok(&mut app, "doc_import", json!({"path": lib.join("import.csv").to_string_lossy()}));
    assert_eq!(imp["rows"][0]["result"], "added");
    assert_eq!(imp["rows"][1]["result"], "added", "same file for another simulator is not a duplicate");
    let again = ok(&mut app, "doc_import", json!({"path": lib.join("import.csv").to_string_lossy()}));
    assert_eq!(again["rows"][0]["result"], "skipped");
    assert_eq!(again["rows"][1]["result"], "skipped");
    let all = ok(&mut app, "docs_list", json!({"category": "REG"}));
    assert_eq!(all[0]["title"], "CAD 1003 - FSTD, ISS01/REV02");
    let rep = ok(&mut app, "integrity_check", json!({}));
    assert_eq!(rep["report"]["ok"], true, "{}", rep["report"]);
    assert_eq!(rep["report"]["unregistered"].as_array().unwrap().len(), 0);
}

#[test]
fn opens_v1_records_folder() {
    // A records folder created by FRS 1.0 (schema 1) opens and gets the new column and table.
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("records");
    {
        let mut app = App::new(tmp.path().join("cfg"));
        ok(&mut app, "setup_root", json!({"root": root.to_string_lossy()}));
        let db = app.db.as_ref().unwrap();
        db.execute_batch("DROP TABLE month_flags; CREATE TABLE t2 AS SELECT id,sim_id,code,period_key,title,form_ref,rtype,month,window_start,due_date,status,record_id,done_on,done_by,na_reason,updated_at FROM tasks; DROP TABLE tasks; ALTER TABLE t2 RENAME TO tasks; UPDATE meta SET v='1' WHERE k='schema_version';").unwrap();
    }
    let mut app = App::new(tmp.path().join("cfg"));
    let st = ok(&mut app, "app_state", json!({}));
    assert!(st["root"].is_string());
    let v: String = app.db.as_ref().unwrap().query_row("SELECT v FROM meta WHERE k='schema_version'", [], |r| r.get(0)).unwrap();
    assert_eq!(v, "4");
}

#[test]
fn split_by_simulator_and_handover() {
    let tmp = tempfile::tempdir().unwrap();
    let drive5 = tmp.path().join("G_TRC5000_Drive").join("LLFA FSTD Records");
    let drive4 = tmp.path().join("H_TRC4000_Drive").join("LLFA FSTD Records");
    let s5 = "TRC5000-P2834-014";
    let s4 = "TRC4000-C172G-31";
    let sims = json!([{"id": s5, "folder": drive5.to_string_lossy()}, {"id": s4, "folder": drive4.to_string_lossy()}]);
    let mut app = App::new(tmp.path().join("cfg_laptop1"));
    assert!(err(&mut app, "setup_split", json!({"sims": [{"id": s5, "folder": drive5.to_string_lossy()}, {"id": s4, "folder": drive5.join("x").to_string_lossy()}]})).contains("separate"));
    ok(&mut app, "setup_split", json!({"sims": sims, "programme_start": "2026-11"}));
    let st = ok(&mut app, "create_first_admin", json!({"full_name": "Mohamad Shakirin b Abdullah", "short_name": "Shakirin", "staff_id": "IPH081", "position": "Simulator Manager"}));
    assert_eq!(st["user"]["short_name"], "Shakirin");
    assert_eq!(st["uses_password"], false);
    assert!(drive5.join(s5).join("04_QTG").is_dir() && !drive5.join(s4).exists());
    assert!(drive4.join(s4).join("04_QTG").is_dir() && !drive4.join(s5).exists());
    // A third simulator added later lives in the TRC5000 Drive and survives a restart
    assert!(err(&mut app, "sim_add", json!({"id": "R44-SIM-01", "short": "HEL"})).contains("Google Drive"));
    ok(&mut app, "sim_add", json!({"id": "r44-sim-01", "short": "HEL", "host": s5, "qualification": "FNPT II", "valid_until": "2028-06-30"}));
    assert!(drive5.join("R44-SIM-01").join("02_Monthly_Records").is_dir());
    let y3 = ok(&mut app, "tasks_year", json!({"sim": "R44-SIM-01", "year": 2026}));
    assert!(!y3["tasks"].as_array().unwrap().is_empty());
    {
        let app2 = App::new(tmp.path().join("cfg_laptop1"));
        assert_eq!(app2.sim_dir("R44-SIM-01").unwrap(), drive5.join("R44-SIM-01"));
    }
    assert_eq!(ok(&mut app, "hours_summary", json!({})).as_array().unwrap().len(), 3);
    // A department document goes to the Department folder in both Drives.
    let f = tmp.path().join("cad1003.pdf");
    fs::write(&f, "%PDF-1.4 cad").unwrap();
    let d = ok(&mut app, "doc_add", json!({"category": "REG", "title": "CAD 1003", "path": f.to_string_lossy()}));
    let rec = ok(&mut app, "record_get", json!({"id": d["record_id"]}));
    let relp = rec["record"]["rel_path"].as_str().unwrap().to_string();
    assert!(relp.starts_with("01_Organisation/"));
    assert!(vault::abs(&drive5.join("Department"), &relp).is_file());
    assert!(vault::abs(&drive4.join("Department"), &relp).is_file(), "copied to the second Drive");
    // A simulator's scan goes only to that simulator's Drive.
    let y = ok(&mut app, "tasks_year", json!({"sim": s4, "year": 2026}));
    let wk = y["tasks"].as_array().unwrap().iter().find(|t| t["code"] == "WEEKLY").unwrap()["id"].as_i64().unwrap();
    let scan = tmp.path().join("scan.pdf");
    fs::write(&scan, "%PDF-1.4 weekly").unwrap();
    let r = ok(&mut app, "task_attach_scan", json!({"id": wk, "path": scan.to_string_lossy(), "date": "2026-11-02"}));
    let p = ok(&mut app, "record_path", json!({"id": r["record_id"]}));
    assert!(PathBuf::from(p["path"].as_str().unwrap()).starts_with(drive4.join(s4)));
    // QTG run folder goes to the simulator's Drive.
    let run = tmp.path().join("inbox").join("TRC5000_2026-11-20_1221_Run");
    fs::create_dir_all(&run).unwrap();
    fs::write(run.join("QRT_run_record.json"), json!({"device": s5, "quarters": {"Q2": {"tests": []}}}).to_string()).unwrap();
    let q = ok(&mut app, "qtg_file", json!({"sim": s5, "folder": run.to_string_lossy(), "date": "2026-11-20", "block": "Q2"}));
    let qp = ok(&mut app, "record_path", json!({"id": q["record_id"]}));
    assert!(PathBuf::from(qp["path"].as_str().unwrap()).starts_with(drive5.join(s5)));
    // Approved MQTG filed once, then a quarterly check filed with its report.
    let mq = tmp.path().join("Official MQTG");
    fs::create_dir_all(mq.join("QTG Data/AQTG Results Ref")).unwrap();
    fs::create_dir_all(mq.join("QTG Plots")).unwrap();
    fs::write(mq.join("QTG Data/AQTG Results Ref/AQTG_ManNr_1_Conf_1.txt"), "1 2 3").unwrap();
    fs::write(mq.join("QTG Plots/MQTG_2.c.5 Longitudinal Trim_conf_1_dir_1.pdf"), "%PDF-1.4 mqtg").unwrap();
    let scan = ok(&mut app, "qtg_scan", json!({"folder": mq.to_string_lossy()}));
    assert_eq!(scan["files"].as_array().unwrap().len(), 2);
    let items: Vec<Value> = scan["files"].as_array().unwrap().iter().map(|f| {
        let rel = f["rel"].as_str().unwrap();
        json!({"src": f["path"], "as": rel.trim_start_matches("QTG Data/")})
    }).collect();
    let m1 = ok(&mut app, "mqtg_import", json!({"sim": s5, "label": "Version 1", "date": "2026-06-10", "items": items, "info": {"label": "Version 1", "verified": {"match": 1, "total": 1}}}));
    let cur = ok(&mut app, "mqtg_current", json!({"sim": s5}));
    assert_eq!(cur["record"]["id"], m1["record_id"]);
    assert!(cur["files"].as_array().unwrap().iter().any(|f| f["rel"] == "AQTG Results Ref/AQTG_ManNr_1_Conf_1.txt" && PathBuf::from(f["path"].as_str().unwrap()).is_file()));
    let txt = ok(&mut app, "file_text", json!({"path": mq.join("QTG Data/AQTG Results Ref/AQTG_ManNr_1_Conf_1.txt").to_string_lossy()}));
    assert_eq!(txt, "1 2 3");
    let sh = ok(&mut app, "files_sha", json!({"paths": [mq.join("QTG Data/AQTG Results Ref/AQTG_ManNr_1_Conf_1.txt").to_string_lossy()]}));
    assert_eq!(sh[0]["sha256"].as_str().unwrap().len(), 64);
    let m2 = ok(&mut app, "mqtg_import", json!({"sim": s5, "label": "Version 2", "items": [{"src": mq.join("QTG Plots/MQTG_2.c.5 Longitudinal Trim_conf_1_dir_1.pdf").to_string_lossy(), "as": "QTG Plots/x.pdf"}]}));
    let cur = ok(&mut app, "mqtg_current", json!({"sim": s5}));
    assert_eq!(cur["record"]["id"], m2["record_id"], "a new approved MQTG supersedes the old one");
    let y5 = ok(&mut app, "tasks_year", json!({"sim": s5, "year": 2026}));
    let qt = y5["tasks"].as_array().unwrap().iter().find(|t| t["code"] == "QTG" && t["title"].as_str().unwrap().contains(" Q2 ")).unwrap()["id"].clone();
    assert!(err(&mut app, "qtg_file_check", json!({"sim": s5, "date": "2026-11-20", "block": "Q2", "items": [{"src": "x", "as": "../evil"}]})).contains("Bad file name"));
    let fc = ok(&mut app, "qtg_file_check", json!({"sim": s5, "date": "2026-11-20", "block": "Q2", "task_ids": [qt],
        "items": [{"src": mq.join("QTG Data/AQTG Results Ref/AQTG_ManNr_1_Conf_1.txt").to_string_lossy(), "as": "QTG Data/AQTG Results Cur/AQTG_ManNr_1_Conf_1.txt"}],
        "generated": [{"as": "LLFA-SIM-F03A_QTG_Q2.pdf", "b64": "JVBERi0xLjQK"}, {"as": "results.json", "text": "{}"}],
        "summary": {"blocks": [{"block": "Q2", "tests": 1, "pass": 1, "fail": 0, "counts": {"OK": 1, "CHECK": 0, "FLAG": 0}, "results": []}]},
        "f09": {"work": "QTG Run (Q2)", "comments": "Satisfied", "done_by": "Shakirin"}}));
    assert_eq!(fc["files"], 4);
    assert_eq!(fc["tasks_done"].as_array().unwrap().len(), 1);
    assert!(PathBuf::from(fc["folder"].as_str().unwrap()).starts_with(drive5.join(s5)));
    ok(&mut app, "flush", json!({}));
    for dr in [&drive5, &drive4] {
        assert!(dr.join("Department/00_System/frs_snapshot.db").is_file(), "database copy in {}", dr.display());
    }
    let rep = ok(&mut app, "integrity_check", json!({}));
    assert_eq!(rep["report"]["ok"], true, "{}", rep["report"]);
    assert_eq!(rep["report"]["unregistered"].as_array().unwrap().len(), 0, "{}", rep["report"]);
    // A new person on a new laptop connects the two Drive folders and continues.
    let mut app2 = App::new(tmp.path().join("cfg_laptop2"));
    let info = ok(&mut app2, "inspect_folder", json!({"folder": drive4.to_string_lossy()}));
    assert_eq!(info["snapshot"]["chain_ok"], true);
    let st = ok(&mut app2, "connect_split", json!({"sims": sims}));
    assert_eq!(st["user"]["short_name"], "Shakirin");
    let docs = ok(&mut app2, "docs_list", json!({}));
    assert_eq!(docs.as_array().unwrap().len(), 1);
    let st = ok(&mut app2, "handover", json!({"full_name": "Ahmad Bin Ali", "short_name": "Ahmad", "staff_id": "IPH200", "position": "Simulator Manager"}));
    assert_eq!(st["user"]["short_name"], "Ahmad");
    let ev = ok(&mut app2, "events_list", json!({"q": "handover"}));
    assert_eq!(ev[0]["action"], "handover");
    let users = ok(&mut app2, "users_list", json!({}));
    assert!(users.as_array().unwrap().iter().any(|u| u["short_name"] == "Shakirin" && u["active"] == 0));
    // The new person's work is recorded under their name.
    ok(&mut app2, "task_tick", json!({"id": y["tasks"].as_array().unwrap().iter().find(|t| t["code"] == "MONTHLY").unwrap()["id"], "date": "2026-11-30"}));
    let ev = ok(&mut app2, "events_list", json!({"q": "task_done"}));
    assert_eq!(ev[0]["user"], "ahmad", "{}", ev[0]);
    let rep = ok(&mut app2, "integrity_check", json!({}));
    assert_eq!(rep["report"]["ok"], true, "{}", rep["report"]);
}

#[test]
fn close_records_returns_to_setup() {
    let tmp = tempfile::tempdir().unwrap();
    let cfg = tmp.path().join("cfg");
    let mut app = App::new(cfg.clone());
    ok(&mut app, "setup_root", json!({"root": tmp.path().join("old").to_string_lossy()}));
    ok(&mut app, "create_first_admin", json!({"full_name": "Mohamad Shakirin b Abdullah", "short_name": "Shakirin"}));
    let st = ok(&mut app, "records_close", json!({}));
    assert!(st["root"].is_null() && st["user"].is_null());
    let app2 = App::new(cfg);
    assert!(app2.root.is_none(), "a restart shows the set-up screen");
    assert!(tmp.path().join("old/00_System/frs.db").is_file(), "the old records are untouched");
}

#[test]
fn hours_log_and_reopen_drops_f09_line() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("records");
    let mut app = App::new(tmp.path().join("cfg"));
    ok(&mut app, "setup_root", json!({"root": root.to_string_lossy(), "programme_start": "2026-06"}));
    ok(&mut app, "create_first_admin", json!({"username": "shakirin", "full_name": "Mohamad Shakirin b Abdullah", "short_name": "Shakirin", "staff_id": "IPH081", "position": "Simulator Manager", "password": "Layang2026!"}));
    let sim = "TRC5000-P2834-014";
    ok(&mut app, "hours_import", json!({"sim": sim, "month": "2026-03", "hours": 12.5, "sessions": 6}));
    assert!(err(&mut app, "hours_import", json!({"sim": sim, "month": "2026-03", "hours": 1.0})).contains("already has hours"));
    ok(&mut app, "hours_import", json!({"sim": sim, "month": "2026-03", "hours": 14.0, "sessions": 7, "replace": true}));
    ok(&mut app, "reliability_save", json!({"sim": sim, "month": "2026-11", "scheduled_h": 20.0, "actual_h": 20.0, "sessions": 10}));
    let h = ok(&mut app, "hours_summary", json!({"month": "2026-11"}));
    let r = h.as_array().unwrap().iter().find(|x| x["sim"] == sim).unwrap().clone();
    assert_eq!(r["total_h"].as_f64().unwrap(), 34.0);
    assert_eq!(r["month_h"].as_f64().unwrap(), 20.0);
    assert_eq!(r["first_month"], "2026-03");
    // tick then undo: the F09 line goes with it
    let y = ok(&mut app, "tasks_year", json!({"sim": sim, "year": 2026}));
    let t = y["tasks"].as_array().unwrap().iter().find(|t| t["code"] == "WEEKLY" && t["month"] == "2026-07").unwrap().clone();
    let tid = t["id"].as_i64().unwrap();
    ok(&mut app, "task_tick", json!({"id": tid, "date": "2026-07-05", "f09": {"work": "Weekly Check"}}));
    let n = |app: &App| -> i64 { app.db.as_ref().unwrap().query_row("SELECT COUNT(*) FROM activities WHERE task_id=?1 AND void=0", [tid], |r| r.get(0)).unwrap() };
    assert_eq!(n(&app), 1);
    let x = ok(&mut app, "task_reopen", json!({"id": tid, "reason": "Ticked done by mistake"}));
    assert_eq!(x["f09_voided"], 1);
    assert_eq!(n(&app), 0);
    for code in ["F04", "F06", "FLOG"] {
        assert!(y["tasks"].as_array().unwrap().iter().any(|t| t["code"] == code && t["month"] == "2026-10"), "{code} task for Oct");
    }
    // hand-filled scans go to the month's Hand_Filled_Forms folder; older layout is moved there
    let scan = tmp.path().join("weekly.pdf");
    fs::write(&scan, b"%PDF-1.4 test scan").unwrap();
    let t2 = y["tasks"].as_array().unwrap().iter().find(|t| t["code"] == "WEEKLY" && t["month"] == "2026-08").unwrap().clone();
    let r = ok(&mut app, "task_attach_scan", json!({"id": t2["id"], "path": scan.to_string_lossy(), "date": "2026-08-05"}));
    let rid = r["record_id"].as_i64().unwrap();
    let rel: String = app.db.as_ref().unwrap().query_row("SELECT rel_path FROM records WHERE id=?1", [rid], |r| r.get(0)).unwrap();
    assert!(rel.replace('\\', "/").contains("02_Monthly_Records/2026/2026-08_August/Hand_Filled_Forms/"), "{rel}");
    let abs_new = app.abs(&rel).unwrap();
    let old_dir = abs_new.parent().unwrap().parent().unwrap().to_path_buf();
    let old = old_dir.join(abs_new.file_name().unwrap());
    fs::rename(&abs_new, &old).unwrap();
    let old_rel = app.rel(&old).unwrap();
    // a plain path change is refused by the database; the test stages the old layout through the move log
    assert!(app.db.as_ref().unwrap().execute("UPDATE records SET rel_path=?1 WHERE id=?2", rusqlite::params![old_rel, rid]).is_err());
    let sha: String = app.db.as_ref().unwrap().query_row("SELECT sha256 FROM records WHERE id=?1", [rid], |r| r.get(0)).unwrap();
    app.db.as_ref().unwrap().execute("INSERT INTO record_moves(record_id,from_rel,to_rel,sha256,moved_at) VALUES(?1,?2,?3,?4,'t')", rusqlite::params![rid, rel, old_rel, sha]).unwrap();
    app.db.as_ref().unwrap().execute("UPDATE records SET rel_path=?1 WHERE id=?2", rusqlite::params![old_rel, rid]).unwrap();
    assert_eq!(ok(&mut app, "records_reorganise", json!({"dry_run": true}))["to_move"], 1);
    let m = ok(&mut app, "records_reorganise", json!({}));
    assert_eq!(m["moved"], 1, "{m}");
    assert!(abs_new.is_file() && !old.exists());
    // dates up to the end of the current month are accepted, later ones are not
    let far = dates::ymd(dates::latest_entry_date() + chrono::Duration::days(1));
    assert!(err(&mut app, "task_tick", json!({"id": t2["id"], "date": far})).contains("end of this month"));
    // the checklist keeps working years ahead
    // (items are made month by month as time passes; here the months are made directly)
    for yr in [2030, 2040] {
        for m in 1..=12 {
            app.ensure_tasks(sim, &format!("{yr}-{m:02}")).unwrap();
        }
        let n = |code: &str| -> i64 { app.db.as_ref().unwrap().query_row("SELECT COUNT(*) FROM tasks WHERE sim_id=?1 AND code=?2 AND month LIKE ?3", rusqlite::params![sim, code, format!("{yr}-%")], |r| r.get(0)).unwrap() };
        assert!(n("WEEKLY") >= 52, "{yr}");
        assert!(n("AIRAC") >= 13, "{yr}");
        assert_eq!(n("QTG"), 4, "{yr}");
    }
    let ai = ok(&mut app, "airac_info", json!({}));
    assert!(ai["cycles"].as_array().unwrap().iter().any(|c| c["cycle"] == "2606"));
    // an old cycle recorded late still closes its own checklist item
    let r = ok(&mut app, "airac_record", json!({"sim": sim, "cycle": "2606", "installed_on": "2026-06-12"}));
    assert_eq!(r["tasks_done"].as_array().unwrap().len(), 1);
}

#[test]
fn defects_table_upgrade_keeps_rows() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE defects(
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
          created_by TEXT, created_at TEXT, updated_at TEXT,
          UNIQUE(year, seq)
        );
        INSERT INTO defects(id,year,seq,sim_id,raised_at,description,status,closed_date,downtime_h) VALUES
          ('D-2026-001',2026,1,'TRC5000-P2834-014','2026-08-03','PFD','C','2026-08-04',2.5),
          ('D-2026-002',2026,2,'TRC5000-P2834-014','2026-08-20','Lamp','O',NULL,NULL),
          ('D-2026-003',2026,3,'TRC4000-C172G-31','2026-09-09','Brake','C','2026-09-09',1.0);",
    )
    .unwrap();
    crate::db::migrate(&db).unwrap();
    crate::db::migrate(&db).unwrap();
    let sql: String = db.query_row("SELECT sql FROM sqlite_master WHERE name='defects'", [], |r| r.get(0)).unwrap();
    assert!(!sql.contains("UNIQUE"), "{sql}");
    let n: i64 = db.query_row("SELECT COUNT(*) FROM defects", [], |r| r.get(0)).unwrap();
    assert_eq!(n, 3);
    let dt: f64 = db.query_row("SELECT downtime_h FROM defects WHERE id='D-2026-001'", [], |r| r.get(0)).unwrap();
    assert_eq!(dt, 2.5);
    db.execute("INSERT INTO defects(id,year,seq,sim_id,raised_at,status) VALUES('SEP-2026-002',2026,2,'TRC4000-C172G-31','2026-12-08','O')", []).unwrap();
    assert!(db.execute("DELETE FROM defects WHERE id='D-2026-003'", []).is_err(), "defects still cannot be deleted");
}
