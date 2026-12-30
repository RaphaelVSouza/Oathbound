//! Refuses a fourth identical tool call after three identical outcomes in `oathbound:*` subagents
//! (ADR-0033). Keeps one small file of hashes per subagent. Every failure allows the call.

use crate::guards::rtk;
use regex::{Captures, Regex};
use serde_json::{Value, json};
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

const REPEATS: u64 = 3;
const STALE: Duration = Duration::from_secs(24 * 60 * 60);

fn hash(text: &str) -> String {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn text<'a>(payload: &'a Value, key: &str) -> Option<&'a str> {
    payload.get(key).and_then(Value::as_str)
}

/// The history file of the calling subagent; `None` for the main agent and foreign subagents.
fn history_file(payload: &Value, root: &Path) -> Option<PathBuf> {
    if !text(payload, "agent_type")?.starts_with("oathbound:") {
        return None;
    }
    let id = json!([text(payload, "session_id"), text(payload, "agent_id")?]);
    Some(root.join(format!("{}.json", hash(&id.to_string()))))
}

/// Object keys are already sorted by `serde_json`, so equal inputs serialize equally.
fn signature(payload: &Value) -> String {
    let tool = text(payload, "tool_name").unwrap_or_default();
    let mut input = payload.get("tool_input").cloned().unwrap_or_default();
    // The model rewrites a shell command's description on every repeat.
    if matches!(tool, "Bash" | "PowerShell" | "Monitor") {
        if let Some(fields) = input.as_object_mut() {
            fields.remove("description");
            // RTK's own hook may add its prefix between the two events of one call.
            if let Some(Value::String(command)) = fields.get_mut("command") {
                *command = rtk::strip(command).into_owned();
            }
        }
    }
    hash(&json!([tool, input]).to_string())
}

/// Every run of a test or build prints new times, which would hide a loop.
fn untimed(value: &str) -> String {
    if !value.bytes().any(|b| b.is_ascii_digit()) {
        return value.to_string();
    }
    static TIMES: OnceLock<[Regex; 4]> = OnceLock::new();
    let [date, clock, amount, label] = TIMES.get_or_init(|| {
        let unit = r"[0-9]+(?:\.[0-9]+)?[ \t]?(?:ms|µs|μs|us|ns|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)";
        [
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]+)?)?(?:Z|[+-][0-9]{2}:?[0-9]{2})?".to_string(),
            r"(?-u:\b)[0-9]{1,2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?-u:\b)".to_string(),
            format!(r"{unit}(?:[ \t]?{unit})*"),
            r#"([Dd]uration(?:_(?:ms|us|ns|s|sec|seconds))?"?[ \t]{0,8}[:=]?[ \t]{0,8})[0-9]+(?:\.[0-9]+)?"#
                .to_string(),
        ]
        .map(|pattern| Regex::new(&pattern).expect("valid time pattern"))
    });
    let masked = date.replace_all(value, "<time>");
    let masked = clock.replace_all(&masked, "<time>");
    // An amount counts only when it is a whole word: not the tail of "v1.2s", nor the head of "5mb".
    let masked = amount.replace_all(&masked, |found: &Captures| {
        let whole = found.get(0).expect("whole match");
        let before = masked[..whole.start()].chars().next_back();
        let after = masked[whole.end()..].chars().next();
        let glued = before.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '.')
            || after.is_some_and(|c| c.is_ascii_alphabetic() || c == '_');
        if glued {
            whole.as_str().to_string()
        } else {
            "<time>".to_string()
        }
    });
    label.replace_all(&masked, "${1}<time>").into_owned()
}

fn mask(value: &mut Value) {
    match value {
        Value::String(s) => *s = untimed(s),
        Value::Array(items) => items.iter_mut().for_each(mask),
        Value::Object(fields) => {
            for (key, item) in fields.iter_mut() {
                if key.to_ascii_lowercase().starts_with("duration") && item.is_number() {
                    *item = json!("<time>");
                } else {
                    mask(item);
                }
            }
        }
        _ => {}
    }
}

fn read_run(file: &Path) -> Option<(String, String, u64)> {
    let run: Value = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    Some((
        text(&run, "call")?.to_string(),
        text(&run, "outcome")?.to_string(),
        run.get("n")?.as_u64()?,
    ))
}

fn record(payload: &Value, file: &Path, outcome_key: &str) {
    let call = signature(payload);
    let mut result = payload.get(outcome_key).cloned().unwrap_or_default();
    mask(&mut result);
    let outcome = hash(&json!([outcome_key, result]).to_string());
    let n = match read_run(file) {
        Some((c, o, n)) if c == call && o == outcome => n.saturating_add(1),
        _ => 1,
    };
    if let Some(dir) = file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(
        file,
        json!({ "call": call, "outcome": outcome, "n": n }).to_string(),
    );
}

