use regex::Regex;
use std::sync::OnceLock;

const GIT_READ_SUBCOMMANDS: &[&str] = &[
    "diff", "show", "log", "status", "blame", "ls-files", "ls-tree", "rev-parse",
    "rev-list", "cat-file", "grep", "shortlog", "describe", "diff-tree", "show-ref",
];

const GIT_BRANCH_OK: &[&str] = &[
    "--show-current", "-a", "-r", "-v", "-vv", "--list", "-l", "--contains", "--merged",
    "--no-merged",
];

const READ_COMMANDS: &[&str] = &[
    "rg", "grep", "egrep", "fgrep", "find", "ls", "dir", "tree", "cat", "head", "tail",
    "wc", "uniq", "file", "stat", "basename", "dirname", "realpath", "which", "pwd", "cd",
    "echo", "diff", "sort", "get-childitem", "get-content", "select-string", "test-path",
    "get-item", "measure-object",
];

const RTK_SUBCOMMANDS: &[&str] = &["read", "grep", "ls", "find", "rg", "diff", "tree"];

fn re_find_forbidden() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$").unwrap())
}

fn re_git_out() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^--(output|open-files-in-pager)(=|$)").unwrap())
}

fn re_short_o() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^-[a-zA-Z]*o").unwrap())
}

fn re_sort_long() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^--(output|compress-program)(=|$)").unwrap())
}

fn re_output_long() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^--output(=|$)").unwrap())
}

fn re_file_c() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^-[a-zA-Z]*C").unwrap())
}

fn re_rg_pre() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^--pre(=|$)").unwrap())
}

pub fn split_command(cmd: &str) -> Result<Vec<Vec<String>>, String> {
    let chars: Vec<char> = cmd.chars().collect();
    let mut segments: Vec<Vec<String>> = Vec::new();
    let mut tokens: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut has_token = false;
    let mut quote: Option<char> = None;

    let close_token = |tokens: &mut Vec<String>, current: &mut String, has_token: &mut bool| {
        if *has_token {
            tokens.push(std::mem::take(current));
        }
        current.clear();
        *has_token = false;
    };

    let close_segment = |segments: &mut Vec<Vec<String>>,
                          tokens: &mut Vec<String>,
                          current: &mut String,
                          has_token: &mut bool| {
        close_token(tokens, current, has_token);
        if !tokens.is_empty() {
            segments.push(std::mem::take(tokens));
        }
    };

    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if let Some(q) = quote {
            if q == '"' && c == '\\' {
                if i + 1 >= chars.len() {
                    return Err("incomplete escape".to_string());
                }
                i += 1;
                current.push(chars[i]);
                has_token = true;
                i += 1;
                continue;
            }
            if c == q {
                quote = None;
                i += 1;
                continue;
            }
            if q == '"' && (c == '`' || (c == '$' && chars.get(i + 1) == Some(&'('))) {
                return Err("command substitution".to_string());
            }
            current.push(c);
            has_token = true;
            i += 1;
            continue;
        }
        if c == '\\' {
            if i + 1 >= chars.len() {
                return Err("incomplete escape".to_string());
            }
            i += 1;
            current.push(chars[i]);
            has_token = true;
            i += 1;
            continue;
        }
        if c == '\'' || c == '"' {
            quote = Some(c);
            has_token = true;
            i += 1;
            continue;
        }
        if c == '`' || (c == '$' && chars.get(i + 1) == Some(&'(')) {
            return Err("command substitution".to_string());
        }
        if c == '>' || c == '<' {
            return Err("redirection".to_string());
        }
        if c == ';' || c == '|' || c == '&' || c == '\n' || c == '\r' {
            close_segment(&mut segments, &mut tokens, &mut current, &mut has_token);
            i += 1;
            continue;
        }
        if c == ' ' || c == '\t' {
            close_token(&mut tokens, &mut current, &mut has_token);
            i += 1;
            continue;
        }
        current.push(c);
        has_token = true;
        i += 1;
    }

    if quote.is_some() {
        return Err("unclosed quotes".to_string());
    }
    close_segment(&mut segments, &mut tokens, &mut current, &mut has_token);
    Ok(segments)
}

