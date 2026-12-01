//! Monthly checklist: turns the maintenance programme into dated tasks.

use crate::dates::{self, *};
use crate::{e, query, App, R};
use chrono::{Datelike, Duration, NaiveDate};
use rusqlite::params;
use serde_json::Value;

pub struct Rule {
    pub sim_id: String,
    pub code: String,
    pub title: String,
    pub form_ref: String,
    pub rtype: String,
    pub freq: String,
    pub due_rule: String,
    pub months: Vec<u32>,
}

/// (period_key, title, window_start, due_date)
pub fn instances(rule: &Rule, y: i32, m: u32, qyear_start: &str) -> Vec<(String, String, NaiveDate, NaiveDate)> {
    let mk = format!("{y}-{m:02}");
    let first = first_of(y, m);
    let last = last_of(y, m);
    let due_monthly = |rule_s: &str| -> NaiveDate {
        if let Some(n) = rule_s.strip_prefix("next:") {
            let (ny, nm) = add_months(y, m, 1);
            let day: u32 = n.parse().unwrap_or(7).clamp(1, 28);
            NaiveDate::from_ymd_opt(ny, nm, day).unwrap()
        } else {
            last
        }
    };
    match rule.freq.as_str() {
        "weekly" => mondays_in(y, m)
            .into_iter()
            .map(|mon| {
                let sun = mon + Duration::days(6);
                (iso_week_key(mon), format!("{} (week of {})", rule.title, mon.format("%d %b")), mon, sun)
            })
            .collect(),
        "monthly" => vec![(mk.clone(), format!("{} - {}", rule.title, month_name(&mk)), first, due_monthly(&rule.due_rule))],
        "months" => {
            if !rule.months.contains(&m) {
                return vec![];
            }
            // Window opens the month after the previous listed month.
            let mut sorted = rule.months.clone();
            sorted.sort();
            let prev = sorted.iter().rev().find(|&&x| x < m).copied().unwrap_or_else(|| *sorted.last().unwrap());
            let gap = ((m as i32 - prev as i32).rem_euclid(12)).max(1) - 1;
            let (wy, wm) = add_months(y, m, -gap);
            let (q, qy) = qyear_quarter(last, qyear_start);
            let title = if rule.code == "QTG" || rule.code == "QTR" || rule.code == "SUBJ" {
                format!("{} - {} {}", rule.title, q, qy)
            } else {
                format!("{} - {}", rule.title, month_name(&mk))
            };
            vec![(mk.clone(), title, first_of(wy, wm), due_monthly(&rule.due_rule))]
        }
        "airac" => airac_cycles_between(first, last)
            .into_iter()
            .map(|(id, eff)| {
                let plus: i64 = rule.due_rule.strip_prefix("eff+").and_then(|n| n.parse().ok()).unwrap_or(7);
                (id.clone(), format!("{} - cycle {} (effective {})", rule.title, id, eff.format("%d %b %Y")), eff - Duration::days(7), eff + Duration::days(plus))
            })
            .collect(),
        _ => vec![],
    }
}

