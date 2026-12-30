use regex::Regex;
use serde_json::{json, Map, Value};
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_BYTES: u64 = 1024 * 1024;
const MAX_FILES: usize = 3;
const CATEGORIES: &[&str] = &[
    "read_only",
    "read_limit",
    "destructive_action",
    "agent_policy",
    "repeated_call",
];

fn home_dir() -> Option<PathBuf> {
    env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
}

fn audit_dir(source: AuditSource) -> Option<PathBuf> {
    if let Some(dir) = env::var_os("AGENT_AUDIT_DIR") {
        if !dir.is_empty() {
            return Some(PathBuf::from(dir));
        }
    }
    match source {
        AuditSource::Codex => env::var_os("CODEX_HOME")
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from)
            .or_else(|| home_dir().map(|h| h.join(".codex")))
            .map(|dir| dir.join("state")),
        _ => home_dir().map(|h| h.join(".claude").join("state")),
    }
}

fn iso_now_utc() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO);
    let secs = dur.as_secs() as i64;
    let millis = dur.subsec_millis();
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;

    // Howard Hinnant's civil_from_days algorithm
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}.{millis:03}Z")
}

fn with_lock<F: FnOnce()>(log_path: &Path, f: F) {
    let mut lock_os = log_path.as_os_str().to_os_string();
    lock_os.push(".lock");
    let lock_path = PathBuf::from(lock_os);

    let file = match OpenOptions::new().write(true).create_new(true).open(&lock_path) {
        Ok(fh) => Some(fh),
        Err(_) => {
            let expired = fs::metadata(&lock_path)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|mt| SystemTime::now().duration_since(mt).ok())
                .map(|age| age > Duration::from_secs(5))
                .unwrap_or(false);
            if expired {
                let _ = fs::remove_file(&lock_path);
                OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&lock_path)
                    .ok()
            } else {
                None
            }
        }
    };

    let Some(fh) = file else { return };
    f();
    drop(fh);
    let _ = fs::remove_file(&lock_path);
}

fn rotate(log_path: &Path) {
    let size = match fs::metadata(log_path) {
        Ok(m) => m.len(),
        Err(_) => return,
    };
    if size < MAX_BYTES {
        return;
    }
    with_lock(log_path, || {
        let size = match fs::metadata(log_path) {
            Ok(m) => m.len(),
            Err(_) => return,
        };
        if size < MAX_BYTES {
            return;
        }
        for i in (1..MAX_FILES).rev() {
            let from = if i == 1 {
                log_path.to_path_buf()
            } else {
                PathBuf::from(format!("{}.{}", log_path.display(), i - 1))
            };
            let to = PathBuf::from(format!("{}.{}", log_path.display(), i));
            if let Err(e) = fs::rename(&from, &to) {
                if e.kind() == std::io::ErrorKind::NotFound {
                    continue;
                }
                return;
            }
        }
    });
}

pub struct AuditExtra<'a> {
    pub blocked: bool,
    pub reason: Option<&'a str>,
    pub error: Option<&'a str>,
}

const RELEASE_VERSION: &str = include_str!("../../../../VERSION");

#[derive(Clone, Copy)]
pub enum AuditSource {
    Unspecified,
    ClaudePlugin,
    Codex,
}

pub fn record(payload: &Value, extra: Option<AuditExtra<'_>>) -> bool {
    record_event(payload, extra, AuditSource::Unspecified)
}

pub fn record_event(
    payload: &Value,
    extra: Option<AuditExtra<'_>>,
    source: AuditSource,
) -> bool {
    let Some(agent_id) = payload.get("agent_id").and_then(|v| v.as_str()) else {
        return false;
    };
    if agent_id.is_empty() {
        return false;
    }
    let Some(dir) = audit_dir(source) else {
        return false;
    };

    let mut row = Map::new();
    row.insert("ts".into(), json!(iso_now_utc()));
    row.insert(
        "producer".into(),
        json!({
            "name": "oathbound",
            "version": RELEASE_VERSION.trim()
        }),
    );
    if matches!(source, AuditSource::ClaudePlugin) {
        row.insert("attempt".into(), json!(true));
        row.insert("install_mode".into(), json!("plugin"));
    }
    let agent = payload
        .get("agent_type")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("unknown");
    row.insert("agent".into(), json!(agent));
    row.insert("agent_id".into(), json!(agent_id));
    let session: String = payload
        .get("session_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(8)
        .collect();
    row.insert("session".into(), json!(session));
    if let Some(session_id) = payload.get("session_id").and_then(Value::as_str) {
        row.insert("session_id".into(), json!(session_id));
    }
    let tool = payload
        .get("tool_name")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    row.insert("tool".into(), json!(tool));

    if let Some(tuid) = payload.get("tool_use_id").and_then(|v| v.as_str()) {
        row.insert("tool_use_id".into(), json!(tuid));
    }
    if let Some(ex) = extra {
        if ex.blocked {
            row.insert("blocked".into(), json!(true));
        }
        if let Some(m) = ex.reason {
            if CATEGORIES.contains(&m) {
                row.insert("reason".into(), json!(m));
            }
        }
        if let Some(e) = ex.error {
            let trunc: String = e.chars().take(40).collect();
            row.insert("error".into(), json!(trunc));
        }
    }

    if fs::create_dir_all(&dir).is_err() {
        return false;
    }
    let log_path = dir.join("agent-audit.jsonl");
    rotate(&log_path);

    let Ok(mut line) = serde_json::to_string(&Value::Object(row)) else {
        return false;
    };
    line.push('\n');

    OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .and_then(|mut f| f.write_all(line.as_bytes()))
        .is_ok()
}

fn extract_field(raw: &str, key: &str) -> Option<String> {
    let re = match key {
        "agent_id" => {
            static RE: OnceLock<Regex> = OnceLock::new();
            RE.get_or_init(|| Regex::new(r#""agent_id"\s*:\s*"([^"\\]{1,64})""#).unwrap())
        }
        "agent_type" => {
            static RE: OnceLock<Regex> = OnceLock::new();
            RE.get_or_init(|| Regex::new(r#""agent_type"\s*:\s*"([^"\\]{1,64})""#).unwrap())
        }
        "session_id" => {
            static RE: OnceLock<Regex> = OnceLock::new();
            RE.get_or_init(|| Regex::new(r#""session_id"\s*:\s*"([^"\\]{1,64})""#).unwrap())
        }
        "tool_name" => {
            static RE: OnceLock<Regex> = OnceLock::new();
            RE.get_or_init(|| Regex::new(r#""tool_name"\s*:\s*"([^"\\]{1,64})""#).unwrap())
        }
        _ => return None,
    };
    re.captures(raw).map(|c| c[1].to_string())
}

pub fn record_failure(raw: &str, error: &str) -> bool {
    let Some(agent_id) = extract_field(raw, "agent_id") else {
        return false;
    };
    let mut obj = Map::new();
    obj.insert("agent_id".into(), json!(agent_id));
    if let Some(v) = extract_field(raw, "agent_type") {
        obj.insert("agent_type".into(), json!(v));
    }
    if let Some(v) = extract_field(raw, "session_id") {
        obj.insert("session_id".into(), json!(v));
    }
    if let Some(v) = extract_field(raw, "tool_name") {
        obj.insert("tool_name".into(), json!(v));
    }
    record(
        &Value::Object(obj),
        Some(AuditExtra {
            blocked: false,
            reason: None,
            error: Some(error),
        }),
    )
}
