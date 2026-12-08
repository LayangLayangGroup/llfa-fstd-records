//! Fixed catalogue: record types, folder layout, the two LLFA simulators and the
//! default maintenance programme. Programme rules can be edited later in Settings.

use serde_json::{json, Value};

pub struct RType {
    pub code: &'static str,
    pub form_ref: &'static str,
    pub title: &'static str,
    /// Folder under the simulator folder. "{Y}" = year, "{M}" = month folder,
    /// "{QY}" = qualification year of the period (e.g. 2026-27).
    pub folder: &'static str,
    pub group: &'static str,
}

pub const RTYPES: &[RType] = &[
    RType { code: "F01", form_ref: "LLFA-SIM-F01", title: "Daily / Weekly Check", folder: "02_Monthly_Records/{Y}/{M}/Hand_Filled_Forms", group: "Maintenance checks" },
    RType { code: "F02", form_ref: "LLFA-SIM-F02", title: "Monthly (50 Hours) Check", folder: "02_Monthly_Records/{Y}/{M}/Hand_Filled_Forms", group: "Maintenance checks" },
    RType { code: "F03", form_ref: "LLFA-SIM-F03", title: "3 / 6 Month Check", folder: "02_Monthly_Records/{Y}/{M}/Hand_Filled_Forms", group: "Maintenance checks" },
    RType { code: "F04", form_ref: "LLFA-SIM-F04", title: "Flight & Discrepancy Log", folder: "02_Monthly_Records/{Y}/{M}/Hand_Filled_Forms", group: "Operations" },
    RType { code: "F05", form_ref: "LLFA-SIM-F05", title: "Configuration Control Sheet (CCS)", folder: "05_Configuration_Control/{Y}", group: "Configuration" },
    RType { code: "F06", form_ref: "LLFA-SIM-F06", title: "Safety Briefing Attendance", folder: "02_Monthly_Records/{Y}/{M}/Hand_Filled_Forms", group: "Operations" },
    RType { code: "F07", form_ref: "LLFA-SIM-F07", title: "Utilisation / Reliability Report", folder: "02_Monthly_Records/{Y}/{M}/Monthly_Reports", group: "Monthly reports" },
    RType { code: "F08", form_ref: "LLFA-SIM-F08", title: "Defect Log Form", folder: "03_Defects/{Y}", group: "Defects" },
    RType { code: "F08A", form_ref: "LLFA-SIM-F08A", title: "Master Defect Register", folder: "03_Defects/Master_Defect_Register/{QY}", group: "Defects" },
    RType { code: "F09", form_ref: "LLFA-SIM-F09", title: "Monthly Log Summary", folder: "02_Monthly_Records/{Y}/{M}/Monthly_Reports", group: "Monthly reports" },
    RType { code: "SUBJ", form_ref: "TRC-SUBJ", title: "TRC Subjective Test", folder: "02_Monthly_Records/{Y}/{M}/Hand_Filled_Forms", group: "Maintenance checks" },
    RType { code: "FLOG", form_ref: "FLIGHTLOGGER", title: "Flight Logger Report", folder: "02_Monthly_Records/{Y}/{M}/Monthly_Reports", group: "Operations" },
    RType { code: "QTG", form_ref: "LLFA-SIM-F03A", title: "QTG quarterly check", folder: "04_QTG/{Y}", group: "QTG" },
    RType { code: "MQTG", form_ref: "MQTG", title: "Approved MQTG (reference data and plots)", folder: "04_QTG/MQTG", group: "QTG" },
    RType { code: "AIRAC", form_ref: "AIRAC", title: "AIRAC Navigation Data Update", folder: "06_Navigation_Data_AIRAC/{Y}", group: "Navigation data" },
    RType { code: "CERT", form_ref: "CAAM", title: "Certificate (CoQ / UAC)", folder: "01_Certificates", group: "Certification" },
    RType { code: "TN", form_ref: "LLFA-SIM-TN", title: "Technical Note", folder: "05_Configuration_Control/{Y}", group: "Configuration" },
    RType { code: "SAFETY", form_ref: "SAFETY", title: "Safety report", folder: "09_Safety_Reports/{Y}", group: "Safety" },
    RType { code: "OTHER", form_ref: "", title: "Other evidence", folder: "02_Monthly_Records/{Y}/{M}", group: "Other" },
];

