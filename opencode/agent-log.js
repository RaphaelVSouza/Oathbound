import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { follow } from './events.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const positive = (value) => Number.isFinite(value) && value > 0;

/**
 * Reads one plugin option that is `false` (off) or an object of overrides.
 *
 * @param {unknown} raw The option value; `undefined` or `true` keep the defaults.
 * @param {{name: string, defaults: object, checks: object, maps?: string[], warn: (text: string) => void}} spec
 *   `checks` validates each scalar key; `maps` names the keys that are objects of positive numbers.
 * @returns {object|null} `null` when off. An ignored value is reported and replaced by its default. Never throws.
 */
export function readSection(raw, { name, defaults, checks, maps = [], warn }) {
  if (raw === false) return null;
  const result = { ...defaults };
  if (raw === undefined || raw === true) return result;
  if (!isObject(raw)) {
    warn(`Oathbound: "${name}" must be an object or false. Defaults are used.`);
    return result;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(defaults, key)) warn(`Oathbound: unknown option "${name}.${key}" is ignored.`);
    else if (!maps.includes(key)) {
      if (checks[key](value)) result[key] = value;
      else warn(`Oathbound: invalid "${name}.${key}". The default ${defaults[key]} is used.`);
    } else if (!isObject(value)) warn(`Oathbound: "${name}.${key}" must be an object. It is ignored.`);
    else {
      result[key] = Object.fromEntries(Object.entries(value).filter(([entry, number]) => {
        if (positive(number)) return true;
        warn(`Oathbound: invalid "${name}.${key}" entry "${entry}". It is ignored.`);
        return false;
      }));
    }
  }
  return result;
}

/**
 * Opens the log named by the `agentLog` plugin option (`false`, or `{ maxKilobytes }`), in the directory the guard
 * audit uses. Returns a function that records one entry, or does nothing when the log is off. Never throws.
 */
export function openAgentLog(options, { env = process.env, warn = console.error } = {}) {
  const settings = readSection(options?.agentLog, {
    name: 'agentLog',
    defaults: { maxKilobytes: 1024, approvalEvents: false },
    checks: { maxKilobytes: positive, approvalEvents: (value) => typeof value === 'boolean' },
    warn,
  });
  if (!settings) return () => {};
  const directory = env.AGENT_AUDIT_DIR || join(homedir(), '.oathbound', 'state');
  return createAgentLog({ file: join(directory, 'opencode-agents.jsonl'), maxBytes: settings.maxKilobytes * 1024, warn });
}

/** Collects opt-in approval counters without logging permission resources, arguments, or messages. */
export function followApprovals(ctx, log, warn = console.error) {
  const controller = new AbortController();
  follow(ctx, {
    signal: controller.signal,
    types: ['permission.asked', 'permission.replied'],
    handle(event) {
      const { sessionID: session, reply } = event.data ?? {};
      if (typeof session !== 'string' || !session || typeof event.id !== 'string' || !event.id) return;
      if (event.type === 'permission.asked') log({ kind: 'permission-asked', session, eventID: event.id });
      if (event.type === 'permission.replied' && ['once', 'always', 'reject'].includes(reply)) {
        log({ kind: 'permission-replied', session, eventID: event.id, reply });
      }
    },
    report: () => warn('Oathbound: approval events could not be followed. Counts may be incomplete.'),
  });
  return () => controller.abort();
}

/**
 * JSON-lines log with one previous generation (`<file>.1`), each at most `maxBytes`. Callers pass identifiers and
 * numbers only, never prompts, paths or message content. A write failure is reported once and otherwise ignored.
 */
export function createAgentLog({ file, maxBytes, now = Date.now, warn = console.error }) {
  let warned = false;
  return (entry) => {
    try {
      const line = `${JSON.stringify({ time: new Date(now()).toISOString(), ...entry })}\n`;
      mkdirSync(dirname(file), { recursive: true });
      let size = 0;
      try {
        size = statSync(file).size;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (size && size + Buffer.byteLength(line) > maxBytes) renameSync(file, `${file}.1`);
      appendFileSync(file, line);
    } catch (error) {
      if (warned) return;
      warned = true;
      warn(`Oathbound: the agent log cannot be written (${error?.code ?? error?.message ?? error}).`);
    }
  };
}
