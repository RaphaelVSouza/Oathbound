const plugin = require('@opencode/plugin');
const ui = require('@opencode/ui');

const logo = 'oathbound:logo';
const roles = new Set(['scout', 'scholar', 'scribe', 'smith', 'assayer', 'sentinel', 'breaker', 'witness']);
function roleIcon(agent) {
  const role = agent?.slice('oathbound-'.length);
  return roles.has(role) ? `oathbound:${role}` : logo;
}

const actions = new Map([
  ['guard-refused', ['Tool call refused by guard', 'Oathbound blocked a tool call. Check the subagent session for the reason.']],
  ['loop-refused', ['Repeated tool call refused', 'Oathbound blocked a repeated call. Review earlier results before trying a different approach.']],
  ['handoff', ['Handoff requested', 'The subagent handed off its work. Use its report to continue in a new session.']],
  ['handoff-refused', ['Follow-up refused after handoff', 'Start a fresh subagent with the handoff report and ask it to verify the findings.']],
  ['stale-refused', ['Stale follow-up refused', 'Start a fresh subagent with the previous report and ask it to verify the findings.']],
  ['failed', ['Run failed', 'Review the subagent session to see what failed before retrying.']],
  ['interrupted', ['Run interrupted', 'Check what the subagent finished before resuming the task.']],
]);

function activityTime(time) {
  if (!Number.isSafeInteger(time) || Math.abs(time) > 8.64e15) return '';
  return `${new Date(time).toISOString().replace('T', ' ').split('.')[0]} UTC`;
}

const labels = new Map([
  ['running', 'Running'], ['idle', 'Idle'], ['succeeded', 'Run completed'],
  ['failed', 'Failed'], ['interrupted', 'Interrupted'],
]);
const COMPACT_WIDTH = 700;
const PROJECT_REFRESH_DELAY = 1;
const REVIEW_LIMIT = 256;
const muted = (text) => ui.text(text, { color: 'text-weak', size: 12, wrap: true });

