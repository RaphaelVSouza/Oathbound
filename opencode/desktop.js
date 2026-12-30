import { randomUUID } from 'node:crypto';

const CHILD_LIMIT = 100;
const PROJECT_SCAN_PAGES = 3;
const PARENT_LOOKUP_BATCH = 12;
const HISTORY_LIMIT = 256;
const ATTENTION_LIMIT = 256;
const TIMELINE_LIMIT = 30;
const TITLE_LIMIT = 120;

const alerts = new Map([
  ['call', 'long-tool-call'],
  ['idle', 'idle-stall'],
  ['job', 'long-background-job'],
  ['loop', 'loop-alert'],
]);
const incidents = [
  ...alerts.values(), 'guard-refused', 'loop-refused', 'notice', 'handoff', 'handoff-refused', 'stale-refused',
];
const handoffs = ['handoff', 'handoff-refused', 'stale-refused'];
const runRefusals = ['guard-refused', 'loop-refused'];
const string = { type: 'string' };
// OpenCode's portable RPC validator disables regular expressions in JSON schemas.
const sessionId = { type: 'string', maxLength: 128 };
const object = (properties, optional = []) => ({
  type: 'object', properties, required: Object.keys(properties).filter((key) => !optional.includes(key)),
  additionalProperties: false,
});
const array = (items, maxItems) => ({ type: 'array', items, maxItems });
const cardFields = {
  id: sessionId, agent: string, model: { type: ['string', 'null'] },
  status: { enum: ['running', 'idle', 'succeeded', 'failed', 'interrupted'] },
  lastActivityAt: { type: 'integer' },
  title: { type: 'string', maxLength: TITLE_LIMIT },
  parentTitle: { type: 'string', maxLength: TITLE_LIMIT },
  attention: { enum: [...handoffs, ...runRefusals] },
  attentionRevisions: array({ type: 'string', maxLength: 64 }, 2),
};
const optionalCardFields = ['lastActivityAt', 'title', 'parentTitle', 'attention', 'attentionRevisions'];
const unavailable = { unavailable: object({}) };

// A plain portable definition keeps the locally installed package dependency-free.
const contract = {
  id: 'oathbound-desktop',
  methods: {
    snapshot: {
      input: object({ sessionID: sessionId }),
      output: object({
        children: array(object(cardFields, optionalCardFields), CHILD_LIMIT),
        timeline: array(object({
          sessionID: sessionId, time: { type: 'integer' }, kind: { enum: incidents },
        }), TIMELINE_LIMIT),
      }),
      errors: unavailable,
    },
    projectSnapshot: {
      input: object({ sessionID: sessionId }),
      output: object({
        children: array(object(cardFields, optionalCardFields), CHILD_LIMIT),
        limited: { type: 'boolean' },
      }),
      errors: unavailable,
    },
  },
  events: { changed: { schema: object({}) } },
};

function timestamp(value) {
  return Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;
}

function shortTitle(title) {
  return typeof title === 'string'
    ? title.replace(/\s+/g, ' ').trim().slice(0, TITLE_LIMIT).toWellFormed()
    : '';
}

function childCard({ id, agent, model, time, outcome, title }, flags, parentTitle) {
  const startedAt = timestamp(time?.busy) ? time.busy : undefined;
  const endedAt = timestamp(time?.idle) ? time.idle : undefined;
  const running = startedAt !== undefined && (endedAt === undefined || startedAt > endedAt);
  const status = running ? 'running' : outcome ?? 'idle';
  const lastActivityAt = running ? startedAt : endedAt;
  const activeFlags = [flags?.handoff, running ? flags?.refusal : undefined]
    .filter((entry) => entry && entry.time >= (startedAt ?? -Infinity));
  const taskTitle = shortTitle(title);
  return {
    id, agent, model: model ? `${model.providerID}/${model.id}` : null, status,
    ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
    ...(taskTitle ? { title: taskTitle } : {}),
    ...(parentTitle ? { parentTitle } : {}),
    ...(activeFlags.length ? {
      attention: activeFlags[0].kind,
      attentionRevisions: activeFlags.map(({ revision }) => revision),
    } : {}),
  };
}

