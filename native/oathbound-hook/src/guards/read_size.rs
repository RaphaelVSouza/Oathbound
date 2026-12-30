use crate::guards::readonly::{split_command, command_name};
use serde_json::Value;

const MAX_LINES: i64 = 150;
const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico"];
const GIT_SUMMARY_FLAGS: &[&str] = &[
    "--stat",
    "--name-only",
    "--name-status",
    "--numstat",
    "--shortstat",
    "--summary",
    "--check",
];

fn limit_from(args: &[String], short_flags: &[&str], long_flags: &[&str]) -> Option<Result<i64, ()>> {
    for i in 0..args.len() {
        let a = args[i].to_ascii_lowercase();
        let mut v: Option<&str> = None;

        for f in long_flags {
            if a == *f {
                v = args.get(i + 1).map(|s| s.as_str());
            } else if let Some(rest) = a.strip_prefix(f).and_then(|r| r.strip_prefix('=')) {
                v = Some(rest);
            }
        }
        for f in short_flags {
            if a == *f {
                v = args.get(i + 1).map(|s| s.as_str());
            } else if let Some(rest) = a.strip_prefix(f) {
                if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                    v = Some(rest);
                }
            }
        }
        if v.is_none() && a.starts_with('-') && a.len() > 1 && a[1..].chars().all(|c| c.is_ascii_digit()) {
            v = Some(&a[1..]);
        }
        if let Some(raw) = v {
            let cleaned = raw.strip_prefix('+').unwrap_or(raw);
            return Some(cleaned.parse::<i64>().map_err(|_| ()));
        }
    }
    None
}

fn check_segment(tokens: &[String]) -> Option<String> {
    let mut start = 0;
    if command_name(&tokens[0]) == "rtk" {
        start += 1;
        if tokens.get(start).map(|s| s.as_str()) == Some("proxy") {
            start += 1;
        }
        if start >= tokens.len() {
            return None;
        }
        if tokens[start] == "read" {
            return Some("rtk read reads the entire file. Use Read with offset and limit".to_string());
        }
    }
    let cmd = command_name(&tokens[start]);
    let args = &tokens[start + 1..];

    if matches!(cmd.as_str(), "cat" | "get-content" | "gc" | "type") {
        if matches!(cmd.as_str(), "get-content" | "gc") {
            if let Some(Ok(n)) = limit_from(args, &[], &["-totalcount", "-tail", "-first"]) {
                if n <= MAX_LINES {
                    return None;
                }
            }
        }
        return Some(format!(
            "{cmd} reads the entire file. Use Read with offset and limit (<= {MAX_LINES}) or Grep -n"
        ));
    }
    if matches!(cmd.as_str(), "head" | "tail") {
        match limit_from(args, &["-n"], &["--lines"]) {
            Some(Ok(n)) if n <= MAX_LINES => {}
            _ => return Some(format!("{cmd} requires -n <= {MAX_LINES}")),
        }
        if args.iter().any(|a| a.starts_with("-c") || a.starts_with("--bytes")) {
            return Some(format!("{cmd} -c is not allowed; use -n <= {MAX_LINES}"));
        }
        return None;
    }
    if cmd == "git" {
        let mut i = 0;
        while i < args.len() {
            if args[i] == "--no-pager" {
                i += 1;
            } else if args[i] == "-C" && i + 1 < args.len() {
                i += 2;
            } else {
                break;
            }
        }
        let Some(sub) = args.get(i) else {
            return None;
        };
        if sub != "diff" && sub != "show" {
            return None;
        }
        let rest = &args[i + 1..];
        if rest.iter().any(|a| GIT_SUMMARY_FLAGS.contains(&a.as_str())) {
            return None;
        }
        if rest.iter().any(|a| a == "--") {
            return None;
        }
        return Some(format!(
            "git {sub} without --stat/--name-only or a path (-- <file>) may produce a huge diff. Run --stat first and review each file"
        ));
    }
    None
}

fn evaluate_bash(command: Option<&str>) -> Option<String> {
    let Some(cmd) = command else {
        return Some("empty or missing command".to_string());
    };
    if cmd.trim().is_empty() {
        return Some("empty or missing command".to_string());
    }
    let segments = match split_command(cmd) {
        Ok(s) => s,
        Err(error) => return Some(format!("unsupported construct ({error})")),
    };
    for seg in &segments {
        if let Some(reason) = check_segment(seg) {
            return Some(reason);
        }
    }
    None
}