/// Histories of subagents that never stopped cleanly.
fn sweep(root: &Path) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let stale = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .is_ok_and(|at| at.elapsed().is_ok_and(|age| age > STALE));
        if stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Handles one hook event. Returns the refusal reason for a repeated `PreToolUse` call.
pub fn handle(payload: &Value, root: &Path) -> Option<String> {
    let file = history_file(payload, root)?;
    match text(payload, "hook_event_name")? {
        "PreToolUse" => {
            let (call, _, n) = read_run(&file)?;
            if n < REPEATS || call != signature(payload) {
                return None;
            }
            let tool = text(payload, "tool_name").unwrap_or_default();
            return Some(format!(
                "Oathbound: \"{tool}\" was already called {n} times in a row with the same input and the same result. Do not repeat it. Try something different, or stop and report the blocker."
            ));
        }
        "PostToolUse" => record(payload, &file, "tool_response"),
        "PostToolUseFailure" => record(payload, &file, "error"),
        "SubagentStop" => {
            let _ = fs::remove_file(&file);
            sweep(root);
        }
        _ => {}
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("oathbound-loop-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn event(name: &str, description: &str, response: Value) -> Value {
        json!({
            "hook_event_name": name, "session_id": "s", "agent_id": "a",
            "agent_type": "oathbound:smith", "tool_name": "Bash",
            "tool_input": { "command": "npm test", "description": description },
            "tool_response": response, "error": "Exit code 1",
        })
    }

    fn refused(dir: &Path) -> bool {
        handle(&event("PreToolUse", "again", Value::Null), dir).is_some()
    }

    #[test]
    fn refuses_only_after_three_identical_outcomes() {
        let dir = root("repeat");
        for (i, ms) in ["12ms", "1m 3s", "7.5 seconds"].iter().enumerate() {
            assert!(!refused(&dir), "refused after {i} outcomes");
            let done = json!({ "stdout": format!("ok in {ms} at 10:0{i}:00"), "duration_ms": i });
            handle(&event("PostToolUse", ms, done), &dir);
        }
        assert!(refused(&dir));
        handle(&event("SubagentStop", "", Value::Null), &dir);
        assert!(!refused(&dir));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_rtk_prefix_does_not_hide_a_repeat() {
        let dir = root("rtk");
        let mut rewritten = event("PostToolUse", "", json!("a"));
        rewritten["tool_input"]["command"] = json!("rtk npm test");
        for _ in 0..3 {
            assert!(!refused(&dir));
            handle(&rewritten, &dir);
        }
        assert!(refused(&dir));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_changed_result_or_another_call_restarts_the_run() {
        let dir = root("restart");
        for out in ["a", "a", "b", "b"] {
            handle(&event("PostToolUse", "", json!(out)), &dir);
        }
        assert!(!refused(&dir));
        for _ in 0..3 {
            handle(&event("PostToolUseFailure", "", Value::Null), &dir);
        }
        assert!(refused(&dir));
        let mut other = event("PostToolUse", "", json!("a"));
        other["tool_input"]["command"] = json!("ls");
        handle(&other, &dir);
        assert!(!refused(&dir));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn ignores_the_main_agent_and_foreign_subagents_and_stores_no_content() {
        let dir = root("scope");
        let mut main = event("PostToolUse", "", json!("secret-output"));
        main.as_object_mut().unwrap().remove("agent_id");
        let mut foreign = event("PostToolUse", "", json!("secret-output"));
        foreign["agent_type"] = json!("other:smith");
        handle(&main, &dir);
        handle(&foreign, &dir);
        assert!(!dir.exists());
        handle(&event("PostToolUse", "", json!("secret-output")), &dir);
        let stored: Vec<_> = fs::read_dir(&dir).unwrap().flatten().collect();
        assert_eq!(stored.len(), 1);
        let content = fs::read_to_string(stored[0].path()).unwrap();
        assert!(!content.contains("secret-output") && !content.contains("npm test"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn masks_times_but_not_other_numbers() {
        assert_eq!(untimed("done in 1m30s"), "done in <time>");
        assert_eq!(untimed("2026-12-29T10:00:00Z"), "<time>");
        assert_eq!(untimed("duration: 42"), "duration: <time>");
        for kept in ["5mb", "v1.2s", "3 matches", "exit code 2"] {
            assert_eq!(untimed(kept), kept);
        }
    }
}
