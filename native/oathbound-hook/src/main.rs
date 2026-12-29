mod guards;

use guards::audit::{registrar, registrar_evento, registrar_falha, AuditExtra, AuditSource};
use guards::{destructive, loop_guard, read_size, readonly};
use serde_json::{json, Value};
use std::env;
use std::io::{self, Read, Write};

const MAX_STDIN_AUDIT: usize = 16 * 1024 * 1024;

fn read_stdin_limited(limit: usize) -> (String, bool) {
    let mut buf = Vec::new();
    let mut handle = io::stdin().take((limit + 1) as u64);
    let _ = handle.read_to_end(&mut buf);
    if buf.len() > limit {
        let prefix = String::from_utf8_lossy(&buf[..limit.min(4096)]).to_string();
        return (prefix, true);
    }
    (String::from_utf8_lossy(&buf).to_string(), false)
}

fn avaliar_plugin_agent_guard(payload: &Value) -> Option<String> {
    let agent_type = payload.get("agent_type").and_then(|v| v.as_str())?;
    match agent_type {
        "oathbound:assayer" | "oathbound:sentinel" => {
            if matches!(
                payload.get("tool_name").and_then(|v| v.as_str()),
                Some("Bash" | "PowerShell")
            ) {
                let cmd = payload
                    .get("tool_input")
                    .and_then(|v| v.get("command"))
                    .and_then(|v| v.as_str());
                if let Some(motivo) = readonly::avaliar(cmd) {
                    return Some(motivo);
                }
            }
            read_size::avaliar(payload)
        }
        "oathbound:scout" => {
            if payload.get("tool_name").and_then(|v| v.as_str()) == Some("Read") {
                read_size::avaliar(payload)
            } else {
                None
            }
        }
        "oathbound:smith" | "oathbound:scribe" => destructive::avaliar(payload),
        "oathbound:witness" => {
            if payload.get("tool_name").and_then(|v| v.as_str()) == Some("Read") {
                read_size::avaliar(payload)
            } else {
                destructive::avaliar(payload)
            }
        }
        _ => None,
    }
}

fn emit_deny(reason: &str) {
    let out = json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    });
    let _ = io::stdout().write_all(out.to_string().as_bytes());
}

fn run_guard(motivo_audit: &'static str, eval: fn(&Value) -> Option<String>, source: AuditSource) {
    let (raw, _) = read_stdin_limited(MAX_STDIN_AUDIT);
    let mut payload = Value::Null;
    let motivo = match serde_json::from_str::<Value>(&raw) {
        Ok(v) if v.is_object() => {
            payload = v;
            eval(&payload)
        }
        _ => Some("invalid hook input".to_string()),
    };
    let plugin_decision = matches!(source, AuditSource::ClaudePlugin)
        && payload
            .get("agent_type")
            .and_then(Value::as_str)
            .is_some_and(|name| name.starts_with("oathbound:"));
    if motivo.is_some() || plugin_decision {
        registrar_evento(
            &payload,
            Some(AuditExtra {
                bloqueado: motivo.is_some(),
                motivo: motivo.as_ref().map(|_| motivo_audit),
                erro: None,
            }),
            if plugin_decision {
                AuditSource::ClaudePlugin
            } else if matches!(source, AuditSource::ClaudePlugin) {
                AuditSource::Unspecified
            } else {
                source
            },
        );
    }
    if let Some(reason) = motivo {
        emit_deny(&reason);
    }
}

fn avaliar_readonly_payload(payload: &Value) -> Option<String> {
    let cmd = payload
        .get("tool_input")
        .and_then(|v| v.get("command"))
        .and_then(|v| v.as_str());
    readonly::avaliar(cmd)
}

fn run_plugin_agent_guard() {
    run_guard(
        "politica_do_agente",
        avaliar_plugin_agent_guard,
        AuditSource::ClaudePlugin,
    );
}