pub fn rtype(code: &str) -> Option<&'static RType> {
    RTYPES.iter().find(|t| t.code == code)
}

pub const DOC_CATEGORIES: &[(&str, &str)] = &[
    ("REG", "Regulatory library (CAAM / EASA / ICAO)"),
    ("MANUAL", "Department manuals (FSTD Manual, Quality Manual)"),
    ("TPM", "Technical / maintenance manuals (TPM, TRC manuals)"),
    ("FORM", "Form masters (blank controlled forms)"),
    ("TN", "Technical notes"),
    ("AIRAC", "AIRAC / navigation data documents"),
    ("CERT", "Certificates (CoQ, UAC, TRC compliance)"),
    ("MQTG", "MQTG / QTG reference"),
    ("PMS", "Preventive maintenance schedule"),
    ("OTHER", "Other controlled documents"),
];

pub fn doc_folder(cat: &str) -> &'static str {
    match cat {
        "REG" => "Regulatory_Library",
        "MANUAL" => "Department_Manuals",
        "TPM" => "Technical_Manuals_TPM",
        "FORM" => "Form_Masters",
        "TN" => "Technical_Notes",
        "AIRAC" => "AIRAC_Documents",
        "CERT" => "Certificates",
        "MQTG" => "MQTG_Reference",
        "PMS" => "PM_Schedule",
        _ => "Other_Documents",
    }
}

pub const SIM_SUBFOLDERS: &[&str] = &[
    "01_Certificates",
    "02_Monthly_Records",
    "03_Defects",
    "04_QTG",
    "05_Configuration_Control",
    "06_Navigation_Data_AIRAC",
    "07_Manuals_TPM",
    "08_Dossier",
    "09_Safety_Reports",
];

pub const ORG_SUBFOLDERS: &[&str] = &[
    "Regulatory_Library",
    "Department_Manuals",
    "Technical_Manuals_TPM",
    "Form_Masters",
    "Technical_Notes",
    "AIRAC_Documents",
    "Certificates",
    "MQTG_Reference",
    "PM_Schedule",
    "Other_Documents",
];

/// The two LLFA FSTDs as recorded on 1 Dec 2026. Editable in Settings.
pub fn default_sims() -> Vec<Value> {
    vec![
        json!({"id":"TRC5000-P2834-014","short":"MEP","label":"TRC5000-P2834-014 (MEP)","kind":"Generic MEP (PA-34 / DA42), X-Plane 12.2.1",
               "caam_id":"MY-3002","qualification":"FNPT II","flight_logger_name":"TRC-5000G",
               "coq_no":"CAAM/BOP/55, Ser. No. 06/26","coq_issued":"2026-06-12","uac_no":"CAAM/BOP/55, Ser. No. U74/26","uac_issued":"2026-06-12",
               "valid_until":"2027-06-30","qyear_start":"06-01","sort":1}),
        json!({"id":"TRC4000-C172G-31","short":"SEP","label":"TRC4000-C172G-31 (SEP)","kind":"Generic C172S, X-Plane 11.55r2",
               "caam_id":"MY-3001","qualification":"FNPT II","flight_logger_name":"TRC-4000G",
               "coq_no":"CAAM/BOP/55, Ser. No. 05/26","coq_issued":"2026-06-12","uac_no":"CAAM/BOP/55, Ser. No. U75/26","uac_issued":"2026-06-12",
               "valid_until":"2027-06-30","qyear_start":"06-01","sort":2}),
    ]
}

