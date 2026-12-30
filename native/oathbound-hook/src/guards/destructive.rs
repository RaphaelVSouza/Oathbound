use crate::guards::rtk;
use regex::{Captures, Regex};
use serde_json::Value;
use std::borrow::Cow;
use std::sync::OnceLock;

const COMMAND_START: &str = r"(?i)(?:^|[;&|\n(]|&&)\s*";
/// Git's global options, which come before the subcommand. "-C" also matches "-c".
const GIT_OPTIONS: &str = r#"(?:\s+(?:-p|--paginate|--bare|--no-[a-z-]+|--(?:literal|glob|noglob|icase)-pathspecs|(?:-C\s+|--exec-path=|--(?:git-dir|work-tree|namespace|config-env|attr-source|super-prefix)(?:=|\s+))(?:"[^"]*"|'[^']*'|\\.|[^\s"'])+))*"#;

/// Programs the rules below look for at the start of a command.
const PROGRAMS: &[&str] = &[
    "rtk", "git", "gh", "npm", "pnpm", "yarn", "rm", "rmdir", "unlink", "shred", "bash", "sh",
    "zsh", "cmd", "powershell", "pwsh",
];

/// Reduces a known program to its bare name: "C:\Git\cmd\git.exe" becomes "git".
fn bare_programs(command: &str) -> Cow<'_, str> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(&format!(
            r#"({COMMAND_START})(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|()"']+))"#
        ))
        .unwrap()
    });
    re.replace_all(command, |found: &Captures| {
        let program = found
            .get(2)
            .or_else(|| found.get(3))
            .or_else(|| found.get(4))
            .map_or("", |m| m.as_str());
        let name = program.rsplit(['/', '\\']).next().unwrap_or(program);
        let name = name.to_ascii_lowercase();
        let name = [".exe", ".cmd", ".bat"]
            .iter()
            .find_map(|ext| name.strip_suffix(ext))
            .unwrap_or(&name);
        if PROGRAMS.contains(&name) {
            format!("{}{name}", &found[1])
        } else {
            found[0].to_string()
        }
    })
}

fn re_git_mut() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(&format!(
            r"{COMMAND_START}git{GIT_OPTIONS}\s+(commit|push|rm|reset|clean|rebase|merge|cherry-pick|revert|am|apply|stash|checkout|restore|switch|filter-branch|gc|prune|update-ref|config|remote|worktree\s+remove)\b"
        ))
        .unwrap()
    })
}

fn re_git_ref() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(&format!(
            r"{COMMAND_START}git{GIT_OPTIONS}\s+(branch\s+(?:-\S*[dDmM]\S*|--delete|--move)|tag\s+(?:-\S*d\S*|--delete)|reflog\s+(?:expire|delete))\b"
        ))
        .unwrap()
    })
}

fn re_remove() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(&format!(
            r"{COMMAND_START}(rm|rmdir|del|erase|rd|remove-item|ri|unlink|shred)\b"
        ))
        .unwrap()
    })
}

fn re_find() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\bfind\b[^;&|\n]*\s-(delete|exec|execdir)\b").unwrap())
}

fn re_gh() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(&format!(
            r"{COMMAND_START}gh\s+(pr\s+(create|merge|close|edit|comment|review|ready)|issue\s+(create|close|edit|comment|delete)|release\b|repo\s+(create|delete|edit|rename)|api\b[^;&|\n]*(-X|--method)\s*(POST|PUT|PATCH|DELETE))"
        ))
        .unwrap()
    })
}

fn re_publish() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(&format!(r"{COMMAND_START}(npm|pnpm|yarn)\s+publish\b")).unwrap())
}

fn re_shell_wrapper() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(&format!(
            r"{COMMAND_START}(bash|sh|zsh|cmd|powershell|pwsh)(?:\.exe)?\b[^;&|\n]*\s(-c|-command|-encodedcommand|/c)\b"
        ))
        .unwrap()
    })
}

