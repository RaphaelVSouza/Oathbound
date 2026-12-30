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
const muted = (text) => ui.text(text, { color: 'text-weak', size: 12, wrap: true });

function cardView(child, action, button, compact) {
  const time = activityTime(child.lastActivityAt);
  const status = labels.get(child.status) ?? 'Unknown status';
  const title = ui.text(child.title ?? child.agent, { weight: 'semibold', wrap: true });
  const parent = child.parentTitle ? [muted(`From: ${child.parentTitle}`)] : [];
  const icon = ui.icon(roleIcon(child.agent), { size: 16 });
  const box = { key: child.id, w: 'full', gap: 6, pad: compact ? 6 : 10, radius: 6, fill: 'surface-1' };
  if (compact) {
    return ui.row({ ...box, wrap: true, align: 'center' }, [
      icon,
      ui.col({ w: 144, grow: 1, gap: 2 }, [
        title, muted(`${child.agent} · ${action?.[0] ?? status}`), ...parent,
      ]),
      button,
    ]);
  }
  return ui.col(box, [
    ui.row({ align: 'center', gap: 6 }, [icon, muted(child.agent)]),
    ...(child.title ? [title] : []),
    ...parent,
    muted(status),
    ...(time ? [muted(`${child.status === 'running' ? 'Started' : 'Last activity'}: ${time}`)] : []),
    ...(action ? [ui.text(action[0], { weight: 'semibold', wrap: true }), muted(action[1])] : []),
    ui.row({ justify: 'start' }, [button]),
  ]);
}

function content({ snapshot, showFinished }, compact, openButton, toggleFinished) {
  const attention = [];
  const progress = [];
  const finished = [];
  for (const child of snapshot.children) {
    const action = actions.get(child.attention) ?? actions.get(child.status);
    const card = cardView(child, action, openButton(child.id), compact);
    if (action) attention.push(card);
    else if (child.status === 'succeeded') finished.push(card);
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

module.exports = plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService('Layout');
  const Server = ctx.GetService('Server');
  const Servers = ctx.GetService('Servers');
  const Tabs = ctx.GetService('Tabs');
  const changed = ctx.CreateSignal();
  let panel;
  let layout;

  const matches = (props, server) => panel && panel.sessionID === props.sessionId
    && panel.directory === props.directory && panel.server === server;

  const isActive = (target) => target === panel && target.server === Servers.Current();

  function openButton(view, target, sessionId) {
    const text = target.openFailed === sessionId ? 'Could not open. Retry' : 'Open conversation';
    return ui.button({ text, size: 'small', disabled: target.stale, onPress: view.Handler(() => {
      if (!isActive(target) || target.stale || !target.snapshot?.children.some(({ id }) => id === sessionId)) return;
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
      if (!target.stale) target.snapshot = snapshot;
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
      panel = { sessionID: props.sessionId, directory: props.directory, server, scope, showFinished: false };
    }
    refresh(panel);
  }

  function changeScope(target, scope) {
    if (!isActive(target) || target.scope === scope) return;
    const { sessionID, directory, server } = target;
    panel = { sessionID, directory, server, scope, showFinished: false };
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
      return view.Memo('oathbound', `${server}:${props.sessionId}:${props.directory}:${compact}:${changed.Version()}`, () =>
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
          ...(active?.snapshot ? [content(active, compact, (id) => openButton(view, active, id), view.Handler(() => {
            if (!isActive(active)) return;
            active.showFinished = !active.showFinished;
            changed.Fire();
          }))] : [
            ui.text(active?.pending ? 'Loading task board…' : 'Task board unavailable. Check the plugin and refresh.', { color: 'text-weak' }),
          ]),
        ]));
    },
  });
});