fn is_image_path(input: Option<&Value>) -> bool {
    let Some(path) = input
        .and_then(|v| v.get("file_path").or_else(|| v.get("path")))
        .and_then(Value::as_str)
    else {
        return false;
    };
    std::path::Path::new(path.trim())
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| IMAGE_EXTENSIONS.iter().any(|allowed| ext.eq_ignore_ascii_case(allowed)))
}

fn evaluate_read(input: Option<&Value>) -> Option<String> {
    if is_image_path(input) {
        return None;
    }
    let limit = input.and_then(|v| v.get("limit"));
    match limit.and_then(Value::as_i64) {
        Some(n) if n > MAX_LINES => {
            Some(format!("Read with limit {n} > {MAX_LINES}. Split the read"))
        }
        Some(n) if n > 0 => None,
        _ if limit.is_some() => Some(format!(
            "Read limit must be an integer from 1 to {MAX_LINES}. Use offset to select the next slice"
        )),
        _ => Some(format!("Read without limit. Pass offset and limit <= {MAX_LINES}")),
    }
}

pub fn evaluate(payload: &Value) -> Option<String> {
    let tool = payload.get("tool_name").and_then(|v| v.as_str())?;
    match tool {
        "Read" => evaluate_read(payload.get("tool_input")),
        "Bash" | "PowerShell" => evaluate_bash(
            payload
                .get("tool_input")
                .and_then(|v| v.get("command"))
                .and_then(|v| v.as_str()),
        ),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn read_denial_explains_how_to_correct_invalid_limit() {
        let missing = json!({"file_path": "a.md"});
        assert!(evaluate_read(Some(&missing)).unwrap().contains("without limit"));
        for limit in [json!(0), json!(-1), json!("10"), json!(1.5), Value::Null] {
            let input = json!({"file_path": "a.md", "limit": limit});
            let message = evaluate_read(Some(&input)).unwrap();
            assert_eq!(message, "Read limit must be an integer from 1 to 150. Use offset to select the next slice");
        }
    }

    #[test]
    fn powershell_enforces_read_size_guards() {
        let unbounded_gc = json!({
            "tool_name": "PowerShell",
            "tool_input": { "command": "Get-Content src/main.rs" }
        });
        assert!(evaluate(&unbounded_gc).is_some());

        let bounded_gc = json!({
            "tool_name": "PowerShell",
            "tool_input": { "command": "Get-Content src/main.rs -TotalCount 50" }
        });
        assert!(evaluate(&bounded_gc).is_none());

        let unbounded_diff = json!({
            "tool_name": "PowerShell",
            "tool_input": { "command": "git diff" }
        });
        assert!(evaluate(&unbounded_diff).is_some());
    }

    #[test]
    fn read_exempts_image_extensions_case_insensitively() {
        for path in [
            "screenshot.png",
            "assets/LOGO.PNG",
            "photo.jpg",
            "photo.JPEG",
            "anim.gif",
            "hero.webp",
            "icon.bmp",
            "diagram.svg",
            "favicon.ICO",
            r"C:\tmp\sub\Preview.WebP",
        ] {
            let payload = json!({
                "tool_name": "Read",
                "tool_input": { "file_path": path }
            });
            assert!(
                evaluate(&payload).is_none(),
                "expected image {path} to be exempt from Read limit"
            );
        }
    }

    #[test]
    fn read_still_enforces_limit_on_text_and_unknown_files() {
        for path in ["src/main.rs", "README.md", "notes.txt", "fake.png.txt", "Makefile"] {
            let without_limit = json!({
                "tool_name": "Read",
                "tool_input": { "file_path": path }
            });
            assert!(
                evaluate(&without_limit).is_some(),
                "expected {path} without limit to be denied"
            );

            let over_limit = json!({
                "tool_name": "Read",
                "tool_input": { "file_path": path, "limit": 151 }
            });
            assert!(
                evaluate(&over_limit).is_some(),
                "expected {path} with limit > 150 to be denied"
            );

            let within_limit = json!({
                "tool_name": "Read",
                "tool_input": { "file_path": path, "limit": 150 }
            });
            assert!(
                evaluate(&within_limit).is_none(),
                "expected {path} with limit 150 to be allowed"
            );
        }

        let missing_path = json!({
            "tool_name": "Read",
            "tool_input": {}
        });
        assert!(evaluate(&missing_path).is_some());
    }
}
