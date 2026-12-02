//! Where the records live.
//!
//! Two layouts are supported:
//! * single folder (FRS 1.0/1.1): everything, database included, in one records folder;
//! * split by simulator (FRS 2): each simulator's records in its own folder (for example in
//!   that simulator's Google Drive), the department part (library, reports, audit packs and a
//!   database snapshot) kept in a "Department" folder inside the first simulator's folder and
//!   copied to the second. The live database stays on this computer; FRS writes a snapshot
//!   into both Department folders after every change, so a new person can connect the two
//!   folders on another computer and carry on.
//!
//! Record paths in the database are always relative ("TRC5000-P2834-014/04_QTG/..." or
//! "01_Organisation/..."), so they do not change when the folders move.

use crate::vault;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const DEPT_FOLDER: &str = "Department";

#[derive(Clone, Debug)]
pub struct Layout {
    /// Department folder (library, reports, audit packs, snapshots). In single mode: the records folder.
    pub dept: PathBuf,
    /// Second copy of the department folder (split mode only).
    pub mirror: Option<PathBuf>,
    /// Folder that contains each simulator's folder. Empty in single mode (all under `dept`).
    pub sims: Vec<(String, PathBuf)>,
    /// The live database file.
    pub db: PathBuf,
}

impl Layout {
    pub fn single(root: &Path) -> Layout {
        Layout { dept: root.to_path_buf(), mirror: None, sims: vec![], db: root.join("00_System").join("frs.db") }
    }

    pub fn split(sims: Vec<(String, PathBuf)>, db: PathBuf) -> Layout {
        let dept = sims[0].1.join(DEPT_FOLDER);
        let mirror = sims.get(1).map(|s| s.1.join(DEPT_FOLDER));
        Layout { dept, mirror, sims, db }
    }

    pub fn is_split(&self) -> bool {
        !self.sims.is_empty()
    }

    /// Folder that holds the simulator's own folder.
    pub fn sim_base(&self, sim: &str) -> &Path {
        self.sims.iter().find(|(id, _)| id == sim).map(|(_, p)| p.as_path()).unwrap_or(&self.dept)
    }

    pub fn sim_dir(&self, sim: &str) -> PathBuf {
        self.sim_base(sim).join(sim)
    }

    fn sim_of(&self, rel: &str) -> Option<&str> {
        let first = rel.split(['/', '\\']).next().unwrap_or("");
        self.sims.iter().find(|(id, _)| id == first).map(|(id, _)| id.as_str())
    }

    /// Absolute path of a record path stored in the database.
    pub fn abs(&self, rel: &str) -> PathBuf {
        match self.sim_of(rel) {
            Some(sim) => vault::abs(self.sim_base(sim), rel),
            None => vault::abs(&self.dept, rel),
        }
    }

    /// True if the relative path belongs to the department part (copied to the mirror).
    pub fn is_dept(&self, rel: &str) -> bool {
        self.sim_of(rel).is_none()
    }

    /// Relative record path of a file inside one of the folders.
    pub fn rel(&self, p: &Path) -> Result<String, String> {
        for (id, base) in &self.sims {
            let d = base.join(id);
            if p.starts_with(&d) {
                return Ok(vault::rel(base, p));
            }
        }
        if p.starts_with(&self.dept) {
            return Ok(vault::rel(&self.dept, p));
        }
        Err(format!("{} is outside the records folders", p.display()))
    }

    /// (relative-path prefix, absolute folder) pairs that hold records, for walking.
    pub fn walk_roots(&self) -> Vec<PathBuf> {
        let mut v = vec![self.dept.clone()];
        for (id, base) in &self.sims {
            v.push(base.join(id));
        }
        v
    }

    pub fn contains(&self, p: &Path) -> bool {
        p.starts_with(&self.dept) || self.sims.iter().any(|(id, b)| p.starts_with(b.join(id))) || self.mirror.as_ref().map(|m| p.starts_with(m)).unwrap_or(false)
    }

    pub fn snapshot_paths(&self) -> Vec<PathBuf> {
        if !self.is_split() {
            return vec![];
        }
        let mut v = vec![self.dept.join("00_System").join("frs_snapshot.db")];
        if let Some(m) = &self.mirror {
            v.push(m.join("00_System").join("frs_snapshot.db"));
        }
        v
    }

    pub fn to_json(&self) -> Value {
        if self.is_split() {
            json!({
                "mode": "split",
                "sims": self.sims.iter().map(|(id, p)| json!({"id": id, "folder": p.to_string_lossy()})).collect::<Vec<_>>(),
                "dept": self.dept.to_string_lossy(), "mirror": self.mirror.as_ref().map(|m| m.to_string_lossy().to_string()),
                "db": self.db.to_string_lossy(),
            })
        } else {
            json!({"mode": "single", "root": self.dept.to_string_lossy(), "db": self.db.to_string_lossy()})
        }
    }

    pub fn config_json(&self) -> Value {
        if self.is_split() {
            json!({"layout": {"sims": self.sims.iter().map(|(id, p)| json!([id, p.to_string_lossy()])).collect::<Vec<_>>()}})
        } else {
            json!({"root": self.dept.to_string_lossy()})
        }
    }
}
