import { positive, readSection } from './agent-log.js';
import { follow } from './events.js';

const DEFAULTS = { repeats: 3, callSeconds: 600, idleSeconds: 300, jobSeconds: 3600, checkSeconds: 30 };
const CHECKS = {
  repeats: (value) => Number.isInteger(value) && value > 0,
  callSeconds: positive,
  idleSeconds: positive,
  jobSeconds: positive,
  // Longer than a timer can hold would fire continuously.
  checkSeconds: (value) => positive(value) && value <= 86_400,
};

/** Reads the `monitor` plugin option; `null` when it is `false`. Invalid values warn and keep their defaults. */
export function readMonitorSettings(options, warn = console.error) {
  return readSection(options?.monitor, { name: 'monitor', defaults: DEFAULTS, checks: CHECKS, warn });
}

const sorted = (v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v;
const stable = (value) => JSON.stringify(value, (_, v) => sorted(v));

// Every run of a test or build prints new times, which would hide a loop. Kept linear: a match starts only at the
// beginning of a word or number, so a long run of digits is scanned once.
const AMOUNT = String.raw`\d+(?:\.\d+)?[ \t]?(?:ms|µs|μs|us|ns|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)(?![A-Za-z_])`;
const TIMES = [
  /(?<!\d)\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g,
  /(?<![\d:])\d{1,2}:\d{2}:\d{2}(?:\.\d+)?(?!\d)/g,
  new RegExp(String.raw`(?<![\w.])${AMOUNT}(?:[ \t]?${AMOUNT})*`, 'g'),
  // The label is captured, not looked behind for: a lookbehind would run at every position.
  /([Dd]uration(?:_(?:ms|us|ns|s|sec|seconds))?"?[ \t]{0,8}[:=]?[ \t]{0,8})\d+(?:\.\d+)?/g,
];
const untimed = (text) => TIMES.reduce((masked, time) => masked.replace(time, (_, label) => `${typeof label === 'string' ? label : ''}<time>`), text);
// Strings are masked before serializing, where a line break would turn into a letter in front of a number.
const outcomeOf = (value) => JSON.stringify(value, (_, v) => typeof v === 'string' ? untimed(v) : sorted(v));

const ENDED = new Set(['session.execution.succeeded', 'session.execution.failed', 'session.execution.interrupted']);
const ASK = new Set(['permission.asked', 'form.created']);
const ANSWER = new Set(['permission.replied', 'form.replied', 'form.cancelled']);
const STARTS = new Set(['session.created', 'session.agent.selected', 'session.execution.started']);
// Jobs pass the limit one by one; without a cap a child could flood its parent.
const JOB_ALERTS = 3;
const JOB_IDS = 5;
const ours = (agent) => agent?.startsWith('oathbound-') === true;

/**
 * Watches local `oathbound-*` sessions for loops and stalls, without model calls.
 *
 * `before` (for `execute.before`) throws, which refuses the call, only when the same call already had
 * `options.repeats` identical outcomes in a row (elapsed and clock times ignored). A stall alerts the parent session once per incident and stops
 * nothing. So does a call repeated after the monitor refused it, or refused by other hooks more than
 * `options.repeats` times (read from server events, since `before` never sees a call an earlier hook refused).
 * Background commands over the limit are reported together, at most a few times per session. `listen` follows server events, subscribing again after a gap (which drops all session state), and returns the function that stops the subscription and the timer.
 * No other method throws.
 */
export function createMonitor({ ctx, options, log = () => {}, now = Date.now, timers = globalThis, warn = console.error }) {
  const callMs = options.callSeconds * 1000;
  const idleMs = options.idleSeconds * 1000;
  const jobMs = options.jobSeconds * 1000;
  // A plugin reload builds a new instance while calls stay in flight; their state is handed over in-process.
  // Events are server-wide while hooks are per location, so each instance watches only its own location's sessions.
  const stash = Symbol.for(`oathbound.monitor:${ctx.location?.directory}`);
  const here = (location) => location?.directory === ctx.location?.directory;
  const sessions = globalThis[stash] ?? new Map();
  delete globalThis[stash];
  let timer;

  const state = (id) => {
    let s = sessions.get(id);
    if (!s) sessions.set(id, s = { id, running: false, last: now(), calls: new Map(), jobs: new Map(), asks: new Set(), loop: new Map(), alerted: new Set(), made: new Map(), accounted: new Set(), resume: 0, jobAlerts: 0, looked: false, local: false });
    return s;
  };
  const watched = (s) => s.local && ours(s.agent);
  const callKey = (e) => `${e.sessionID}/${e.messageID}/${e.id}`;
  const report = (where, error) => warn(`Oathbound monitor: ${where} failed (${error?.message ?? error}).`);

  function arm() {
    const needed = [...sessions.values()].some((s) => (s.running || s.jobs.size) && watched(s));
    if (needed && !timer) {
      timer = timers.setInterval(check, options.checkSeconds * 1000);
      timer?.unref?.();
    } else if (!needed && timer) {
      timers.clearInterval(timer);
      timer = undefined;
    }
  }

  async function identify(s) {
    if (s.looked || (s.local && s.agent && s.parentID)) return;
    s.looked = true;
    try {
      const info = await ctx.session.get({ sessionID: s.id });
      s.agent ??= info.agent;
      s.parentID ??= info.parentID;
      s.local ||= here(info.location);
      arm();
    } catch (error) {
      report('reading a session', error);
    }
  }

  async function alert(s, reason, what) {
    const text = `Oathbound monitor: subagent ${s.agent} (sessionID ${s.id}) may be stuck: ${what}. Nothing was stopped. To stop it, interrupt that session.`;
    log({ kind: 'alert', reason, session: s.id, parent: s.parentID, agent: s.agent });
    warn(text);
    if (!s.parentID) return;
    try {
      await ctx.session.synthetic({ sessionID: s.parentID, text, description: 'Oathbound monitor', metadata: { source: 'oathbound-monitor', childID: s.id } });
    } catch (error) {
      report('alerting the parent', error);
    }
  }

  // Returns the current run of one call with one outcome, per codemode.
  function count(s, codemode, key, outcome) {
    let loop = s.loop.get(codemode);
    if (loop && loop.key === key && loop.outcome === outcome) loop.n++;
    else s.loop.set(codemode, loop = { key, outcome, n: 1, refused: 0, alerted: false });
    return loop;
  }

  function alertLoop(s, loop, tool, times) {
    if (loop.alerted || !watched(s)) return;
    loop.alerted = true;
    alert(s, 'loop', `tool "${tool}" has been refused ${times} times in a row with the same input`);
  }

  // The stored result of a call. A call refused before it ran reaches no `after`, so this is all that shows it.
  function settleCall(s, data, failed) {
    const id = `${data.assistantMessageID}/${data.id}`;
    const key = `${s.id}/${id}`;
    const pending = s.calls.get(key);
    const made = s.made.get(id);
    s.calls.delete(key);
    s.made.delete(id);
    if (s.accounted.delete(key) || !failed) return;
    const signature = pending?.signature ?? (made?.input && `${made.tool}:${stable(made.input)}`);
    if (!signature) return;
    const loop = count(s, pending?.codemode ?? false, signature, outcomeOf(data.error?.message));
    if (loop.n > options.repeats) alertLoop(s, loop, pending?.tool ?? made.tool, loop.n);
  }

  function inspect() {
    const at = now();
    const seconds = (since) => `${Math.round((at - since) / 1000)}s`;
    for (const s of sessions.values()) {
      if (!watched(s) || s.asks.size) continue;
      const late = [...s.jobs].filter(([id, since]) => at - since > jobMs && !s.alerted.has(`job:${id}`));
      if (late.length && s.jobAlerts < JOB_ALERTS) {
        s.jobAlerts++;
        for (const [id] of late) s.alerted.add(`job:${id}`);
        const ids = late.slice(0, JOB_IDS).map(([id]) => id).join(', ');
        const what = late.length === 1
          ? `background command ${ids} has been running for ${seconds(late[0][1])}`
          : `${late.length} background commands have been running for more than ${options.jobSeconds}s: ${ids}${late.length > JOB_IDS ? ', ...' : ''}`;
        alert(s, 'job', s.jobAlerts < JOB_ALERTS ? what : `${what}. No further background command alerts for this session`);
      }
      if (!s.running) continue;
      const calls = [...s.calls.values()];
      const long = calls.find((c) => at - c.since > callMs);
      let incident;
      const quiet = Math.max(s.last, s.resume);
      if (long) incident = [`call:${long.key}`, 'call', `tool "${long.tool}" has been running for ${seconds(long.since)}`];
      else if (!calls.length && at - quiet > idleMs) incident = [`idle:${quiet}`, 'idle', `no activity for ${seconds(quiet)}`];
      if (!incident || s.alerted.has(incident[0])) continue;
      s.alerted.add(incident[0]);
      alert(s, incident[1], incident[2]);
    }
  }

  function check() {
    try {
      inspect();
    } catch (error) {
      report('the check', error);
    }
  }

  const drop = (s) => {
    if (!s.running && !s.jobs.size) sessions.delete(s.id);
  };

  function apply(event) {
    const data = event.data ?? {};
    const id = data.sessionID ?? data.form?.sessionID ?? (event.type === 'session.created' ? data.info?.id : undefined);
    if (event.type === 'shell.exited' || event.type === 'shell.deleted') {
      for (const s of sessions.values()) if (s.jobs.delete(data.id)) drop(s);
      return arm();
    }
    if (!id) return;
    if (event.type === 'session.deleted') {
      sessions.delete(id);
      return arm();
    }
    if (!sessions.has(id) && !STARTS.has(event.type)) return;
    const s = state(id);
    s.last = now();
    if (event.type === 'session.tool.input.started') s.made.set(`${data.assistantMessageID}/${data.id}`, { tool: data.name });
    else if (event.type === 'session.tool.called') {
      const made = s.made.get(`${data.assistantMessageID}/${data.id}`);
      if (made) made.input = data.input;
    } else if (event.type === 'session.tool.success') settleCall(s, data, false);
    else if (event.type === 'session.tool.failed') settleCall(s, data, true);
    // OpenCode waits out a rate limit in silence until `at`.
    else if (event.type === 'session.retry.scheduled') s.resume = data.at;
    else if (event.type === 'session.created') {
      s.agent = data.agent ?? data.info?.agent;
      s.parentID = data.parentID ?? data.info?.parentID;
      s.local = here(data.location ?? data.info?.location);
    } else if (event.type === 'session.agent.selected') s.agent = data.agent;
    else if (event.type === 'session.execution.started') {
      s.running = true;
      s.calls.clear();
      s.asks.clear();
      s.loop.clear();
      identify(s);
    } else if (ENDED.has(event.type)) {
      s.running = false;
      s.calls.clear();
      s.made.clear();
      s.accounted.clear();
      s.asks.clear();
      drop(s);
    } else if (ASK.has(event.type)) s.asks.add(data.id ?? data.form?.id);
    else if (ANSWER.has(event.type)) {
      s.asks.delete(data.requestID ?? data.id);
      for (const c of s.calls.values()) c.since = now();
    }
    arm();
  }

  function handle(event) {
    try {
      apply(event);
    } catch (error) {
      report('an event', error);
    }
  }

  // Events were missed, so no state can be trusted; `before` and start events build it again.
  function forget() {
    try {
      // Background jobs go too: a missed `shell.exited` would raise a false alert, which is worse than a missed one.
      sessions.clear();
      arm();
    } catch (error) {
      report('dropping stale state', error);
    }
  }

  return {
    handle,
    check,
    before(event) {
      let repeated;
      try {
        if (!ours(event.agent)) return;
        const s = state(event.sessionID);
        s.agent = event.agent;
        s.local = true;
        s.last = now();
        s.running = true;
        identify(s);
        arm();
        const key = `${event.tool}:${stable(event.input)}`;
        const loop = s.loop.get(event.codemode);
        if (loop && loop.key === key && loop.n >= options.repeats) {
          repeated = loop.n;
          s.accounted.add(callKey(event));
          log({ kind: 'loop-refused', session: s.id, agent: s.agent, tool: event.tool });
          if (++loop.refused > 1) alertLoop(s, loop, event.tool, loop.refused);
        } else s.calls.set(callKey(event), { key: callKey(event), signature: key, codemode: event.codemode, tool: event.tool, since: now() });
      } catch (error) {
        report('checking a call', error);
      }
      if (repeated) {
        throw new Error(`Oathbound: "${event.tool}" was already called ${repeated} times in a row with the same input and the same result. Do not repeat it. Try something different, or stop and report the blocker.`);
      }
    },
    after(event) {
      try {
        if (!ours(event.agent)) return;
        const s = state(event.sessionID);
        s.last = now();
        s.calls.delete(callKey(event));
        s.accounted.add(callKey(event));
        const job = event.status === 'completed' ? event.result?.metadata : undefined;
        if (job?.status === 'running' && job.shellID) s.jobs.set(job.shellID, now());
        const key = `${event.tool}:${stable(event.input)}`;
        const outcome = outcomeOf(event.status === 'completed' ? event.result?.content : event.error?.message);
        count(s, event.codemode, key, outcome);
        arm();
      } catch (error) {
        report('recording a call', error);
      }
    },
    listen() {
      arm();
      const controller = new AbortController();
      follow(ctx, {
        signal: controller.signal,
        handle,
        onGap: forget,
        report: (error) => report('following events', error),
        timers,
      }).catch((error) => report('following events', error));
      return () => {
        controller.abort();
        if (timer) timers.clearInterval(timer);
        timer = undefined;
        globalThis[stash] = sessions;
      };
    },
  };
}