impl App {
    fn rules(&self, sim: &str) -> R<Vec<Rule>> {
        let rows = query(self.db()?, "SELECT * FROM programme WHERE sim_id=?1 AND active=1 ORDER BY sort", &[&sim])?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let g = |k: &str| r[k].as_str().unwrap_or("").to_string();
                Rule {
                    sim_id: g("sim_id"),
                    code: g("code"),
                    title: g("title"),
                    form_ref: g("form_ref"),
                    rtype: g("rtype"),
                    freq: g("freq"),
                    due_rule: g("due_rule"),
                    months: g("months").split(',').filter_map(|x| x.trim().parse().ok()).collect(),
                }
            })
            .collect())
    }

    /// Makes sure the tasks for one month exist (never for months before the programme start).
    pub fn ensure_tasks(&self, sim: &str, month: &str) -> R<()> {
        let start = self.setting("programme_start");
        if !start.is_empty() && month < start.as_str() {
            return Ok(());
        }
        let (y, m) = parse_month(month)?;
        let qys: String = self.db()?.query_row("SELECT COALESCE(qyear_start,'01-01') FROM sims WHERE id=?1", [sim], |r| r.get(0)).map_err(e)?;
        for rule in self.rules(sim)? {
            for (pk, title, ws, due) in instances(&rule, y, m, &qys) {
                self.db()?
                    .execute(
                        "INSERT OR IGNORE INTO tasks(sim_id,code,period_key,title,form_ref,rtype,month,window_start,due_date,status) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,'open')",
                        params![rule.sim_id, rule.code, pk, title, rule.form_ref, rule.rtype, month, ymd(ws), ymd(due)],
                    )
                    .map_err(e)?;
            }
        }
        Ok(())
    }

    /// Ensures tasks from the programme start up to next month, for every simulator.
    pub fn ensure_all_tasks(&self) -> R<()> {
        let today = dates::today();
        let start = self.setting("programme_start");
        let (sy, sm) = parse_month(if start.is_empty() { "2026-01" } else { &start }).unwrap_or((today.year(), today.month()));
        let (ey, em) = add_months(today.year(), today.month(), 1);
        let sims: Vec<String> = query(self.db()?, "SELECT id FROM sims WHERE active=1", &[])?.into_iter().map(|r| r["id"].as_str().unwrap_or("").to_string()).collect();
        let (mut y, mut m) = (sy, sm);
        let mut guard = 0;
        while (y, m) <= (ey, em) && guard < 240 {
            let mk = format!("{y}-{m:02}");
            for s in &sims {
                self.ensure_tasks(s, &mk)?;
            }
            (y, m) = add_months(y, m, 1);
            guard += 1;
        }
        Ok(())
    }

    pub fn tasks_for(&self, sim: &str, month: &str) -> R<Vec<Value>> {
        self.ensure_tasks(sim, month)?;
        query(
            self.db()?,
            "SELECT t.*, p.f09_text, p.allow_na, p.sort FROM tasks t LEFT JOIN programme p ON p.sim_id=t.sim_id AND p.code=t.code
             WHERE t.sim_id=?1 AND t.month=?2 ORDER BY t.due_date, p.sort",
            &[&sim, &month],
        )
    }

    /// Open tasks this record could complete (same record type, date inside or after the window).
    pub fn task_candidates(&self, sim: &str, rtype: &str, date: &str) -> R<Vec<Value>> {
        let d = parse(date)?;
        self.ensure_tasks(sim, &month_key(d))?;
        let (py, pm) = add_months(d.year(), d.month(), -1);
        self.ensure_tasks(sim, &format!("{py}-{pm:02}"))?;
        let rows = query(
            self.db()?,
            "SELECT t.*, p.f09_text FROM tasks t LEFT JOIN programme p ON p.sim_id=t.sim_id AND p.code=t.code
             WHERE t.sim_id=?1 AND t.rtype=?2 AND t.status='open' AND t.window_start<=?3 ORDER BY t.due_date",
            &[&sim, &rtype, &date],
        )?;
        // Best match first: a window that contains the date, then the oldest overdue task.
        let (mut inside, mut late): (Vec<Value>, Vec<Value>) = rows.into_iter().partition(|t| t["due_date"].as_str().unwrap_or("") >= date);
        inside.truncate(3);
        late.reverse();
        late.truncate(3);
        inside.extend(late);
        Ok(inside)
    }

    /// Clears open future tasks for a rule after the programme changes, so they are rebuilt.
    pub fn reset_future_tasks(&self, sim: &str, code: &str) -> R<usize> {
        let cur = month_key(dates::today());
        self.db()?
            .execute("DELETE FROM tasks WHERE sim_id=?1 AND code=?2 AND status='open' AND record_id IS NULL AND month>=?3", params![sim, code, cur])
            .map_err(e)
    }
}
