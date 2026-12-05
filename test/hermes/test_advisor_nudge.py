import importlib.util
import json
import threading
import unittest
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location(
    "advisor_nudge", Path(__file__).resolve().parents[2] / "hermes" / "advisor_nudge.py")
nudge = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(nudge)

FAIL = json.dumps({"output": "1 failed", "exit_code": 1, "error": None})
PASS = json.dumps({"output": "ok", "exit_code": 0, "error": None})
TEST = {"command": "node --test test/a.test.cjs"}


class Session:
    def __init__(self, enabled=lambda: True, session="s1"):
        self.hook = nudge.make_hook(enabled)
        self.session = session

    def run(self, tool, args=None, result=PASS):
        return self.hook(tool_name=tool, args=args or {}, result=result, session_id=self.session,
                         conversation_id="")

    def fail_after_edit(self):
        self.run("patch", {"path": "a.py"})
        return self.run("terminal", TEST, FAIL)


class VerificationCommandTest(unittest.TestCase):
    def test_recognizes_common_checks(self):
        for command in ("npm test", "pnpm run build", "cd x && cargo test --locked", "node --test",
                        "python -m pytest -q", "pytest", "npx tsc --noEmit", "go vet ./...", "make check",
                        "dotnet test", "./gradlew build", "CI=1 npm test", "(cd a; py -m pytest)"):
            self.assertTrue(nudge.is_verification_command(command), command)

    def test_ignores_non_verification_commands(self):
        for command in ("git status", "ls test", "cat pytest.ini", "echo npm test-ish", "rg cargo", "npm testing", "git commit -m \"npm test\"", None):
            self.assertFalse(nudge.is_verification_command(command), command)


class ReminderTest(unittest.TestCase):
    def test_reminds_after_two_failures_separated_by_an_edit(self):
        s = Session()
        self.assertIsNone(s.run("terminal", TEST, FAIL))
        out = s.fail_after_edit()
        self.assertTrue(out.startswith(FAIL))
        self.assertIn("oathbound:advisor", out)
        self.assertIn("2 verification failures", out)

    def test_rerunning_the_same_failure_without_an_edit_does_not_count(self):
        s = Session()
        for _ in range(4):
            self.assertIsNone(s.run("terminal", TEST, FAIL))

    def test_reminder_text_is_exact(self):
        self.assertEqual(nudge.REMINDER.format(count=2), "[oathbound] 2 verification failures in a row after edits. If you face an architectural or root-cause impasse, consider loading the oathbound:advisor skill before more edits. This is a hint, not an instruction to delegate. Ignore it if you are a subagent running a delegated task.")

    def test_success_resets_the_streak(self):
        s = Session()
        s.run("terminal", TEST, FAIL)
        s.run("patch", {"path": "a.py"})
        s.run("terminal", TEST, PASS)
        self.assertIsNone(s.run("terminal", TEST, FAIL))
        self.assertIsNotNone(s.fail_after_edit())

    def test_caps_reminders_per_session(self):
        s = Session()
        s.run("terminal", TEST, FAIL)
        reminders = [s.fail_after_edit() for _ in range(8)]
        self.assertEqual(sum(r is not None for r in reminders), nudge.MAX_REMINDERS_PER_SESSION)

    def test_sessions_are_independent(self):
        tracker = nudge.NudgeTracker()
        hook = nudge.make_hook(lambda: True, tracker)
        call = lambda tool, args, result, sid: hook(tool_name=tool, args=args, result=result, session_id=sid)
        call("terminal", TEST, FAIL, "a")
        call("patch", {}, PASS, "b")
        self.assertIsNone(call("terminal", TEST, FAIL, "b"))
        call("patch", {}, PASS, "a")
        self.assertIsNotNone(call("terminal", TEST, FAIL, "a"))

    def test_conversation_id_wins_over_session_id(self):
        tracker = nudge.NudgeTracker()
        hook = nudge.make_hook(lambda: True, tracker)
        hook(tool_name="terminal", args=TEST, result=FAIL, session_id="before", conversation_id="root")
        hook(tool_name="patch", args={}, result=PASS, session_id="after", conversation_id="root")
        out = hook(tool_name="terminal", args=TEST, result=FAIL, session_id="after", conversation_id="root")
        self.assertIsNotNone(out)

    def test_ignores_non_verification_background_and_unparsable_results(self):
        s = Session()
        for args, result in (({"command": "git status"}, FAIL), (dict(TEST, background=True), FAIL),
                             (TEST, "not json"), (TEST, json.dumps({"exit_code": None}))):
            s.run("patch", {})
            self.assertIsNone(s.run("terminal", args, result))
            s.run("patch", {})
            self.assertIsNone(s.run("terminal", args, result))

    def test_disabled_or_failing_config_never_reminds(self):
        for enabled in (lambda: False, lambda: (_ for _ in ()).throw(RuntimeError("config"))):
            s = Session(enabled)
            s.run("terminal", TEST, FAIL)
            self.assertIsNone(s.fail_after_edit())

    def test_missing_session_or_non_string_result_is_ignored(self):
        s = Session(session="")
        s.run("terminal", TEST, FAIL)
        self.assertIsNone(s.fail_after_edit())
        hook = nudge.make_hook(lambda: True)
        self.assertIsNone(hook(tool_name="terminal", args=TEST, result={"exit_code": 1}, session_id="x"))

    def test_bounds_tracked_sessions(self):
        tracker = nudge.NudgeTracker(max_sessions=3)
        for sid in "abcde":
            tracker.observe("terminal", TEST, FAIL, sid)
        self.assertEqual(list(tracker._sessions), ["c", "d", "e"])

    def test_concurrent_calls_keep_a_consistent_count(self):
        tracker = nudge.NudgeTracker()
        hook = nudge.make_hook(lambda: True, tracker)
        hook(tool_name="terminal", args=TEST, result=FAIL, session_id="s")
        out = []

        def worker():
            hook(tool_name="patch", args={}, result=PASS, session_id="s")
            out.append(hook(tool_name="terminal", args=TEST, result=FAIL, session_id="s"))

        threads = [threading.Thread(target=worker) for _ in range(20)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertLessEqual(sum(r is not None for r in out), nudge.MAX_REMINDERS_PER_SESSION)


if __name__ == "__main__":
    unittest.main()