/// Fails open: unreadable input or history never blocks a call.
fn run_plugin_loop_guard() {
    let (raw, oversized) = read_stdin_limited(MAX_STDIN_AUDIT);
    let Some(data) = env::var_os("CLAUDE_PLUGIN_DATA") else {
        return;
    };
    if oversized {
        return;
    }
    let Ok(payload) = serde_json::from_str::<Value>(&raw) else {
        return;
    };
    let root = std::path::Path::new(&data).join("loop-history");
    if let Some(reason) = loop_guard::handle(&payload, &root) {
        registrar_evento(
            &payload,
            Some(AuditExtra {
                bloqueado: true,
                motivo: Some("chamada_repetida"),
                erro: None,
            }),
            AuditSource::ClaudePlugin,
        );
        emit_deny(&reason);
    }
}

fn run_readonly_guard() {
    run_guard(
        "somente_leitura",
        avaliar_readonly_payload,
        AuditSource::Unspecified,
    );
}

fn run_read_size_guard() {
    run_guard(
        "limite_de_leitura",
        read_size::avaliar,
        AuditSource::Unspecified,
    );
}

fn run_destructive_guard() {
    run_guard(
        "acao_destrutiva",
        |payload| {
            destructive::avaliar(payload)
                .map(|reason| format!("Oathbound command guard blocked this request. {reason}"))
        },
        AuditSource::Unspecified,
    );
}

fn evaluate_codex_subagent_guard(payload: &Value) -> Option<String> {
    if payload.get("hook_event_name").and_then(Value::as_str) == Some("PreToolUse")
        && payload.get("agent_id").is_none()
        && payload.get("agent_type").is_none()
    {
        return None;
    }
    destructive::avaliar(payload)
        .map(|reason| format!("Oathbound subagent guard blocked this request. {reason}"))
}

fn run_agent_audit() {
    let (raw, oversized) = read_stdin_limited(MAX_STDIN_AUDIT);
    if oversized {
        registrar_falha(&raw, "stdin_grande");
        return;
    }
    match serde_json::from_str::<Value>(&raw) {
        Ok(v) if v.is_object() => {
            registrar(&v, None);
        }
        _ => {
            registrar_falha(&raw, "json_invalido");
        }
    }
}

fn run_codex_agent_audit() {
    let (raw, oversized) = read_stdin_limited(MAX_STDIN_AUDIT);
    if oversized {
        return;
    }
    if let Ok(mut payload) = serde_json::from_str::<Value>(&raw) {
        let event = match payload.get("hook_event_name").and_then(Value::as_str) {
            Some("SubagentStart") => "SubagentStart",
            Some("SubagentStop") => "SubagentStop",
            _ => return,
        };
        payload["tool_name"] = json!(event);
        registrar_evento(&payload, None, AuditSource::Codex);
    }
}

