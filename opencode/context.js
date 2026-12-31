import { positive, readSection } from './agent-log.js';
import { follow } from './events.js';

const DEFAULTS = { noticeTokens: 150_000, windowShare: 0.6, modelLimits: {}, staleTokens: 100_000, cacheSeconds: 300, providerCacheSeconds: {} };
const CHECKS = {
  noticeTokens: positive,
  windowShare: (value) => positive(value) && value <= 1,
  staleTokens: positive,
  cacheSeconds: positive,
};

/** Reads the `contextRules` plugin option; `null` when it is `false`. Invalid values warn and keep their defaults. */
export function readContextSettings(options, warn = console.error) {
  return readSection(options?.contextRules, { name: 'contextRules', defaults: DEFAULTS, checks: CHECKS, maps: ['modelLimits', 'providerCacheSeconds'], warn });
}

const SOURCE = 'oathbound-context';
// Both callers sit in the user's way: a host read that never answers must not hold the session.
const DEADLINE_MS = 3000;
const RELIST_MS = 300_000;
const ENDED = new Set(['session.execution.succeeded', 'session.execution.failed', 'session.execution.interrupted']);

const total = (tokens) => tokens
  ? (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.reasoning ?? 0) + (tokens.cache?.read ?? 0) + (tokens.cache?.write ?? 0)
  : 0;

