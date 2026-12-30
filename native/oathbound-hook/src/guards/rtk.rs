//! RTK (Rust Token Killer) runs another command and compacts its output. Guards look through the
//! prefix, so a command gets the same decision with or without it.

use crate::guards::readonly::command_name;
use regex::Regex;
use std::borrow::Cow;
use std::sync::OnceLock;

/// Subcommands that run the command that follows them.
const WRAPPERS: &[&str] = &["proxy", "bypass", "run", "err", "test", "summary"];

const START: &str = r"(?i)((?:^|[;&|\n(])\s*)";
const PROGRAM: &str =
    r#"["']?(?:[^\s;&|()"']*[\\/])?rtk(?:\.exe)?["']?(?:\s+(?:-v+|--verbose|--skip-env))*\s+"#;

fn is_option(token: &str) -> bool {
    matches!(token, "--verbose" | "--skip-env" | "--")
        || token
            .strip_prefix('-')
            .is_some_and(|v| !v.is_empty() && v.chars().all(|c| c == 'v'))
}

/// Index of the first token after any RTK prefix; 0 when there is none.
pub fn skip_prefix(tokens: &[String]) -> usize {
    let mut i = 0;
    while tokens.get(i).is_some_and(|t| command_name(t) == "rtk") {
        i += 1;
        while tokens.get(i).is_some_and(|t| is_option(t)) {
            i += 1;
        }
        if tokens.get(i).is_some_and(|t| WRAPPERS.contains(&t.as_str())) {
            i += 1;
            while tokens.get(i).is_some_and(|t| is_option(t)) {
                i += 1;
            }
        }
    }
    i
}

/// Removes the RTK prefix from every command in a shell line.
pub fn strip(command: &str) -> Cow<'_, str> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        let wrappers = WRAPPERS.join("|");
        Regex::new(&format!(
            r"{START}(?:{PROGRAM}(?:(?:{wrappers})(?:\s+(?:--skip-env|--))*\s+)?)+"
        ))
        .unwrap()
    });
    re.replace_all(command, "$1")
}

/// RTK running a quoted command string through a shell, like "bash -c".
pub fn runs_shell_string(command: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(&format!(
            r"{START}(?:{PROGRAM}(?:(?:proxy|bypass)\s+)?)+(?:run|err|test|summary)(?:\s+--skip-env)*\s+(?:-c|--command\b|--shell\b)"
        ))
        .unwrap()
    })
    .is_match(command)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::guards::{destructive, read_size, readonly};
    use serde_json::json;

    const PREFIXES: &[&str] = &[
        "rtk",
        "rtk.exe",
        "C:/bin/rtk",
        r"& 'C:\bin\rtk.exe'",
        "rtk -v",
        "rtk --skip-env",
        "rtk proxy",
        "rtk proxy --",
        "rtk bypass",
        "rtk run",
        "rtk err --skip-env",
        "rtk test",
        "rtk summary",
        "rtk proxy rtk",
    ];

    fn bash(command: &str) -> serde_json::Value {
        json!({ "tool_name": "Bash", "tool_input": { "command": command } })
    }

    #[test]
    fn guards_decide_the_same_with_and_without_the_prefix() {
        for prefix in PREFIXES {
            for command in ["git push", "git rm a", "git worktree remove x", "rm -rf x", "bash -c x"] {
                for line in [format!("{prefix} {command}"), format!("ls && {prefix} {command}")] {
                    assert!(destructive::evaluate(&bash(&line)).is_some(), "should block: {line}");
                    assert!(readonly::evaluate(Some(&line)).is_some(), "should block: {line}");
                }
            }
            for command in ["git status", "git log -- rm", "git worktree list"] {
                let line = format!("{prefix} {command}");
                assert!(destructive::evaluate(&bash(&line)).is_none(), "should allow: {line}");
            }
            let line = format!("{prefix} cat a.txt");
            assert!(read_size::evaluate(&bash(&line)).is_some(), "should block: {line}");
            let line = format!("{prefix} git status");
            assert!(readonly::evaluate(Some(&line)).is_none(), "should allow: {line}");
        }
    }

    #[test]
    fn blocks_command_strings_run_through_a_shell() {
        for command in [
            "rtk run -c 'git push'",
            "rtk run --command='git push'",
            "rtk run --shell bash -c 'git push'",
            "rtk err --shell bash 'git push'",
        ] {
            assert!(destructive::evaluate(&bash(command)).is_some(), "should block: {command}");
            assert!(readonly::evaluate(Some(command)).is_some(), "should block: {command}");
        }
        assert!(destructive::evaluate(&bash("rtk test pytest -c setup.cfg")).is_none());
    }

    #[test]
    fn strip_keeps_the_rest_of_the_line() {
        assert_eq!(strip("rtk git status && rtk proxy npm test"), "git status && npm test");
        for kept in ["npm test", "echo rtk git", "rtkit run x", "rtk"] {
            assert_eq!(strip(kept), kept);
        }
    }
}
