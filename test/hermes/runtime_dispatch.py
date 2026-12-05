"""Offline check of the Advisor reminder hook against an installed Hermes runtime.

Usage: <hermes-python> -B test/hermes/runtime_dispatch.py <hermes-source> <built-hermes-package> <on|off>
Loads the package through the real plugin manager in a disposable HERMES_HOME and feeds synthetic
tool results through the runtime's transform_tool_result dispatch. No command, model, or network
call runs. Set TMPDIR to an existing scratch directory first.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

if len(sys.argv) != 4 or sys.argv[3] not in ("on", "off"):
    raise SystemExit("Usage: runtime_dispatch.py <hermes-source> <built-hermes-package> <on|off>")
source, artifact = (Path(p).resolve() for p in sys.argv[1:3])
enabled = sys.argv[3] == "on"
if not (source / "run_agent.py").is_file() or not (artifact / "plugin.yaml").is_file():
    raise SystemExit("Invalid Hermes source or plugin package")
scratch = os.environ.get("TMPDIR")
if not scratch or not Path(scratch).is_dir():
    raise SystemExit("Set TMPDIR to an existing disposable scratch directory")

with tempfile.TemporaryDirectory(prefix="oathbound-nudge-", dir=scratch, ignore_cleanup_errors=True) as directory:
    home = Path(directory)
    (home / "plugins").mkdir()
    shutil.copytree(artifact, home / "plugins" / "oathbound")
    settings = "" if enabled else "  entries:\n    oathbound:\n      settings:\n        advisor_nudge: false\n"
    (home / "config.yaml").write_text(f"plugins:\n  enabled: [oathbound]\n{settings}", encoding="utf-8")
    os.environ["HERMES_HOME"] = str(home)
    os.environ["HERMES_SKIP_CATALOG_REFRESH"] = "1"
    sys.path.insert(0, str(source))

    def blocked(*args, **kwargs):
        raise RuntimeError("network and subprocesses are blocked in this fixture")

    class BlockedPopen(subprocess.Popen):
        def __init__(self, *args, **kwargs):
            blocked()

    subprocess.Popen = BlockedPopen
    socket.socket.connect = blocked
    socket.socket.connect_ex = blocked

    from hermes_cli.lifecycle import has_hook
    from hermes_cli.plugins import get_plugin_manager
    from tools.calls import _apply_transform_tool_result_hook
    from tools.context import CallIds

    manager = get_plugin_manager()
    manager.discover_and_load()
    assert "advisor" in manager.list_plugin_skills("oathbound"), manager.list_plugin_skills("oathbound")
    assert has_hook("transform_tool_result"), "hook not registered"

    fail = json.dumps({"output": "1 failed", "exit_code": 1, "error": None})
    test = {"command": "node --test"}

    def dispatch(tool, args, result, number, session="fixture-session"):
        ids = CallIds(task_id="fixture-task", session_id=session, tool_call_id=f"call-{number}",
                      turn_id="turn-1", conversation_id=session)
        return _apply_transform_tool_result_hook(tool, args, result, 1, ids)

    outputs = [dispatch("terminal", test, fail, 0), dispatch("patch", {"path": "a.py"}, "{}", 1),
               dispatch("terminal", test, fail, 2)]
    assert outputs[0] == fail and outputs[1] == "{}", outputs
    if enabled:
        assert outputs[2].startswith(fail) and "oathbound:advisor" in outputs[2], outputs[2]
        assert dispatch("terminal", test, fail, 3, session="other-session") == fail
    else:
        assert outputs[2] == fail, outputs[2]
    print(f"runtime dispatch ok (advisor_nudge {'on' if enabled else 'off'})")
