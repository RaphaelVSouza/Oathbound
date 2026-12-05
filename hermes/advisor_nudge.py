"""Remind the executor about the Advisor skill after repeated verification failures.

The hook only appends a hint to a tool result; it never calls a model, delegates, or blocks.
A failure counts toward the streak only when it is the first one or an edit happened since the
previous failure, so re-running the same failing check does not trigger a reminder.
"""
import json
import re
import threading
from collections import OrderedDict

FAILURES_BEFORE_REMINDER = 2
MAX_REMINDERS_PER_SESSION = 2
MAX_TRACKED_SESSIONS = 256
EDIT_TOOLS = frozenset({"write_file", "patch"})

_VERIFY = re.compile(
    r"(?:"
    r"(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|lint|typecheck|check)"
    r"|node\s+--test"
    r"|cargo\s+(?:test|build|check|clippy)"
    r"|go\s+(?:test|build|vet)"
    r"|dotnet\s+(?:test|build)"
    r"|make\s+(?:test|check)"
    r"|(?:python3?|py)\s+-m\s+(?:pytest|unittest|mypy|ruff)"
    r"|pytest|mypy|ruff|jest|vitest|tsc|eslint"
    r"|npx\s+(?:jest|vitest|tsc|eslint)"
    r"|mvn|(?:\./)?gradlew?"
    r")(?=\s|$)"
)
_SEGMENTS = re.compile(r"&&|\|\||[;|&()\n]")
_ENV_ASSIGNMENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=\S*\s+")

REMINDER = (
    "[oathbound] {count} verification failures in a row after edits. If you face an architectural "
    "or root-cause impasse, consider loading the oathbound:advisor skill before more edits. "
    "This is a hint, not an instruction to delegate. Ignore it if you are a subagent running "
    "a delegated task."
)


def is_verification_command(command):
    """True when any shell segment starts with a known test, build, lint, or type-check command."""
    if not isinstance(command, str):
        return False
    for segment in _SEGMENTS.split(command):
        segment = segment.strip()
        while _ENV_ASSIGNMENT.match(segment):
            segment = _ENV_ASSIGNMENT.sub("", segment, count=1)
        if _VERIFY.match(segment):
            return True
    return False


def _exit_code(result):
    try:
        parsed = json.loads(result) if isinstance(result, str) else result
    except (TypeError, ValueError):
        return None
    code = parsed.get("exit_code") if isinstance(parsed, dict) else None
    return code if isinstance(code, int) and not isinstance(code, bool) else None


class NudgeTracker:
    def __init__(self, max_sessions=MAX_TRACKED_SESSIONS):
        self._sessions = OrderedDict()
        self._max_sessions = max_sessions
        self._lock = threading.Lock()

    def _state(self, key):
        state = self._sessions.pop(key, None) or {"failures": 0, "edited": False, "reminders": 0}
        self._sessions[key] = state
        while len(self._sessions) > self._max_sessions:
            self._sessions.popitem(last=False)
        return state

    def observe(self, tool_name, args, result, session_key):
        """Return the reminder text to append, or None."""
        if not session_key:
            return None
        with self._lock:
            state = self._state(session_key)
            if tool_name in EDIT_TOOLS:
                state["edited"] = True
                return None
            if tool_name != "terminal" or not isinstance(args, dict):
                return None
            if not is_verification_command(args.get("command")) or args.get("background"):
                return None
            code = _exit_code(result)
            if code is None:
                return None
            if code == 0:
                state["failures"] = 0
                state["edited"] = False
                return None
            if state["failures"] == 0 or state["edited"]:
                state["failures"] += 1
            state["edited"] = False
            if state["failures"] < FAILURES_BEFORE_REMINDER or state["reminders"] >= MAX_REMINDERS_PER_SESSION:
                return None
            count = state["failures"]
            state["failures"] = 0
            state["reminders"] += 1
            return REMINDER.format(count=count)


def make_hook(is_enabled, tracker=None):
    tracker = tracker or NudgeTracker()

    def on_transform_tool_result(tool_name="", args=None, result=None, session_id="", conversation_id="", **_):
        if not isinstance(result, str):
            return None
        try:
            if is_enabled() is False:
                return None
        except Exception:
            return None
        reminder = tracker.observe(tool_name, args, result, conversation_id or session_id)
        return f"{result}\n\n{reminder}" if reminder else None

    return on_transform_tool_result