pub fn command_name(token: &str) -> String {
    let base = token
        .rsplit_once(['/', '\\'])
        .map(|(_, b)| b)
        .unwrap_or(token);
    let lower = base.to_ascii_lowercase();
    lower.strip_suffix(".exe").unwrap_or(&lower).to_string()
}

fn check_segment(tokens: &[String]) -> Option<String> {
    let mut start = 0;
    let mut via_rtk = false;
    if command_name(&tokens[0]) == "rtk" {
        via_rtk = true;
        start += 1;
        if tokens.get(start).map(|s| s.as_str()) == Some("proxy") {
            start += 1;
        }
        if start >= tokens.len() {
            return Some("rtk without a subcommand".to_string());
        }
    }
    if tokens[start].contains('=') {
        return Some("variable assignment before command".to_string());
    }
    let cmd = command_name(&tokens[start]);
    let args = &tokens[start + 1..];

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
            return Some("git without a subcommand".to_string());
        };
        let rest = &args[i + 1..];
        if sub == "branch" {
            if let Some(bad) = rest.iter().find(|a| !GIT_BRANCH_OK.contains(&a.as_str())) {
                return Some(format!("git branch with unsupported argument: {bad}"));
            }
            return None;
        }
        if !GIT_READ_SUBCOMMANDS.contains(&sub.as_str()) {
            return Some(format!("git {sub} is not read-only"));
        }
        if let Some(out) = rest
            .iter()
            .find(|a| re_git_out().is_match(a) || a.as_str() == "-o")
        {
            let flag = out.split('=').next().unwrap_or(out);
            return Some(format!("git with {flag} is not allowed"));
        }
        return None;
    }

    if cmd == "find" && args.iter().any(|a| re_find_forbidden().is_match(a)) {
        return Some("find with a write/execute action".to_string());
    }
    if cmd == "sort"
        && args
            .iter()
            .any(|a| re_short_o().is_match(a) || re_sort_long().is_match(a))
    {
        return Some("sort with write/execute options is not allowed".to_string());
    }
    if cmd == "tree"
        && args
            .iter()
            .any(|a| re_short_o().is_match(a) || re_output_long().is_match(a))
    {
        return Some("tree -o writes a file".to_string());
    }
    if cmd == "file"
        && args
            .iter()
            .any(|a| re_file_c().is_match(a) || a.as_str() == "--compile")
    {
        return Some("file -C writes a file".to_string());
    }
    if cmd == "rg" && args.iter().any(|a| re_rg_pre().is_match(a)) {
        return Some("rg --pre executes a command".to_string());
    }
    if cmd == "uniq" {
        let mut after_double_dash = false;
        let mut positionals = 0usize;
        let mut j = 0;
        while j < args.len() {
            let a = args[j].as_str();
            if !after_double_dash && a == "--" {
                after_double_dash = true;
                j += 1;
                continue;
            }
            if !after_double_dash && a.starts_with('-') && a != "-" {
                if (a == "-f" || a == "-s" || a == "-w") && j + 1 < args.len() {
                    j += 2;
                    continue;
                }
                j += 1;
                continue;
            }
            positionals += 1;
            if positionals > 1 {
                return Some("uniq with an output file".to_string());
            }
            j += 1;
        }
    }

    if via_rtk && RTK_SUBCOMMANDS.contains(&cmd.as_str()) {
        return None;
    }
    if READ_COMMANDS.contains(&cmd.as_str()) {
        return None;
    }
    Some(format!("command outside the read-only allowlist: {cmd}"))
}

pub fn evaluate(command: Option<&str>) -> Option<String> {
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
    if segments.is_empty() {
        return Some("empty command".to_string());
    }
    for seg in &segments {
        if let Some(reason) = check_segment(seg) {
            return Some(reason);
        }
    }
    None
}
