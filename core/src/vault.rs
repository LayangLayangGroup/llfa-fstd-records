//! Sealed file store. Files are copied in, fingerprinted (SHA-256), checked
//! against the source after copying, and set read-only. Nothing is overwritten.

use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub fn sha256_file(p: &Path) -> Result<(String, u64), String> {
    let mut f = fs::File::open(p).map_err(|e| format!("Cannot open {}: {e}", p.display()))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut n_total = 0u64;
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("Cannot read {}: {e}", p.display()))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        n_total += n as u64;
    }
    Ok((hex::encode(h.finalize()), n_total))
}

pub fn sha256_bytes(b: &[u8]) -> String {
    hex::encode(Sha256::digest(b))
}

/// Safe file-name part: letters, digits, dash, underscore, dot.
pub fn slug(s: &str, max: usize) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in s.chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            out.push(c);
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
        if out.len() >= max {
            break;
        }
    }
    out.trim_matches(|c| c == '-' || c == '.').to_string()
}

pub fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).filter(|e| e.len() <= 8 && e.chars().all(|c| c.is_ascii_alphanumeric())).unwrap_or_else(|| "bin".into())
}

/// Relative path with forward slashes (stored form).
pub fn rel(root: &Path, p: &Path) -> String {
    p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/")
}

pub fn abs(root: &Path, rel: &str) -> PathBuf {
    let mut p = root.to_path_buf();
    for part in rel.split('/') {
        if !part.is_empty() && part != ".." && part != "." {
            p.push(part);
        }
    }
    p
}

/// Picks a file name that does not exist yet in `dir`.
pub fn unique_name(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut p = dir.join(format!("{stem}.{ext}"));
    let mut i = 2;
    while p.exists() {
        p = dir.join(format!("{stem}_v{i}.{ext}"));
        i += 1;
    }
    p
}

pub fn set_readonly(p: &Path) {
    if let Ok(meta) = fs::metadata(p) {
        let mut perm = meta.permissions();
        perm.set_readonly(true);
        let _ = fs::set_permissions(p, perm);
    }
}

/// Copies `src` into `dest`, verifies the copy and seals it. Returns (sha256, size).
pub fn seal_copy(src: &Path, dest: &Path) -> Result<(String, u64), String> {
    if !src.is_file() {
        return Err(format!("File not found: {}", src.display()));
    }
    if dest.exists() {
        return Err(format!("Refusing to overwrite {}", dest.display()));
    }
    if let Some(d) = dest.parent() {
        fs::create_dir_all(d).map_err(|e| format!("Cannot create folder {}: {e}", d.display()))?;
    }
    let (src_sha, _) = sha256_file(src)?;
    fs::copy(src, dest).map_err(|e| format!("Cannot copy {}: {e}", src.display()))?;
    let (dst_sha, size) = sha256_file(dest)?;
    if src_sha != dst_sha {
        let _ = fs::remove_file(dest);
        return Err(format!("Copy check failed for {} (the copy does not match the original). Nothing was filed.", src.display()));
    }
    set_readonly(dest);
    Ok((dst_sha, size))
}

/// Writes new bytes to `dest` (must not exist), verifies and seals. Returns (sha256, size).
pub fn seal_bytes(bytes: &[u8], dest: &Path) -> Result<(String, u64), String> {
    if dest.exists() {
        return Err(format!("Refusing to overwrite {}", dest.display()));
    }
    if let Some(d) = dest.parent() {
        fs::create_dir_all(d).map_err(|e| format!("Cannot create folder {}: {e}", d.display()))?;
    }
    {
        let mut f = fs::File::create(dest).map_err(|e| format!("Cannot write {}: {e}", dest.display()))?;
        f.write_all(bytes).map_err(|e| format!("Cannot write {}: {e}", dest.display()))?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    let (sha, size) = sha256_file(dest)?;
    if sha != sha256_bytes(bytes) {
        return Err("Write check failed".into());
    }
    set_readonly(dest);
    Ok((sha, size))
}

/// Removes a file written during a failed operation (clears read-only first).
pub fn discard(p: &Path) {
    if let Ok(meta) = fs::metadata(p) {
        let mut perm = meta.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        let _ = fs::set_permissions(p, perm);
    }
    let _ = fs::remove_file(p);
}

/// Recursively copies a folder, sealing every file. Returns (relative path within folder, sha, size) for each file.
pub fn seal_copy_dir(src: &Path, dest: &Path) -> Result<Vec<(String, String, u64)>, String> {
    if !src.is_dir() {
        return Err(format!("Folder not found: {}", src.display()));
    }
    if dest.exists() {
        return Err(format!("Refusing to overwrite {}", dest.display()));
    }
    let mut out = vec![];
    for entry in walkdir::WalkDir::new(src).sort_by_file_name() {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().is_file() {
            let relp = entry.path().strip_prefix(src).unwrap();
            let target = dest.join(relp);
            let (sha, size) = seal_copy(entry.path(), &target)?;
            out.push((relp.to_string_lossy().replace('\\', "/"), sha, size));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn slug_works() {
        assert_eq!(slug("Weekly Check / F01 (scan)", 40), "Weekly-Check-F01-scan");
        assert_eq!(slug("  ..x", 10), "x");
    }
}