fn main() {
    let sub = env::args().nth(1).unwrap_or_default();
    match sub.as_str() {
        "plugin-agent-guard" => run_plugin_agent_guard(),
        "plugin-loop-guard" => run_plugin_loop_guard(),
        "readonly-guard" => run_readonly_guard(),
        "read-size-guard" => run_read_size_guard(),
        "destructive-guard" => run_destructive_guard(),
        "codex-subagent-guard" => run_guard(
            "acao_destrutiva",
            evaluate_codex_subagent_guard,
            AuditSource::Codex,
        ),
        "agent-audit" => run_agent_audit(),
        "codex-agent-audit" => run_codex_agent_audit(),
        "--version" | "-V" => {
            println!("oathbound-hook {}", env!("CARGO_PKG_VERSION"));
        }
        _ => {
            eprintln!("Usage: oathbound-hook <plugin-agent-guard|plugin-loop-guard|readonly-guard|read-size-guard|destructive-guard|codex-subagent-guard|agent-audit|codex-agent-audit>");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn codex_subagent_guard_scopes_destructive_commands_to_spawned_agents() {
        for command in ["git commit -m x", "git push"] {
            let mut payload = json!({
                "hook_event_name": "PreToolUse",
                "tool_name": "Bash",
                "tool_input": { "command": command }
            });
            assert!(evaluate_codex_subagent_guard(&payload).is_none());
            assert!(destructive::avaliar(&payload).is_some());
            payload["agent_id"] = json!("agent-1");
            payload["agent_type"] = json!("smith");
            assert!(evaluate_codex_subagent_guard(&payload).is_some());
            payload["tool_input"]["command"] = json!("git status");
            assert!(evaluate_codex_subagent_guard(&payload).is_none());
        }
    }

    #[test]
    fn plugin_agent_guard_blocks_read_over_limit_for_readers() {
        for agent in ["oathbound:assayer", "oathbound:sentinel", "oathbound:scout"] {
            let p = json!({
                "agent_type": agent,
                "tool_name": "Read",
                "tool_input": { "file_path": "a.js", "limit": 151 }
            });
            assert!(
                avaliar_plugin_agent_guard(&p).is_some(),
                "expected deny for {agent}"
            );
        }
    }

    #[test]
    fn plugin_agent_guard_allows_safe_read_and_blocks_destructive_for_writers() {
        let safe = json!({
            "agent_type": "oathbound:smith",
            "tool_name": "Bash",
            "tool_input": { "command": "git status" }
        });
        assert!(avaliar_plugin_agent_guard(&safe).is_none());

        for agent in ["oathbound:smith", "oathbound:scribe"] {
            let commit = json!({
                "agent_type": agent,
                "tool_name": "Bash",
                "tool_input": { "command": "git commit -m x" }
            });
            assert!(
                avaliar_plugin_agent_guard(&commit).is_some(),
                "expected deny for {agent}"
            );
        }

        let other = json!({
            "agent_type": "outro:scout",
            "tool_name": "Read",
            "tool_input": { "file_path": "a.js", "limit": 999 }
        });
        assert!(avaliar_plugin_agent_guard(&other).is_none());
    }

    #[test]
    fn destructive_guard_prefilter_catches_all_categories() {
        let cases = [
            "git commit -m x",
            "git branch -D foo",
            "rm -rf tmp",
            "find . -name '*.tmp' -delete",
            "gh pr create --title x",
            "npm publish",
            "bash -c 'echo hi'",
            "iex 'echo hi'",
        ];
        for cmd in cases {
            let p = json!({ "tool_name": "Bash", "tool_input": { "command": cmd } });
            assert!(
                destructive::avaliar(&p).is_some(),
                "expected deny for {cmd}"
            );
        }
        let safe = json!({ "tool_name": "Bash", "tool_input": { "command": "cargo test -q" } });
        assert!(destructive::avaliar(&safe).is_none());
    }

    #[test]
    fn plugin_agent_guard_blocks_powershell_mutations_and_unbounded_reads_for_readonly_agents() {
        for agent in ["oathbound:assayer", "oathbound:sentinel"] {
            let mutate = json!({
                "agent_type": agent,
                "tool_name": "PowerShell",
                "tool_input": { "command": "Remove-Item README.md" }
            });
            assert!(
                avaliar_plugin_agent_guard(&mutate).is_some(),
                "expected PowerShell readonly deny for {agent}"
            );

            let unbounded = json!({
                "agent_type": agent,
                "tool_name": "PowerShell",
                "tool_input": { "command": "Get-Content README.md" }
            });
            assert!(
                avaliar_plugin_agent_guard(&unbounded).is_some(),
                "expected PowerShell read_size deny for {agent}"
            );

            let safe = json!({
                "agent_type": agent,
                "tool_name": "PowerShell",
                "tool_input": { "command": "git status --short" }
            });
            assert!(
                avaliar_plugin_agent_guard(&safe).is_none(),
                "expected safe PowerShell command allowed for {agent}"
            );
        }
    }
}