fn re_eval() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(&format!(r"{COMMAND_START}(eval|invoke-expression|iex)\b")).unwrap()
    })
}

fn extract_command<'a>(payload: &'a Value, tool_name: &str) -> Option<&'a str> {
    let input = payload.get("tool_input")?;
    match tool_name {
        "Bash" | "PowerShell" => input.get("command").and_then(|v| v.as_str()),
        "exec_command" | "tools.exec_command" => input
            .get("cmd")
            .or_else(|| input.get("command"))
            .and_then(|v| v.as_str()),
        _ => None,
    }
}

pub fn evaluate(payload: &Value) -> Option<String> {
    let tool = payload.get("tool_name").and_then(|v| v.as_str())?;
    if !matches!(
        tool,
        "Bash" | "PowerShell" | "exec_command" | "tools.exec_command"
    ) {
        return None;
    }
    let Some(cmd) = extract_command(payload, tool) else {
        return Some("empty or missing command".to_string());
    };
    if cmd.trim().is_empty() {
        return Some("empty or missing command".to_string());
    }

    // Twice: the program behind an RTK prefix only starts the command once the prefix is gone.
    let cmd = bare_programs(cmd);
    if rtk::runs_shell_string(&cmd) {
        return Some("shell wrapper hides the actual command".to_string());
    }
    let cmd = rtk::strip(&cmd);
    let cmd = bare_programs(&cmd);
    let cmd = cmd.as_ref();
    let lower = cmd.to_ascii_lowercase();

    if lower.contains("git") {
        if let Some(m) = re_git_mut().captures(cmd) {
            return Some(format!(
                "Matched the git {} rule for commands that can change Git history, local state, or remotes.",
                &m[1]
            ));
        }
        if lower.contains("branch") || lower.contains("tag") || lower.contains("reflog") {
            if let Some(m) = re_git_ref().captures(cmd) {
                let sub = m[1].split_whitespace().next().unwrap_or("");
                return Some(format!("git {sub} deletes or moves a reference"));
            }
        }
    }

    if lower.contains("rm")
        || lower.contains("del")
        || lower.contains("erase")
        || lower.contains("rd")
        || lower.contains("remove-item")
        || lower.contains("ri")
        || lower.contains("unlink")
        || lower.contains("shred")
    {
        if let Some(m) = re_remove().captures(cmd) {
            return Some(format!("{} removes a file or directory", &m[1]));
        }
    }

    if lower.contains("find") && re_find().is_match(cmd) {
        return Some("find with a delete/execute action".to_string());
    }

    if lower.contains("gh") && re_gh().is_match(cmd) {
        return Some("gh performs a remote write".to_string());
    }

    if lower.contains("publish") && re_publish().is_match(cmd) {
        return Some("publish is a remote write".to_string());
    }

    if (lower.contains("sh") || lower.contains("cmd") || lower.contains("powershell"))
        && re_shell_wrapper().is_match(cmd)
    {
        return Some("shell wrapper hides the actual command".to_string());
    }

    if (lower.contains("eval") || lower.contains("invoke-expression") || lower.contains("iex"))
        && re_eval().is_match(cmd)
    {
        return Some("eval/Invoke-Expression hides the actual command".to_string());
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn evaluates_bash_and_powershell_commands() {
        for tool in ["Bash", "PowerShell"] {
            let allow =
                json!({ "tool_name": tool, "tool_input": { "command": "git status --short" } });
            assert!(evaluate(&allow).is_none());

            let deny = json!({ "tool_name": tool, "tool_input": { "command": "git commit -m x" } });
            assert!(evaluate(&deny).is_some());

            let missing = json!({ "tool_name": tool, "tool_input": { "cmd": "git status" } });
            assert_eq!(
                evaluate(&missing).as_deref(),
                Some("empty or missing command")
            );
        }
    }

    #[test]
    fn evaluates_codex_exec_command_with_cmd_and_command() {
        for tool in ["exec_command", "tools.exec_command"] {
            let allow = json!({ "tool_name": tool, "tool_input": { "cmd": "git status --short" } });
            assert!(evaluate(&allow).is_none());

            let deny = json!({ "tool_name": tool, "tool_input": { "cmd": "git commit -m x" } });
            assert!(evaluate(&deny).is_some());

            let deny_rm = json!({ "tool_name": tool, "tool_input": { "cmd": "rm -rf tmp" } });
            assert!(evaluate(&deny_rm).is_some());

            let fallback_command =
                json!({ "tool_name": tool, "tool_input": { "command": "git push" } });
            assert!(evaluate(&fallback_command).is_some());

            let empty = json!({ "tool_name": tool, "tool_input": { "cmd": "   " } });
            assert_eq!(
                evaluate(&empty).as_deref(),
                Some("empty or missing command")
            );
        }
    }

    #[test]
    fn blocks_git_rm_without_blocking_lookalikes() {
        for command in [
            "git rm -r -- docs",
            "git rm --cached a.txt",
            "git -C sub rm a.txt",
            "rtk git rm a.txt",
            "git status && git rm a.txt",
        ] {
            let payload = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
            assert!(evaluate(&payload).is_some(), "should block: {command}");
        }
        for command in ["git log -- rm", "git grep rm", "git diff rm.txt"] {
            let payload = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
            assert!(evaluate(&payload).is_none(), "should allow: {command}");
        }
    }

    #[test]
    fn sees_programs_through_paths_quotes_and_extensions() {
        for command in [
            "git.exe push",
            "GIT.EXE push",
            "/usr/bin/git push",
            r"C:\Git\cmd\git.exe push",
            r#"& "C:\Program Files\Git\cmd\git.exe" push"#,
            r#""git" push"#,
            "git status;git.exe push",
            "rtk git.exe push",
            r#"& "C:\Program Files\rtk\rtk.exe" run git.exe push"#,
            "git.exe -C sub worktree remove x",
            "gh.exe pr merge 1",
            "npm.cmd publish",
            "/bin/rm -rf x",
            "del/q x",
        ] {
            let payload = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
            assert!(evaluate(&payload).is_some(), "should block: {command}");
        }
        for command in [
            "git.exe status",
            r#"& "C:\Program Files\Git\cmd\git.exe" log"#,
            "./rm/build.sh",
            "./git.exe.txt push",
            "cat docs/git.exe push",
        ] {
            let payload = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
            assert!(evaluate(&payload).is_none(), "should allow: {command}");
        }
    }

    #[test]
    fn sees_the_git_subcommand_through_global_options() {
        for options in [
            "--git-dir=x",
            "--git-dir x",
            "--work-tree='a b'",
            "--namespace=n --bare",
            "--config-env=a.b=C",
            "--exec-path=/x",
            "-P",
            "-p",
            "--no-optional-locks --literal-pathspecs",
            r#"-C "a b""#,
            r"-C a\ b",
            "-c user.name='a b'",
        ] {
            for (sub, blocked) in [
                ("push", true),
                ("branch -D x", true),
                ("status", false),
                ("log -- push", false),
            ] {
                let command = format!("git {options} {sub}");
                let payload = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
                assert_eq!(evaluate(&payload).is_some(), blocked, "{command}");
            }
        }
        for command in ["git -C push status", "git --git-dir push status", "git --help push"] {
            let payload = json!({ "tool_name": "Bash", "tool_input": { "command": command } });
            assert!(evaluate(&payload).is_none(), "should allow: {command}");
        }
    }

    #[test]
    fn ignores_non_shell_tools() {
        let read = json!({ "tool_name": "Read", "tool_input": { "file_path": "a.rs" } });
        assert!(evaluate(&read).is_none());
    }
}