export async function setupDesktop(ctx, disposers, { now = Date.now } = {}) {
  const directory = ctx.location?.directory;
  if (!directory || typeof ctx.rpc?.register !== 'function') return;

  const inLocation = (location) =>
    location?.directory === directory && location.workspaceID === ctx.location.workspaceID;
  const history = [];
  const attentionByChild = new Map();
  const generation = randomUUID();
  let revision = 0;
  const getSession = (sessionID) => ctx.session.get({ sessionID }).catch(() => null);
  const getAnchor = (sessionID) => sessionIdMatches(sessionID) ? getSession(sessionID) : null;
  const unavailableSession = (call) => call.error('unavailable', 'Session unavailable in this location.', {});
  const unavailableActivity = (call) => call.error('unavailable', 'Session activity unavailable.', {});
  const needsAttention = (card) => Boolean(card.attention || card.status === 'failed' || card.status === 'interrupted');
  const registration = await ctx.rpc.register(contract, {
    snapshot: async ({ sessionID }, call) => {
      const parent = await getAnchor(sessionID);
      if (!inLocation(parent?.location)) return unavailableSession(call);
      const page = await ctx.session.list({ directory, parentID: sessionID, limit: CHILD_LIMIT }).catch(() => null);
      if (!page) return unavailableActivity(call);
      const parentTitle = shortTitle(parent.title);
      const children = page.data
        .filter((child) => child.parentID === sessionID && inLocation(child.location)
          && child.agent?.startsWith('oathbound-'))
        .map((child) => childCard(child, attentionByChild.get(child.id), parentTitle));
      const ids = new Set(children.map(({ id }) => id));
      const timeline = history.filter((entry) => ids.has(entry.sessionID)).slice(0, TIMELINE_LIMIT);
      return { children, timeline };
    },
    projectSnapshot: async ({ sessionID }, call) => {
      const anchor = await getAnchor(sessionID);
      if (!inLocation(anchor?.location)) return unavailableSession(call);
      const sessions = new Map();
      let cursor;
      for (let index = 0; index < PROJECT_SCAN_PAGES; index++) {
        const input = cursor ? { cursor, limit: CHILD_LIMIT } : { directory, limit: CHILD_LIMIT };
        const page = await ctx.session.list(input).catch(() => null);
        if (!page) return unavailableActivity(call);
        for (const session of page.data) {
          if (inLocation(session.location) && !sessions.has(session.id)) sessions.set(session.id, session);
        }
        cursor = page.cursor?.next;
        if (page.data.length < CHILD_LIMIT || !cursor) {
          cursor = undefined;
          break;
        }
      }
      const candidates = [...sessions.values()].filter((child) =>
        sessionIdMatches(child.parentID) && child.agent?.startsWith('oathbound-'));
      const parents = new Map(sessions);
      parents.set(sessionID, anchor);
      const missing = [...new Set(candidates.map(({ parentID }) => parentID))].filter((id) => !parents.has(id));
      let unverifiedParent = false;
      for (let index = 0; index < missing.length; index += PARENT_LOOKUP_BATCH) {
        await Promise.all(missing.slice(index, index + PARENT_LOOKUP_BATCH).map(async (id) => {
          const parent = await getSession(id);
          if (parent?.id !== id) unverifiedParent = true;
          else if (inLocation(parent.location)) parents.set(id, parent);
        }));
      }
      const attention = [];
      const other = [];
      for (const child of candidates) {
        const parent = parents.get(child.parentID);
        if (!parent) continue;
        const card = childCard(child, attentionByChild.get(child.id), shortTitle(parent.title));
        (needsAttention(card) ? attention : other).push(card);
      }
      return {
        children: [...attention, ...other].slice(0, CHILD_LIMIT),
        limited: Boolean(cursor) || unverifiedParent || attention.length + other.length > CHILD_LIMIT,
      };
    },
  });

  let closed = false;
  let scheduled = false;
  disposers.push(() => {
    closed = true;
    history.length = 0;
    attentionByChild.clear();
    registration.dispose().catch(() => {});
  });
  return ({ kind, session, reason }) => {
    const category = kind === 'alert' ? alerts.get(reason) : kind;
    if (closed || !incidents.includes(category) || !sessionIdMatches(session)) return;
    const entry = { sessionID: session, time: now(), kind: category };
    const slot = handoffs.includes(category) ? 'handoff' : runRefusals.includes(category) ? 'refusal' : undefined;
    if (slot) {
      const flags = attentionByChild.get(session);
      attentionByChild.delete(session);
      attentionByChild.set(session, { ...flags, [slot]: { ...entry, revision: `${generation}:${++revision}` } });
      if (attentionByChild.size > ATTENTION_LIMIT) attentionByChild.delete(attentionByChild.keys().next().value);
    }
    history.unshift(entry);
    if (history.length > HISTORY_LIMIT) history.pop();
    // Refresh is best effort. Losing an event must never affect the decision that produced it.
    if (scheduled) return;
    scheduled = true;
    void Promise.resolve().then(() => {
      scheduled = false;
      if (!closed) return registration.events.emit('changed', {});
    }).catch(() => {});
  };
}

function sessionIdMatches(value) {
  return typeof value === 'string' && value.length <= sessionId.maxLength && value.startsWith('ses');
}