// Plain substring search: a regex with many wildcards can backtrack without bound.
function matches(pattern, name) {
  const [head, ...parts] = pattern.toLowerCase().split('*');
  const tail = parts.pop();
  const text = name.toLowerCase();
  const end = text.length - tail.length;
  if (!text.startsWith(head) || !text.endsWith(tail)) return false;
  let at = head.length;
  for (const part of parts) {
    const found = text.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return at <= end;
}

// Exact key first, then the pattern with the most literal characters; the stable sort keeps config order on ties.
function configuredLimit(modelLimits, names) {
  const exact = names.find((name) => Object.hasOwn(modelLimits, name));
  if (exact) return modelLimits[exact];
  const literal = (pattern) => pattern.replaceAll('*', '').length;
  const best = Object.keys(modelLimits)
    .filter((key) => key.includes('*') && names.some((name) => matches(key, name)))
    .sort((a, b) => literal(b) - literal(a))[0];
  return modelLimits[best];
}

const firstText = (message) => message.type === 'assistant'
  ? message.content?.find((part) => part.type === 'text' && part.text?.trim())?.text
  : undefined;

// What the model currently holds: everything since the last completed compaction.
function measure(messages) {
  const cut = messages.findLastIndex((m) => m.type === 'compaction' && (m.status ?? 'completed') === 'completed');
  const live = messages.slice(cut + 1);
  const last = live.findLast((m) => m.type === 'assistant' && total(m.tokens) > 0);
  const notice = live.findLastIndex((m) => m.type === 'synthetic' && m.metadata?.source === SOURCE);
  const answer = live.findLastIndex(firstText);
  const handedOff = notice >= 0 && answer > notice && /^(?:[ \t]*\r?\n)*HANDOFF(?:\r?\n|$)/.test(firstText(live[answer]));
  return { last, size: total(last?.tokens), noticed: notice >= 0, handedOff };
}

/**
 * Context rules for `oathbound-*` subagents.
 *
 * - `step`: for the session `experimental.step` hook. Adds one handoff notice when the context reaches the limit, and
 *   again only after it shrank (a compaction). Never throws.
 * - `before`: for `execute.before`. Throws, which refuses the call, only for a `subagent` follow-up from the parent to
 *   an idle child that either answered the handoff notice with `HANDOFF` (no compaction since), or is above
 *   `staleTokens` with an expired prompt cache. Any failure to tell lets the call through.
 * - `handle` / `listen`: record token use and handoffs from server events; `listen` returns the function that stops it.
 *
 * `step` and `before` give up after a few seconds: the step goes on without a notice and the call goes through.
 */
export function createContextRules({ ctx, options, log = () => {}, now = Date.now, timers = globalThis, warn = console.error }) {
  const running = new Map();
  const noticed = new Set();
  let models;
  let listing;
  const report = (where, error) => warn(`Oathbound context rules: ${where} failed (${error?.message ?? error}).`);
  const child = (info) => Boolean(info.parentID) && info.agent?.startsWith('oathbound-') === true;

  async function deadline(work) {
    let timer;
    const expired = new Promise((_, reject) => {
      timer = timers.setTimeout(() => reject(new Error(`no answer within ${DEADLINE_MS / 1000}s`)), DEADLINE_MS);
    });
    try {
      return await Promise.race([work, expired]);
    } finally {
      timers.clearTimeout(timer);
    }
  }

  // One read per period, shared by all callers. A read that answers late still fills an empty cache.
  function listModels() {
    if (listing && now() - listing.at < RELIST_MS) return listing.done;
    const mine = listing = { at: now() };
    const read = (async () => {
      const listed = await ctx.model.list();
      const data = Array.isArray(listed) ? listed : listed?.data;
      if (data && (mine === listing || !models)) models = data;
    })();
    mine.done = deadline(read).catch((error) => report('listing models', error));
    return mine.done;
  }

  async function modelInfo(ref) {
    const find = () => models?.find((m) => m.providerID === ref.providerID && m.id === ref.id);
    if (!find()) await listModels();
    return find();
  }

  async function limit(ref) {
    const info = ref && await modelInfo(ref);
    const names = [ref?.id, info?.modelID].filter(Boolean).map((id) => `${ref.providerID}/${id}`);
    const base = configuredLimit(options.modelLimits, names) ?? options.noticeTokens;
    const window = info?.limit?.context;
    return window > 0 ? Math.min(base, Math.floor(window * options.windowShare)) : base;
  }

  async function due(sessionID) {
    const info = await ctx.session.get({ sessionID });
    if (!child(info)) return null;
    const { last, size, noticed: already } = measure(await ctx.session.context({ sessionID }));
    if (!last || already) return null;
    const max = await limit(last.model);
    return size < max ? null : { agent: info.agent, size, max };
  }

  async function step(event) {
    try {
      const found = await deadline(due(event.sessionID));
      if (!found) return;
      const { agent, size, max } = found;
      event.messages.push({
        text: `Oathbound context notice: this session holds about ${size} tokens (limit ${max}). If you are nearly done, finish. Otherwise complete only the current item, then stop. Start your reply with the exact standalone line HANDOFF. List done (with evidence), remaining, failed approaches, checks run since the last edit, and changed files. Then give your usual receipt with STATUS: PARTIAL and the unfinished work in GAPS.`,
        description: 'Oathbound context notice',
        metadata: { source: SOURCE },
      });
      noticed.add(event.sessionID);
      log({ kind: 'notice', session: event.sessionID, agent, size, limit: max });
    } catch (error) {
      report('the handoff notice', error);
    }
  }

  async function refusal(event) {
    const { sessionID } = event.input;
    const info = await ctx.session.get({ sessionID });
    // Another session's child is refused by OpenCode itself; a running child is not idle.
    if (!child(info) || info.parentID !== event.sessionID) return null;
    if (info.time?.busy && !(info.time.idle >= info.time.busy)) return null;
    const { last, size, handedOff } = measure(await ctx.session.context({ sessionID }));
    if (handedOff) return { handedOff, agent: info.agent, size };
    if (size <= options.staleTokens) return null;
    const at = last.time?.streamed ?? last.time?.completed ?? last.time?.created;
    const lifetime = (options.providerCacheSeconds[last.model?.providerID] ?? options.cacheSeconds) * 1000;
    if (!(now() - at > lifetime)) return null;
    return { agent: info.agent, size, idle: Math.round((now() - at) / 1000) };
  }

  async function before(event) {
    if (event.tool !== 'subagent' || !event.input?.sessionID) return;
    let found;
    try {
      found = await deadline(refusal(event));
    } catch (error) {
      report('the follow-up check', error);
    }
    if (!found) return;
    if (found.handedOff) {
      log({ kind: 'handoff-refused', session: event.input.sessionID, parent: event.sessionID, agent: found.agent, size: found.size });
      throw new Error(`Oathbound: follow-up refused. Session ${event.input.sessionID} already handed off. Instead, start a new ${found.agent} (omit sessionID), giving it that HANDOFF report and telling it to verify against the code.`);
    }
    log({ kind: 'stale-refused', session: event.input.sessionID, parent: event.sessionID, agent: found.agent, size: found.size, idleSeconds: found.idle });
    throw new Error(`Oathbound: follow-up refused. Session ${event.input.sessionID} holds about ${found.size} tokens and has been idle for ${found.idle}s, so its prompt cache has expired. Instead, start a new ${found.agent} (omit sessionID), giving it that agent's last report and telling it to verify against the code.`);
  }

  async function local(sessionID) {
    const info = await ctx.session.get({ sessionID });
    return child(info) && info.location?.directory === ctx.location?.directory;
  }

  async function recordStep(sessionID, tokens) {
    const entry = running.get(sessionID);
    if (!entry || !tokens) return;
    const pending = entry.local ??= local(sessionID);
    try {
      if (!await pending) return;
    } catch (error) {
      // A later step may have copied the promise into a new entry, so clear it there.
      const current = running.get(sessionID);
      if (current?.local === pending) current.local = undefined;
      throw error;
    }
    log({ kind: 'step', session: sessionID, agent: entry.agent, model: entry.model, size: total(tokens), input: tokens.input, output: tokens.output, reasoning: tokens.reasoning, cacheRead: tokens.cache?.read, cacheWrite: tokens.cache?.write });
  }

  async function finish(sessionID) {
    if (!noticed.delete(sessionID)) return;
    const { handedOff } = measure(await ctx.session.context({ sessionID }));
    log({ kind: handedOff ? 'handoff' : 'notice-finished', session: sessionID });
  }

  function handle(event) {
    try {
      const data = event.data ?? {};
      const id = data.sessionID;
      if (event.type === 'session.step.started') {
        if (data.agent?.startsWith('oathbound-')) {
          running.set(id, { agent: data.agent, model: data.model && `${data.model.providerID}/${data.model.id}`, local: running.get(id)?.local });
        } else running.delete(id);
      } else if (event.type === 'session.step.ended') {
        recordStep(id, data.tokens).catch((error) => report('logging a step', error));
      } else if (ENDED.has(event.type)) {
        finish(id).catch((error) => report('logging a handoff', error));
      } else if (event.type === 'session.deleted') {
        running.delete(id);
        noticed.delete(id);
      }
    } catch (error) {
      report('an event', error);
    }
  }

  return {
    step,
    before,
    handle,
    listen() {
      const controller = new AbortController();
      follow(ctx, {
        signal: controller.signal,
        handle,
        // A missed step start would log a later step under an earlier model; `noticed` only times a log entry.
        onGap: () => running.clear(),
        report: (error) => report('following events', error),
        timers,
      }).catch((error) => report('following events', error));
      return () => controller.abort();
    },
  };
}
