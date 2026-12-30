#!/usr/bin/env python3
"""Validates an AGENTS.md draft: line budget, referenced paths, and secrets."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("private_key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("github_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{20,}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z\-_]{35}\b")),
    ("openai_like_key", re.compile(r"\bsk-[A-Za-z0-9]{20,}\b")),
    (
        "inline_secret_assignment",
        re.compile(
            r"(?i)\b(?:api[_-]?key|secret|token|password|passwd)\b\s*[:=]\s*['\"][^'\"\s]{8,}['\"]"
        ),
    ),
]

DYNAMIC_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("shell_substitution", re.compile(r"\$\((?:date|git)\b")),
    ("volatile_metadata", re.compile(r"(?im)^\s*(?:last updated|current branch|commit hash)\s*:")),
]

PATH_TOKEN_RE = re.compile(r"`([^`\n]+)`")


def extract_candidate_paths(text: str) -> list[str]:
    """Extracts relative paths cited in backticks that look like local files/directories."""
    candidates: list[str] = []
    for token in PATH_TOKEN_RE.findall(text):
        token = token.strip()
        if not token or " " in token or "..." in token or "*" in token:
            continue
        if token.startswith(("http://", "https://", "-", "--", "$", "<", "\\")):
            continue
        if any(ch in token for ch in "<>[]{}|"):
            continue
        if "/" not in token and "\\" not in token:
            continue
        # Ignore common flags/commands with a slash (e.g., CI/CD, lint/typecheck)
        if token.lower() in {"ci/cd", "lint/typecheck"}:
            continue
        candidates.append(token.rstrip(".,;:"))
    return sorted(set(candidates))


def validate_agents_md(
    file_path: Path,
    repo_root: Path,
    target_lines: int = 60,
    ceiling_lines: int = 80,
    hard_fail_lines: int = 150,
) -> int:
    """Runs the checks and returns 0 if passed, 1 if failed."""
    if not file_path.is_file():
        print(f"ERROR: file not found: {file_path}", file=sys.stderr)
        return 1

    content = file_path.read_text(encoding="utf-8")
    lines = content.splitlines()
    line_count = len(lines)

    errors: list[str] = []
    warnings: list[str] = []

    if line_count > hard_fail_lines:
        errors.append(f"Budget exceeded: {line_count} lines (maximum limit {hard_fail_lines}; failed).")
    elif line_count > ceiling_lines:
        warnings.append(f"Above the recommended ceiling: {line_count} lines (ceiling {ceiling_lines}, default {target_lines}).")
    elif line_count > target_lines:
        warnings.append(f"Above the default: {line_count} lines (default {target_lines}, ceiling {ceiling_lines}).")

    for name, pattern in SECRET_PATTERNS:
        for idx, line in enumerate(lines, start=1):
            if pattern.search(line):
                errors.append(f"Possible secret ({name}) on line {idx}.")

    for name, pattern in DYNAMIC_PATTERNS:
        for idx, line in enumerate(lines, start=1):
            if pattern.search(line):
                warnings.append(f"Possible dynamic content ({name}) on line {idx} — hurts prompt caching.")

    missing_paths: list[str] = []
    for cand in extract_candidate_paths(content):
        resolved = (repo_root / cand).resolve()
        if not resolved.exists():
            missing_paths.append(cand)
    if missing_paths:
        warnings.append("Referenced paths not found in the repository: " + ", ".join(missing_paths))

    print(f"FILE: {file_path} ({line_count} lines | default<={target_lines} ceiling<={ceiling_lines} max<={hard_fail_lines})")
    for w in warnings:
        print(f"WARN: {w}")
    for e in errors:
        print(f"FAIL: {e}")

    if not errors and not warnings:
        print("OK: passed with no warnings.")
    return 1 if errors else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Validates the budget, paths, and secrets of an AGENTS.md.")
    parser.add_argument("file", type=Path, help="Path to the AGENTS.md (or draft)")
    parser.add_argument("--root", type=Path, default=None, help="Repository root (default: the file's folder)")
    parser.add_argument("--target", type=int, default=60, help="Default line budget (60)")
    parser.add_argument("--ceiling", type=int, default=80, help="Line ceiling (80)")
    parser.add_argument("--max-lines", type=int, default=150, help="Failure limit (150)")
    args = parser.parse_args()

    repo_root = args.root if args.root is not None else args.file.resolve().parent
    return validate_agents_md(args.file, repo_root, args.target, args.ceiling, args.max_lines)


if __name__ == "__main__":
    raise SystemExit(main())
