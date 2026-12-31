import { spawn } from 'node:child_process';
import { appendText, BoundedMap, callKey } from './shared.js';

/**
 * Runs `oathbound-hook plugin-agent-guard` with a Claude-shaped PreToolUse payload.
 *
 * The native hook signals allow with empty stdout and deny with a PreToolUse response or exit 2.
 * A missing binary, other exit code, timeout or malformed output is unchecked and reported in
 * `warning`. The caller decides whether an unchecked operation can proceed.
 *
 * @param {string} binary Path to the native hook.
 * @param {object} payload Hook stdin JSON.
 * @param {{timeoutMs?: number, env?: NodeJS.ProcessEnv, args?: string[]}} [options]
 * @returns {Promise<{deny: string|null, warning: string|null}>} Never rejects.
 */
export function runGuard(binary, payload, { timeoutMs = 5000, env = process.env, args = ['plugin-agent-guard'] } = {}) {
  return new Promise((resolve) => {
    const unchecked = (detail) => resolve({ deny: null, warning: `Oathbound guard did not run (${detail}); the tool call was not checked.` });
    let child;
    try {
      child = spawn(binary, args, { env, windowsHide: true, timeout: timeoutMs });
    } catch (error) {
      unchecked(error.message);
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', (error) => unchecked(error.message));
    child.on('close', (code, signal) => {
      if (code === 2) return resolve({ deny: stderr.trim() || 'Oathbound guard blocked this request.', warning: null });
      if (code !== 0) return unchecked(signal ? `signal ${signal}` : `exit code ${code}`);
      if (stdout.trim() === '') return resolve({ deny: null, warning: null });
      try {
        const output = JSON.parse(stdout)?.hookSpecificOutput;
        if (output?.hookEventName !== 'PreToolUse' || output.permissionDecision !== 'deny') {
          return unchecked('unexpected output');
        }
        const reason = output.permissionDecisionReason;
        resolve({ deny: typeof reason === 'string' && reason.trim() ? reason : 'Oathbound guard blocked this request.', warning: null });
      } catch {
        unchecked('unreadable output');
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

/**
 * Tells the agent, once per session, that a call ran without the guard, since `console.error` is usually invisible.
 *
 * - `hold(event, warning)`: called from `execute.before` for a call that goes ahead unchecked.
 * - `after`: for `execute.after`; appends the warning to the first completed result of the session that has one.
 */
export function createGuardNotice() {
  const held = new BoundedMap();
  const told = new BoundedMap();
  return {
    hold(event, warning) {
      if (!told.has(event.sessionID)) held.set(callKey(event), warning);
    },
    after(event) {
      const key = callKey(event);
      const warning = held.get(key);
      if (warning === undefined) return;
      held.delete(key);
      if (event.status !== 'completed' || told.has(event.sessionID)) return;
      told.set(event.sessionID, true);
      appendText(event, `${warning} This is reported once per session; later calls may be unchecked too.`);
    },
  };
}