/// Default maintenance / records programme for one simulator.
/// (code, title, form_ref, rtype, freq, due_rule, months, f09_text, allow_na)
pub fn default_programme() -> Vec<(&'static str, &'static str, &'static str, &'static str, &'static str, &'static str, &'static str, &'static str, bool)> {
    vec![
        ("WEEKLY", "Weekly Check", "LLFA-SIM-F01", "F01", "weekly", "sun", "", "Weekly Check", false),
        ("MONTHLY", "Monthly (50 Hours) Check", "LLFA-SIM-F02", "F02", "monthly", "eom", "", "Monthly Check", false),
        ("QTR", "3 Month Check", "LLFA-SIM-F03", "F03", "months", "eom", "2,5,8,11", "3 Month Check", false),
        ("SEMI", "6 Month Check", "LLFA-SIM-F03", "F03", "months", "eom", "5,11", "6 Month Check", false),
        ("SUBJ", "TRC Subjective Test", "TRC-SUBJ", "SUBJ", "months", "eom", "2,5,8,11", "Subjective Test", false),
        ("QTG", "Quarterly QTG run", "LLFA-SIM-F03A", "QTG", "months", "eom", "2,5,8,11", "QTG Run", false),
        ("AIRAC", "AIRAC navigation data update", "AIRAC", "AIRAC", "airac", "eff+7", "", "AIRAC Update", false),
        ("FLOG", "Flight Logger report filed", "FLIGHTLOGGER", "FLOG", "monthly", "next:5", "", "", true),
        ("F04", "Flight & Discrepancy Log sheets filed", "LLFA-SIM-F04", "F04", "monthly", "next:7", "", "", true),
        ("F06", "Safety Briefing attendance filed", "LLFA-SIM-F06", "F06", "monthly", "next:7", "", "", true),
        ("F07", "Reliability Report (F07) signed", "LLFA-SIM-F07", "F07", "monthly", "next:10", "", "", false),
        ("F09", "Monthly Log Summary (F09) signed", "LLFA-SIM-F09", "F09", "monthly", "next:10", "", "", false),
    ]
}

pub const AUDITOR_README: &str = r#"LAYANG LAYANG FLYING ACADEMY - SIMULATOR DEPARTMENT
FSTD RECORDS (kept with the LLFA FSTD Records System, FRS)
=================================================================

This folder holds the controlled records of the Simulator Department for the
two qualified FSTDs, as required by CAD 1003 ISS01/REV02 para 2.8 (records)
and CAAR 2016 (5-year retention).

LAYOUT
  01_Organisation\            Documents that apply to the whole department:
                              regulatory library, FSTD Manual, Quality Manual,
                              TPM, form masters, technical notes, AIRAC documents.
  TRC5000-P2834-014\          Records for the MEP FNPT II (CAAM ID MY-3002)
  TRC4000-C172G-31\           Records for the SEP FNPT II (CAAM ID MY-3001)
      01_Certificates\           CoQ / UAC and supplier certificates
      02_Monthly_Records\YYYY\YYYY-MM_Month\Hand_Filled_Forms\  scans of F01-F04, F06, subjective tests
      02_Monthly_Records\YYYY\YYYY-MM_Month\Monthly_Reports\    F07, F09 and Flight Logger
                                 reports for that month (F08A up to Nov 2026 also here)
      03_Defects\YYYY\           F08 defect forms, by Defect ID (MEP-2026-001, SEP-2026-001, ...)
      03_Defects\Master_Defect_Register\2026-27\  F08A Master Defect Register, one per
                                 qualification year (1 Jun - 31 May); latest revision is current
      04_QTG\YYYY\               QTG quarterly checks (report, run files, manifest); 04_QTG\MQTG\ approved MQTG
      05_Configuration_Control\  F05 CCS and technical notes
      06_Navigation_Data_AIRAC\  AIRAC update evidence
      07_Manuals_TPM\            simulator-specific manuals
      08_Dossier\                FSTD dossier
  09_Reports_and_Dossiers\    Annual FSTD reports and CAAM evaluation dossiers
  90_Audit_Packs\             Record sets exported for an audit
  00_System\                  FRS database and system logs (do not edit)

HOW THE RECORDS ARE PROTECTED
  * Every file is sealed when it is filed: its SHA-256 fingerprint, the person
    who filed it and the date are stored. Files are set to read-only.
  * Records are never deleted or overwritten. A wrong record is voided with a
    reason, or superseded by a new version; both versions stay on file.
  * Every action is written to an append-only audit trail. Each entry carries
    the fingerprint of the entry before it (a hash chain), so a removed or
    edited entry is detected.
  * The Integrity Check re-computes every file fingerprint and the whole audit
    trail and reports any difference. Its results are kept on file.
  * Official records are the wet-signed copies (scanned and filed). Forms
    generated by FRS carry the record number and an audit-trail seal in the
    footer, so the printed, signed copy fixes the state of the records.

Each audit pack (90_Audit_Packs) contains an index, SHA256SUMS.txt and the
audit trail for the period, so any file can be checked independently with
Windows:  certutil -hashfile "<file>" SHA256
"#;