function canSaveMarks(server) {
  // HTTP server keys can contain user info, path tokens, or query parameters.
  return !server.includes('://') || /^https?:\/\/(?:\[[\da-f:.]+\]|[^/@?#:%\s\\]+)(?::\d+)?$/i.test(server);
}

function cardState(child, mark) {
  const failure = actions.get(child.status);
  const reason = actions.get(child.attention) ?? failure;
  // An older server can show an incident but cannot identify a new one of the same kind.
  const incidents = child.attentionRevisions ?? [];
  const outcome = failure ? JSON.stringify([child.status, child.lastActivityAt ?? null]) : null;
  const causes = reason && (!child.attention || incidents.length) ? { incidents, outcome } : undefined;
  const acknowledge = causes ? JSON.stringify(causes) : undefined;
  const review = child.status === 'succeeded' ? String(child.lastActivityAt ?? 'unknown') : undefined;
  const saved = mark?.acknowledge;
  const acknowledged = Boolean(causes && saved && (!outcome || outcome === saved.outcome)
    && incidents.every((revision) => saved.incidents.includes(revision)));
  return { reason, pending: Boolean(reason) && !acknowledged, causes, acknowledge, acknowledged, review,
    reviewed: review !== undefined && review === mark?.review };
}

function cardView(child, state, open, details, compact, handle) {
  const time = activityTime(child.lastActivityAt);
  const status = labels.get(child.status) ?? 'Unknown status';
  const action = state.pending ? state.reason : undefined;
  const title = ui.text(child.title ?? child.agent, { weight: 'semibold', wrap: true });
  const parent = child.parentTitle ? [muted(`From: ${child.parentTitle}`)] : [];
  const marks = [
    ...(state.acknowledged ? [muted('Acknowledged')] : []),
    ...(state.reviewed ? [muted('Reviewed')] : []),
  ];
  const icon = ui.icon(roleIcon(child.agent), { size: 16 });
  const box = { key: child.id, w: 'full', gap: 6, pad: compact ? 6 : 10, radius: 6, fill: 'surface-1' };
  const select = { onPress: details.onPress, hover: 'surface-2' };
  const buttons = ui.row({ gap: 6, wrap: true, align: 'center' }, [ui.button(details), open, ...(handle ? [handle] : [])]);
  if (compact) {
    return ui.row({ ...box, wrap: true, align: 'center' }, [
      ui.row({ ...select, w: 168, grow: 1, gap: 6, align: 'center' }, [
        icon, ui.col({ grow: 1, gap: 2 }, [
          title, muted(`${child.agent} · ${action?.[0] ?? status}`), ...parent, ...marks,
        ]),
      ]),
      buttons,
    ]);
  }
  return ui.col(box, [
    ui.col({ ...select, w: 'full', gap: 6 }, [
      ui.row({ align: 'center', gap: 6 }, [icon, muted(child.agent)]),
      ...(child.title ? [title] : []),
      ...parent,
      muted(status),
      ...(time ? [muted(`${child.status === 'running' ? 'Started' : 'Last activity'}: ${time}`)] : []),
      ...(action ? [ui.text(action[0], { weight: 'semibold', wrap: true }), muted(action[1])] : []),
      ...marks,
    ]),
    buttons,
  ]);
}

function content(cards, showFinished, compact, renderCard, toggleFinished) {
  const attention = [];
  const progress = [];
  const finished = [];
  for (const entry of cards) {
    const { child, state } = entry;
    const card = renderCard(entry);
    if (state.pending) attention.push(card);
    else if ((state.acknowledged && actions.has(child.status)) || child.status === 'succeeded') finished.push(card);
    else progress.push(card);
  }

  const lane = (title, cards, empty, heading) => ui.col({ key: title, w: compact ? 'full' : 216, grow: 1, gap: 8 }, [
    heading ?? ui.text(`${title} · ${cards.length}`, { weight: 'semibold' }),
    ...(cards.length || !empty ? cards : [muted(empty)]),
  ]);
  const finishedToggle = ui.button({
    text: `Finished · ${finished.length} — ${showFinished ? 'Hide' : 'Show'}`,
    size: 'small', onPress: toggleFinished,
  });
  const lanes = [
    lane('Needs attention', attention, 'Nothing needs attention.'),
    lane('In progress', progress, 'No active work.'),
    lane('Finished', showFinished ? finished : [], showFinished ? 'No finished tasks.' : '', finishedToggle),
  ];
  return compact
    ? ui.col({ w: 'full', gap: 12 }, lanes)
    : ui.row({ w: 'full', align: 'start', gap: 12, wrap: true }, lanes);
}

function quotaLabel(value) {
  if (typeof value !== 'string') return '';
  return value.slice(0, 120).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').trim();
}

function quotaAmount(amount) {
  const { decimal, unit } = amount ?? {};
  if (typeof decimal !== 'string' || decimal.length > 64 || !/^-?\d+(?:\.\d+)?$/.test(decimal)) throw new Error();
  const kind = unit?.kind;
  const name = quotaLabel(kind === 'currency' ? unit.code : kind === 'count' ? unit.unit : unit?.symbol);
  if (!['currency', 'count', 'custom'].includes(kind) || !name) throw new Error();
  return `${decimal} ${name}${kind === 'count' && decimal !== '1' ? 's' : ''}`;
}

function quotaValue(row) {
  const { percentRemaining: remaining } = row;
  if (remaining !== undefined) {
    if (!Number.isFinite(remaining)) throw new Error();
    const used = Math.round(Math.min(100, Math.max(0, 100 - remaining)) * 100) / 100;
    return `${used}% used${remaining <= 0 ? ' · Limit reached' : ''}`;
  }
  const text = quotaLabel(row.text);
  if (text) return text;
  if (row.amount !== undefined) return quotaAmount(row.amount);
  if (typeof row.flag !== 'boolean') throw new Error();
  return row.flag ? 'Yes' : 'No';
}

function quotaProvider(provider) {
  const label = quotaLabel(provider?.label);
  if (!label || !Array.isArray(provider.rows)) throw new Error();
  const lines = provider.rows.map((row) => {
    const name = quotaLabel(row?.label);
    if (!name) throw new Error();
    const account = quotaLabel(row.account);
    let reset = '';
    if (row.resetsAt !== undefined) {
      reset = typeof row.resetsAt === 'string' ? activityTime(Date.parse(row.resetsAt)) : '';
      if (!reset) throw new Error();
    }
    return `${account ? `${account} · ` : ''}${name}: ${quotaValue(row)}${reset ? ` · Resets ${reset}` : ''}`;
  });
  // A failed refresh keeps the last good rows.
  let status = 'Unavailable';
  if (lines.length) status = provider.error ? 'Stale' : 'Current';
  else if (!provider.error && provider.refreshing === true) status = 'Loading';
  else if (!provider.error && provider.okAtMs !== undefined) status = 'Current';
  if (!lines.length && status === 'Current') lines.push('No usage or balance reported.');
  if (provider.refreshing === true) lines.push('opencode-quota is updating this provider.');
  return { label, status, lines };
}

function createQuotaSection(Server, Servers, changed) {
  let sources;
  let pending = false;
  let error;

  function reload() {
    if (pending || Servers.Current() !== 'local') return;
    pending = true;
    error = undefined;
    task.spawn(async () => {
      try {
        // `snapshot` answers from the plugin's cache; `refresh` is the method that forces provider requests.
        const res = await Server.RpcAsync('slkiser.opencode-quota', 'snapshot', {}, { server: 'local', timeout: 10 });
        if (!res.ok) throw new Error();
        try {
          const result = res.json?.output?.snapshot?.providers;
          if (!Array.isArray(result)) throw new Error();
          sources = result.map(quotaProvider);
        } catch {
          sources = undefined;
          error = 'Quota returned an invalid snapshot. Check the opencode-quota version and reload.';
        }
      } catch {
        sources = undefined;
        error = 'Quota is unavailable. Enable the optional opencode-quota plugin on the local server and reload.';
      } finally {
        pending = false;
        changed.Fire();
      }
    });
    changed.Fire();
  }

  return {
    load() {
      if (!sources && !pending && !error) reload();
    },
    render() {
      return ui.col({ key: 'provider-quota', w: 'full', gap: 6 }, [
        ui.text('Provider quota', { weight: 'semibold' }),
        muted('Cached data from opencode-quota may describe a different account than the model uses. Quota does not affect routing.'),
        ui.button({ text: 'Reload quota', size: 'small', disabled: pending, onPress: reload }),
        ...(pending ? [muted('Loading quota…')] : []),
        ...(error ? [muted(error)] : []),
        ...(sources?.length === 0 ? [muted('No quota sources reported.')] : []),
        ...(sources ?? []).map(({ label, status, lines }) =>
          ui.col({ w: 'full', pad: 10, gap: 6, radius: 6, fill: 'surface-1' }, [
            ui.text(`${label} · ${status}`, { weight: 'semibold', wrap: true }),
            ...lines.map(muted),
          ])),
      ]);
    },
  };
}

function addModelSettings(ctx, Server, Servers) {
  if (typeof ctx.AddSettingsPage !== 'function') return;
  const changed = ctx.CreateSignal();
  const quota = createQuotaSection(Server, Servers, changed);
  const drafts = new Map();
  let settings;
  let catalog;
  let pending = false;
  let error;

  function request(method, input, receive, failure) {
    if (pending || Servers.Current() !== 'local') return;
    pending = true;
    error = undefined;
    task.spawn(async () => {
      try {
        const res = await Server.RpcAsync('oathbound-model-settings', method, input, { server: 'local', timeout: 10 });
        if (!res.ok || !res.json?.output) throw new Error();
        receive(res.json.output);
      } catch {
        error = failure;
      }
      pending = false;
      changed.Fire();
    });
    changed.Fire();
  }

  function refresh() {
    request('list', {}, (result) => {
      settings = result.settings;
      catalog = new Map(result.catalog.map((model) => [model.id, model]));
      drafts.clear();
    }, 'Could not load settings. Check that Oathbound is installed on the local server and refresh.');
  }

  function row({ agent, model, invalid }, options) {
    const draft = drafts.has(agent) ? drafts.get(agent) : model;
    const [id = '', variant = ''] = (draft ?? '').split('#');
    const selected = catalog.get(id);
    const valid = !id || selected && (!variant || selected.variants.includes(variant));
    const canSave = valid && (invalid || draft !== model);
    function change(value) {
      if (pending || Servers.Current() !== 'local') return;
      drafts.set(agent, value);
      changed.Fire();
    }
    return ui.col({ key: agent, w: 'full', pad: 10, gap: 6, radius: 6, fill: 'surface-1' }, [
      ui.text(agent, { weight: 'semibold' }),
      ui.select({
        value: id, options: id && !selected ? [...options, { value: id, label: `${id} (unavailable)` }] : options,
        disabled: pending, onChange: ({ value }) => change(value || null),
      }),
      ...(id && selected ? [
        muted('Reasoning effort'),
        ui.select({
          value: variant, disabled: pending, options: [
            { value: '', label: 'Model default' },
            ...selected.variants.map((value) => ({ value, label: value })),
            ...(valid ? [] : [{ value: variant, label: `${variant} (unavailable)` }]),
          ], onChange: ({ value }) => change(value ? `${id}#${value}` : id),
        }),
      ] : []),
      ...(invalid ? [muted('Saved preference is invalid. Choose a model or save Auto to clear it.')] : []),
      ...(!valid ? [muted('Choose an available model or effort, or return to Auto.')] : []),
      ui.button({
        text: 'Save', size: 'small', disabled: pending || !canSave,
        onPress: () => {
          if (!canSave) return;
          request('save', { agent, model: draft }, (saved) => {
            settings = settings.map((entry) => entry.agent === saved.agent ? saved : entry);
            drafts.delete(agent);
          }, 'Could not save. Refresh to check the available models and try again.');
        },
      }),
    ]);
  }

  ctx.AddSettingsPage({
    id: 'models',
    title: 'Oathbound',
    icon: logo,
    render(view) {
      const local = Servers.Current() === 'local';
      if (!local) return muted('Select the app’s local OpenCode server to configure Oathbound.');
      if (!settings && !pending && !error) refresh();
      quota.load();
      return view.Memo('oathbound-model-settings', changed.Version(), () => {
        const options = [{ value: '', label: 'Auto' }, ...Array.from(catalog?.values() ?? [], ({ id, name }) => ({
          value: id, label: `${name} (${id})`,
        }))];
        return ui.col({ w: 'full', gap: 10 }, [
          muted('Applies to new subagent calls across projects on this local server. Auto keeps existing routing. Models set in configuration and explicit model requests take precedence.'),
          ui.button({ text: 'Refresh models', disabled: pending, onPress: refresh }),
          ...(pending ? [muted('Updating settings…')] : []),
          ...(error ? [muted(error)] : []),
          ...(settings ?? []).map((entry) => row(entry, options)),
          quota.render(),
        ]);
      });
    },
  });
}

module.exports = plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService('Layout');
  const Server = ctx.GetService('Server');
  const Servers = ctx.GetService('Servers');
  const reviews = ctx.GetService('Store').Value('card-review', []);
  const Tabs = ctx.GetService('Tabs');
  addModelSettings(ctx, Server, Servers);
  const changed = ctx.CreateSignal();
  let panel;
  let layout;
  let boardNumber = 0;

  const matches = (props, server) => panel && panel.sessionID === props.sessionId
    && panel.directory === props.directory && panel.server === server;

  const isActive = (target) => target === panel && target.server === Servers.Current();
  const currentCard = (target, id) => isActive(target) && target.snapshot?.children.find((child) => child.id === id);
  const reviewKey = (target, id) => JSON.stringify([target.server, target.directory, id]);
  reviews.Changed.Connect(() => changed.Fire());

  function changeMark(target, id, field, revision, undo) {
    const child = currentCard(target, id);
    if (!child || target.stale || revision === undefined || !canSaveMarks(target.server)) return;
    const key = reviewKey(target, id);
    const marks = new Map(reviews.Get());
    const existing = marks.get(key);
    const state = cardState(child, existing);
    if (state[field] !== revision || (field === 'review' && state.pending && !undo)) return;
    if (undo !== (field === 'acknowledge' ? state.acknowledged : state.reviewed)) return;

    const next = { ...existing };
    marks.delete(key);
    if (undo) delete next[field];
    else next[field] = field === 'acknowledge' ? state.causes : revision;
    if (Object.keys(next).length) marks.set(key, next);
    reviews.Set([...marks].slice(-REVIEW_LIMIT));
    return true;
  }

  function detailsView(view, target, { child, state }) {
    const time = activityTime(child.lastActivityAt);
    const canReview = canSaveMarks(target.server);
    const markButton = (text, field, undo) => ui.button({
      text, size: 'small', disabled: target.stale,
      onPress: view.Handler(() => changeMark(target, child.id, field, state[field], undo)),
    });
    return ui.col({ w: 'full', maxH: 240, scrollY: true, pad: 10, gap: 6, radius: 6, fill: 'surface-1' }, [
      ui.row({ w: 'full', justify: 'between', align: 'center', gap: 6 }, [
        ui.text('Card details', { weight: 'semibold' }),
        ui.button({ text: 'Close details', size: 'small', onPress: view.Handler(() => {
          if (!isActive(target)) return;
          target.selected = undefined;
          changed.Fire();
        }) }),
      ]),
      ui.text(child.title ?? child.agent, { weight: 'semibold', wrap: true }),
      muted(`Subagent: ${child.agent} · ${labels.get(child.status) ?? 'Unknown status'}`),
      muted(child.parentTitle ? `From: ${child.parentTitle}` : 'Parent title unavailable.'),
      ...(time ? [muted(`Last activity: ${time}`)] : []),
      ...(state.reason ? [ui.text(state.reason[0], { weight: 'semibold', wrap: true }), muted(state.reason[1])] : []),
      ...(state.acknowledged ? [muted('Attention acknowledged.')] : []),
      ...(state.reviewed ? [muted('This run is reviewed.')] : []),
      ...(!canReview ? [muted('Review actions are unavailable for this server address.')] : []),
      ui.row({ gap: 6, wrap: true }, [
        openButton(view, target, child.id),
        ...(canReview && state.acknowledge ? [markButton(state.acknowledged ? 'Undo acknowledgement' : 'Acknowledge',
          'acknowledge', state.acknowledged)] : []),
        ...(canReview && state.review && (!state.pending || state.reviewed) ? [markButton(state.reviewed ? 'Undo review' : 'Mark reviewed',
          'review', state.reviewed)] : []),
      ]),
    ]);
  }

  function openButton(view, target, sessionId) {
    const text = target.openFailed === sessionId ? 'Could not open. Retry' : 'Open conversation';
    return ui.button({ text, size: 'small', disabled: target.stale, onPress: view.Handler(() => {
      if (target.stale || !currentCard(target, sessionId)) return;
      let tabId;
      try {
        tabId = Tabs.Open({ sessionId, server: target.server });
      } catch {
        tabId = undefined;
      }
      target.openFailed = tabId ? undefined : sessionId;
      changed.Fire();
    }) });
  }

  function renderBoard(view, target, compact) {
    const marks = new Map(reviews.Get());
    const canDrag = !compact && !target.stale && canSaveMarks(target.server);
    const cards = target.snapshot.children.map((child) => ({
      child, state: cardState(child, marks.get(reviewKey(target, child.id))),
    }));
    const drags = new Map();
    const group = `oathbound-review-${target.boardNumber}`;
    const board = content(cards, target.showFinished, compact, ({ child, state }) => {
      const field = state.pending ? 'acknowledge' : 'review';
      const revision = state[field];
      const draggable = canDrag && revision !== undefined
        && (field === 'acknowledge' || (target.showFinished && !state.reviewed));
      let handle;
      if (draggable) {
        const data = JSON.stringify([child.id, field, revision]);
        drags.set(data, { id: child.id, field, revision });
        handle = ui.dragItem({ key: `drag-${child.id}`, group, data, label: child.title ?? child.agent }, [muted('Drag')]);
      }
      return cardView(child, state, openButton(view, target, child.id), {
        text: 'Details', size: 'small', onPress: view.Handler(() => {
          if (!currentCard(target, child.id)) return;
          target.selected = child.id;
          changed.Fire();
        }),
      }, compact, handle);
    }, view.Handler(() => {
      if (!isActive(target)) return;
      target.showFinished = !target.showFinished;
      changed.Fire();
    }));
    const dropTarget = (field, text) => ui.dropZone({
      group, pad: 8, radius: 6, fill: 'surface-1',
      onDrop: view.Handler((event) => {
        const drag = drags.get(event?.data);
        if (event?.group !== group || drag?.field !== field || layout === 'compact'
          || (field === 'review' && !target.showFinished)) return;
        if (changeMark(target, drag.id, field, drag.revision, false)) {
          target.selected = drag.id;
          changed.Fire();
        }
      }),
    }, [muted(text)]);
    const dropTargets = [];
    const fields = new Set([...drags.values()].map(({ field }) => field));
    if (fields.has('acknowledge')) dropTargets.push(dropTarget('acknowledge', 'Drop to acknowledge'));
    if (fields.has('review')) dropTargets.push(dropTarget('review', 'Drop to mark reviewed'));
    const selected = cards.find(({ child }) => child.id === target.selected);
    return [
      ...(selected ? [detailsView(view, target, selected)] : []),
      ...(dropTargets.length ? [ui.row({ gap: 6, wrap: true }, dropTargets)] : []),
      ui.col({ key: 'task-board', w: 'full', grow: 1, minH: 96, scrollY: true }, [board]),
    ];
  }

  function refresh(target) {
    if (target.pending) {
      target.dirty = true;
      return;
    }
    target.pending = true;
    changed.Fire();
    task.spawn(async () => {
      let snapshot;
      try {
        const method = target.scope === 'project' ? 'projectSnapshot' : 'snapshot';
        const res = await Server.RpcAsync('oathbound-desktop', method, { sessionID: target.sessionID }, {
          directory: target.directory, server: target.server, timeout: 10,
        });
        snapshot = res.ok && res.json?.output;
      } catch {
        snapshot = undefined;
      }
      target.stale = !Array.isArray(snapshot?.children);
      if (!target.stale) {
        target.snapshot = snapshot;
        if (!snapshot.children.some(({ id }) => id === target.selected)) target.selected = undefined;
      }
      else if (target.scope === 'session') target.snapshot = undefined;
      target.pending = false;
      if (isActive(target)) {
        changed.Fire();
        if (target.dirty) {
          target.dirty = false;
          refreshAfterEvent(target);
        }
      }
    });
  }

  function refreshAfterEvent(target) {
    if (target.scope === 'session') {
      refresh(target);
      return;
    }
    if (target.scheduled) return;
    target.scheduled = true;
    task.delay(PROJECT_REFRESH_DELAY, () => {
      target.scheduled = false;
      if (isActive(target)) refresh(target);
    });
  }

  function focus(props) {
    const server = Servers.Current();
    if (!props.sessionId || !server) return;
    if (!matches(props, server)) {
      const scope = panel?.directory === props.directory && panel?.server === server ? panel.scope : 'session';
      panel = { sessionID: props.sessionId, directory: props.directory, server, scope, showFinished: false,
        boardNumber: ++boardNumber };
    }
    refresh(panel);
  }

  function changeScope(target, scope) {
    if (!isActive(target) || target.scope === scope) return;
    const { sessionID, directory, server } = target;
    panel = { sessionID, directory, server, scope, showFinished: false, boardNumber: ++boardNumber };
    refresh(panel);
  }

  function invalidate(event) {
    if (!panel || panel.server !== event.serverId || (event.directory && panel.directory !== event.directory)) return;
    if (panel.scope === 'project' || panel.pending || event.type === 'rpc.oathbound-desktop.changed'
      || (event.data?.parentID ?? event.data?.info?.parentID) === panel.sessionID
      || event.data?.sessionID === panel.sessionID
      || panel.snapshot?.children.some(({ id }) => id === event.data?.sessionID)) refreshAfterEvent(panel);
  }

  for (const prefix of [
    'rpc.oathbound-desktop.changed', 'session.created', 'session.deleted', 'session.renamed', 'session.agent.selected',
    'session.model.selected', 'session.step.started', 'session.execution.',
  ]) Server.OnEvent(prefix).Connect(invalidate);
  Server.Connected.Connect((connected) => {
    if (connected && panel?.server === Servers.Current()) refresh(panel);
  });

  ctx.AddCommand({ id: 'open', title: 'Oathbound: Toggle panel', slash: { name: 'oathbound' }, run: () => Layout.TogglePanel('main') });
  ctx.AddPanel({
    id: 'main',
    title: 'Oathbound',
    icon: logo,
    description: 'Review Oathbound subagents in this session or project',
    onFocus: focus,
    onClose(props) {
      if (matches(props, Servers.Current())) panel = undefined;
    },
    render(view, props) {
      const server = Servers.Current();
      const active = matches(props, server) ? panel : undefined;
      const compact = layout === undefined ? props.width > 0 && props.width < COMPACT_WIDTH : layout === 'compact';
      return view.Memo('oathbound', `${server}:${props.sessionId}:${props.directory}:${compact}:${changed.Version()}:${reviews.Version()}`, () =>
        ui.col({ w: 'full', h: 'full', pad: 12, gap: 10, scrollY: true }, [
          ui.col({ w: 'full', gap: 6 }, [
            ui.row({ w: 'full', align: 'center', justify: 'between' }, [
              ui.row({ align: 'center', gap: 6 }, [ui.icon(logo, { size: 18 }), ui.text('Oathbound board', { weight: 'semibold' })]),
              ui.button({ text: 'Refresh', size: 'small', disabled: active?.pending, onPress: view.Handler(() => focus(props)) }),
            ]),
            ...(active ? [ui.row({ w: 'full', gap: 6, wrap: true }, [
              ui.button({ text: 'This session', size: 'small', disabled: active.scope === 'session',
                onPress: view.Handler(() => changeScope(active, 'session')) }),
              ui.button({ text: 'This project', size: 'small', disabled: active.scope === 'project',
                onPress: view.Handler(() => changeScope(active, 'project')) }),
              ui.button({ text: compact ? 'Show board' : 'Show compact list', size: 'small',
                onPress: view.Handler(() => {
                  if (!isActive(active)) return;
                  layout = compact ? 'board' : 'compact';
                  changed.Fire();
                }) }),
            ])] : []),
            ...(active?.snapshot?.limited ? [muted('Project results may be incomplete. Counts cover the displayed tasks.')] : []),
            ...(active?.stale && active.snapshot ? [muted('Could not refresh project activity. Showing last results.')] : []),
          ]),
          ...(active?.snapshot ? renderBoard(view, active, compact) : [
            ui.text(active?.pending ? 'Loading task board…' : 'Task board unavailable. Check the plugin and refresh.', { color: 'text-weak' }),
          ]),
        ]));
    },
  });
});
