//! Hash-chained audit trail. Every change is one event; each event's hash covers
//! the previous event's hash, so removing, reordering or editing any past event
//! breaks the chain from that point on and shows up in the integrity check.

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub fn event_hash(prev: &str, seq: i64, ts: &str, user: &str, action: &str, entity: &str, entity_id: &str, detail: &str) -> String {
    let mut h = Sha256::new();
    for part in [prev, &seq.to_string(), ts, user, action, entity, entity_id, detail] {
        h.update(part.as_bytes());
        h.update([0x1f]); // unit separator between fields
    }
    hex::encode(h.finalize())
}

/// Appends one event and returns (seq, hash).
pub fn append(db: &Connection, ts: &str, user: &str, action: &str, entity: &str, entity_id: &str, detail: &Value) -> Result<(i64, String), String> {
    // serde_json maps are sorted by key, so this text is canonical.
    let detail_s = serde_json::to_string(detail).map_err(|e| e.to_string())?;
    let last: Option<(i64, String)> = db
        .query_row("SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(|e| e.to_string())?;
    let (seq, prev) = match last {
        Some((s, h)) => (s + 1, h),
        None => (1, GENESIS.to_string()),
    };
    let hash = event_hash(&prev, seq, ts, user, action, entity, entity_id, &detail_s);
    db.execute(
        "INSERT INTO events(seq,ts,user,action,entity,entity_id,detail,prev_hash,hash) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        params![seq, ts, user, action, entity, entity_id, detail_s, prev, hash],
    )
    .map_err(|e| format!("Could not write the audit trail: {e}"))?;
    Ok((seq, hash))
}

pub fn head(db: &Connection) -> Result<(i64, String), String> {
    Ok(db
        .query_row("SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or((0, GENESIS.to_string())))
}

/// Recomputes the whole chain. Returns a JSON report.
pub fn verify(db: &Connection) -> Result<Value, String> {
    let mut st = db
        .prepare("SELECT seq,ts,user,action,entity,entity_id,detail,prev_hash,hash FROM events ORDER BY seq")
        .map_err(|e| e.to_string())?;
    let rows = st
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                r.get::<_, String>(6)?,
                r.get::<_, String>(7)?,
                r.get::<_, String>(8)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let mut prev = GENESIS.to_string();
    let mut expected_seq = 1i64;
    let mut count = 0i64;
    let mut problems: Vec<Value> = vec![];
    for row in rows {
        let (seq, ts, user, action, entity, entity_id, detail, prev_hash, hash) = row.map_err(|e| e.to_string())?;
        count += 1;
        if seq != expected_seq {
            problems.push(json!({"seq": seq, "problem": format!("Event number gap: expected #{expected_seq}")}));
        }
        if prev_hash != prev {
            problems.push(json!({"seq": seq, "problem": "Link to the previous event does not match"}));
        }
        let calc = event_hash(&prev_hash, seq, &ts, &user, &action, &entity, &entity_id, &detail);
        if calc != hash {
            problems.push(json!({"seq": seq, "problem": "Event content was changed after it was written"}));
        }
        prev = hash;
        expected_seq = seq + 1;
        if problems.len() > 50 {
            break;
        }
    }
    Ok(json!({"events": count, "ok": problems.is_empty(), "head": prev, "problems": problems}))
}
