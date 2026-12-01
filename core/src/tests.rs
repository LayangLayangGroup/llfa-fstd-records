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
    assert_eq!(did, "D-2026-001");
    let r = err(&mut app, "defect_update", json!({"id": did, "status": "C", "fields": {"corrective": "Reseated DVI cable", "performed_by": "Mohamad Shakirin", "action_at": "2026-11-12T14:00", "back_in_service": "2026-11-12T15:00", "released_by": "Mohamad Shakirin", "downtime_h": 2.5, "released": true}}));
    assert!(r.contains("CAAM notification"), "{r}");
    ok(&mut app, "defect_update", json!({"id": did, "status": "C", "fields": {"caam_ref": "CAAM/FSTD/2026/11", "caam_date": "2026-11-12", "corrective": "Reseated DVI cable", "performed_by": "Mohamad Shakirin", "action_at": "2026-11-12T14:00", "back_in_service": "2026-11-12T15:00", "released_by": "Mohamad Shakirin", "downtime_h": "2.5", "released": true}}));
    assert!(err(&mut app, "defect_update", json!({"id": did, "fields": {"description": "edited"}})).contains("closed"));
    let d2 = ok(&mut app, "defect_create", json!({"sim": sim, "raised_at": "2026-12-01", "reported_by": "Shakirin", "severity": "m", "description": "IOS lamp", "impact": "N"}));
    assert_eq!(d2["id"], "D-2026-002", "IDs are sequential and never reused");
    let reg = ok(&mut app, "defect_register", json!({"sim": sim, "month": "2026-11"}));
    assert_eq!(reg["summary"]["opened"], 1);
    assert_eq!(reg["summary"]["closed"], 1);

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
    assert!(st["user"].is_null(), "a restarted app asks for sign-in");
}
