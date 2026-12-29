import { spawn } from 'node:child_process';

/**
 * Runs `oathbound-hook plugin-agent-guard` with a Claude-shaped PreToolUse payload.
 *
 * Failure behaviour matches a Claude Code command hook: only an explicit deny (or exit code 2)
 * blocks. A missing binary, any other exit code, a timeout or unreadable output lets the call
 * proceed and is reported in `warning`.
 *
 * @param {string} binary Path to the native hook.
 * @param {object} payload Hook stdin JSON.
 * @param {{timeoutMs?: number, env?: NodeJS.ProcessEnv, args?: string[]}} [options]
 * @returns {Promise<{deny: string|null, warning: string|null}>} Never rejects.
 */
export function runGuard(binary, payload, { timeoutMs = 5000, env = process.env, args = ['plugin-agent-guard'] } = {}) {
  return new Promise((resolve) => {
    const failOpen = (detail) => resolve({ deny: null, warning: `Oathbound guard did not run (${detail}); the tool call was not checked.` });
    let child;
    try {
      child = spawn(binary, args, { env, windowsHide: true, timeout: timeoutMs });
    } catch (error) {
      failOpen(error.message);
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', (error) => failOpen(error.message));
    child.on('close', (code, signal) => {
      if (code === 2) return resolve({ deny: stderr.trim() || 'Oathbound guard blocked this request.', warning: null });
      if (code !== 0) return failOpen(signal ? `signal ${signal}` : `exit code ${code}`);
      if (stdout.trim() === '') return resolve({ deny: null, warning: null });
      try {
        const output = JSON.parse(stdout).hookSpecificOutput;
        const denied = output?.permissionDecision === 'deny';
        resolve({ deny: denied ? (output.permissionDecisionReason || 'Oathbound guard blocked this request.') : null, warning: null });
      } catch {
        failOpen('unreadable output');
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
