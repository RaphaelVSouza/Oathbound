import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGuardNotice, runGuard } from './guard.js';
import { appendText, BoundedMap, callKey, isPlainObject, NOT_A_PATH } from './shared.js';
import { addExtraTools, createMcpPatterns, extraToolsNote, isAllowed, mcpDenyRules } from './tool-access.js';

const root = dirname(fileURLToPath(import.meta.url));
const GUARDED = { shell: 'Bash', read: 'Read' };

function body(markdown) {
  return markdown.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
}

// The build writes every frontmatter value except `mode` as JSON.
function readAgent(file) {
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!frontmatter) throw new Error('missing frontmatter');
  const fields = {};
  for (const line of frontmatter[1].split('\n')) {
    const at = line.indexOf(': ');
    const key = line.slice(0, at);
    const value = line.slice(at + 2);
    fields[key] = key === 'mode' ? value : JSON.parse(value);
  }
  if (!Array.isArray(fields.permissions)) throw new Error('missing permissions');
  return { ...fields, system: body(text) };
}

/** Parses `provider/model[#variant]`; throws on any other shape. */
export function parseModel(reference) {
  const match = typeof reference === 'string' && /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(reference);
  if (!match) throw new Error(`Oathbound: invalid model ${JSON.stringify(reference)}, expected provider/model[#variant].`);
  return { providerID: match[1], id: match[2], ...(match[3] ? { variant: match[3] } : {}) };
}

// Where a shell call runs. Home and `machine:` forms are left for OpenCode to interpret.
function shellDirectory(workdir, directory) {
  if (typeof workdir !== 'string' || workdir.trim() === '') return directory;
  return NOT_A_PATH.test(workdir) ? workdir : resolve(directory ?? '.', workdir);
}

/**
 * Builds the handler for `ctx.tool.hook("execute.before")`. Calls from other agents pass through.
 * Rejects (which blocks the tool call) when the agent's tool allowlist or the native guard denies, and when the guard
 * could not check a `shell` call. A read unchecked by the native guard is passed to `notice.hold`
 * (see `createGuardNotice`).
 */
export function createToolGuard({ agents, binary, directory, notice, guard = runGuard, env = process.env, warn = console.error }) {
  const guardEnv = { ...env, AGENT_AUDIT_DIR: env.AGENT_AUDIT_DIR || join(homedir(), '.oathbound', 'state') };
  return async (event) => {
    if (!Object.hasOwn(agents, event.agent)) return;
    const policy = agents[event.agent];
    const tool = event.tool === 'bash' ? 'shell' : event.tool;
    if (!isAllowed(policy.tools, tool)) {
      throw new Error(`Oathbound: the tool "${tool}" is not available to ${event.agent}. Tools of this role: ${policy.tools.join(', ')}.`);
    }
    if (!Object.hasOwn(GUARDED, tool)) return;
    const input = event.input ?? {};
    const result = await guard(binary, {
      hook_event_name: 'PreToolUse',
      session_id: event.sessionID,
      tool_use_id: event.id,
      agent_id: event.sessionID,
      agent_type: policy.guardType,
      cwd: tool === 'shell' ? shellDirectory(input.workdir, directory) : directory,
      tool_name: GUARDED[tool],
      tool_input: tool === 'read' ? { file_path: input.path, offset: input.offset, limit: input.limit } : { command: input.command },
    }, { env: guardEnv });
    if (result.warning) warn(result.warning);
    if (result.deny) throw new Error(result.deny);
    if (!result.warning) return;
    if (tool === 'shell') {
      throw new Error(`${result.warning} ${event.agent} may not run unchecked shell commands, so the call was refused. Do not retry; report this blocker.`);
    }
    notice?.hold(event, result.warning);
  };
}

/**
 * Builds the handler for the `ctx.session.hook` names "context", "compaction" and "generate": an oathbound role is offered only the tools its allowlist
 * accepts, and no other agent is offered `ownTools`. It works whatever the user's permission rules allow.
 */
export function createToolFilter({ agents, ownTools }) {
  return (event) => {
    if (!event?.tools) return;
    const policy = Object.hasOwn(agents, event.agent) ? agents[event.agent] : null;
    for (const name of Object.keys(event.tools)) {
      if (policy ? !isAllowed(policy.tools, name === 'bash' ? 'shell' : name) : ownTools.includes(name)) delete event.tools[name];
    }
  };
}

function readRoutes(routes) {
  if (!isPlainObject(routes)) throw new Error('Oathbound: "routes" must be an object of name -> { model, use }.');
  const entries = Object.entries(routes);
  if (entries.length === 0) throw new Error('Oathbound: "routes" is empty.');
  return new Map(entries.map(([name, route]) => {
    if (name.trim() === '') throw new Error('Oathbound: a route name is blank.');
    if (!isPlainObject(route)) throw new Error(`Oathbound: route "${name}" must be an object with "model" and "use".`);
    if (typeof route.model !== 'string') throw new Error(`Oathbound: route "${name}" needs a "model" string.`);
    parseModel(route.model);
    if (typeof route.use !== 'string' || route.use.trim() === '') {
      throw new Error(`Oathbound: route "${name}" needs a "use" string.`);
    }
    return [name, { model: route.model, use: route.use }];
  }));
}

/**
 * Builds the handlers that add named model routes to the built-in `subagent` tool.
 * Returns `null`, after reporting the problem through `warn`, when `routes` is not a non-empty object of
 * name -> `{ model: "provider/model[#variant]", use }`. Never throws while building.
 *
 * - `transform`: for `ctx.tool.transform`; adds the optional `route` input and lists the routes in the description.
 * - `verify(tools)`: takes `ctx.tool.list()` and warns when the transformed definition is not the registered one.
 * - `before`: for `execute.before`; replaces `route` with its `model`. Throws (which blocks the call) on an
 *   unknown or non-string route, or a route combined with a non-empty `model`.
 * - `after`: for `execute.after`; appends the route and requested model to a completed result.
 */
export function createRouter({ routes, warn = console.error }) {
  let table;
  try {
    table = readRoutes(routes);
  } catch (error) {
    warn(`${error.message} Model routes are disabled.`);
    return null;
  }
  const names = [...table.keys()].join(', ');
  const help = [
    'Choose `route` per delegation by task difficulty; omit it for the agent\'s default model (follow-ups keep theirs).',
    ...Array.from(table, ([name, route]) => `- ${name}: ${route.use}`),
  ].join('\n');
  const chosen = new BoundedMap();
  let applied;
  let warned = false;
  const inactive = (reason) => {
    if (warned) return;
    warned = true;
    warn(`Oathbound: model routes are inactive, ${reason}.`);
  };

  return {
    transform(editor) {
      // An exception escaping a transform makes OpenCode disable the whole plugin, guard included.
      try {
        editor.update('subagent', (tool) => {
          const input = tool.input.mapFields((fields) => ({
            ...fields,
            route: fields.model.annotate({ description: 'Model route name listed in this tool\'s description.' }),
          }));
          tool.description = `${tool.description}\n\n${help}`;
          tool.input = input;
          applied = input;
        });
      } catch (error) {
        inactive(`the subagent tool could not be extended (${error.message})`);
      }
    },
    verify(tools) {
      if (!Array.isArray(tools)) return;
      const tool = tools.find((candidate) => candidate.id === 'subagent');
      if (!tool) inactive('there is no subagent tool');
      else if (applied === undefined || tool.input !== applied) inactive('OpenCode kept the original subagent definition');
    },
    before(event) {
      if (event.tool !== 'subagent' || !isPlainObject(event.input) || !Object.hasOwn(event.input, 'route')) return;
      const { route, ...input } = event.input;
      if (route === undefined || route === null || route === '') {
        event.input = input;
        return;
      }
      if (typeof route !== 'string') throw new Error(`Oathbound: "route" must be a string. Valid routes: ${names}.`);
      if (!table.has(route)) throw new Error(`Oathbound: unknown route "${route}". Valid routes: ${names}.`);
      if (input.model) throw new Error('Oathbound: ambiguous call, pass "route" or "model", not both.');
      event.input = { ...input, model: table.get(route).model };
      chosen.set(callKey(event), route);
    },
    after(event) {
      if (event.tool !== 'subagent') return;
      const key = callKey(event);
      const route = chosen.get(key);
      if (route === undefined) return;
      chosen.delete(key);
      if (event.status !== 'completed') return;
      appendText(event, `Route "${route}": requested model ${table.get(route).model}.`);
    },
  };
}

// Reads what the transforms need beforehand, since they are synchronous and replayed. A bad entry costs only itself.
function loadEach(entries, kind, read) {
  const loaded = [];
  for (const [id, entry] of entries) {
    try {
      loaded.push([id, read(id, entry)]);
    } catch (error) {
      console.error(`Oathbound: the ${kind} ${id} could not be loaded (${error?.message ?? error}).`);
    }
  }
  return loaded;
}

// An exception escaping a transform makes OpenCode disable the whole plugin, guard included.
function registerEach(loaded, kind, register) {
  const reported = new Set();
  return (editor) => {
    for (const [id, entry] of loaded) {
      try {
        register(editor, id, entry);
      } catch (error) {
        if (!reported.has(id)) console.error(`Oathbound: the ${kind} ${id} could not be registered (${error?.message ?? error}).`);
        reported.add(id);
      }
    }
  };
}

// Returns a lookup of the model configured for an agent, by its ID or else its tier. Each bad reference is reported once.
function readModels(option) {
  if (option === undefined) return () => undefined;
  if (!isPlainObject(option)) {
    console.error('Oathbound: "models" must be an object of agent ID or tier -> provider/model[#variant]. It is ignored.');
    return () => undefined;
  }
  const parsed = new Map();
  return (id, tier) => {
    const key = [id, tier].find((name) => Object.hasOwn(option, name) && (option[name] ?? undefined) !== undefined);
    if (key === undefined || option[key] === '') return undefined;
    if (!parsed.has(key)) {
      parsed.set(key, undefined);
      try {
        parsed.set(key, parseModel(option[key]));
      } catch (error) {
        console.error(`${error.message} "models.${key}" is ignored.`);
      }
    }
    return parsed.get(key);
  };
}

// The monitor and the context rules are optional, and a failure in one costs only that one.
async function setupMonitor(ctx, disposers, openLog) {
  // Switched off, the module is not even loaded.
  if (ctx.options?.monitor === false) return;
  try {
    const { createMonitor, readMonitorSettings } = await import('./monitor.js');
    const options = readMonitorSettings(ctx.options);
    const monitor = createMonitor({ ctx, options, log: await openLog() });
    await ctx.tool.hook('execute.before', monitor.before);
    await ctx.tool.hook('execute.after', monitor.after);
    disposers.push(monitor.listen());
  } catch (error) {
    console.error(`Oathbound: the monitor could not be set up (${error?.message ?? error}).`);
  }
}

async function setupContextRules(ctx, disposers, openLog) {
  // Switched off, the module is not even loaded.
  if (ctx.options?.contextRules === false) return;
  try {
    const { createContextRules, readContextSettings } = await import('./context.js');
    const options = readContextSettings(ctx.options);
    const rules = createContextRules({ ctx, options, log: await openLog() });
    await ctx.tool.hook('execute.before', rules.before);
    disposers.push(rules.listen());
    // A host without this experimental hook never calls it, or refuses it: no notice, and the rest still applies.
    try {
      await ctx.session.hook('experimental.step', rules.step);
    } catch (error) {
      console.error(`Oathbound: the handoff notice could not be set up (${error?.message ?? error}).`);
    }
  } catch (error) {
    console.error(`Oathbound: the context rules could not be set up (${error?.message ?? error}).`);
  }
}

export default {
  id: 'oathbound',
  async setup(ctx) {
    const policy = JSON.parse(readFileSync(join(root, 'policy.json'), 'utf8'));
    const agents = addExtraTools(policy.agents, ctx.options?.tools, console.error);
    const binary = join(root, 'native', 'bin', policy.binary);
    if (!existsSync(binary)) {
      console.error(`Oathbound guard binary missing: ${binary}. Oathbound shell calls are refused. Reads proceed without the native checks if the file guard is active.`);
    }

    const disposers = [];
    let recordDesktop;
    const observeGuard = (guard) => async (event) => {
      try {
        await guard(event);
      } catch (error) {
        if (Object.hasOwn(agents, event.agent)) recordDesktop?.({ kind: 'guard-refused', session: event.sessionID });
        throw error;
      }
    };

    // Before the tool guard, so that a path it refuses never reaches the file system.
    try {
      const { createSecretGuard } = await import('./secrets.js');
      const secrets = createSecretGuard({ agents, directory: ctx.location?.directory });
      await ctx.tool.hook('execute.before', observeGuard(secrets.before));
      await ctx.tool.hook('execute.after', secrets.after);
    } catch (error) {
      console.error(`Oathbound: the secret guard could not be set up (${error?.message ?? error}). Oathbound agents cannot read, grep or glob.`);
      await ctx.tool.hook('execute.before', observeGuard((event) => {
        if (!Object.hasOwn(agents, event.agent)) return;
        if (['read', 'grep', 'glob'].includes(event.tool)) {
          throw new Error('Oathbound: file access cannot be checked, so the call was refused. Do not retry; report this blocker.');
        }
      }));
    }
    const notice = createGuardNotice();
    await ctx.tool.hook('execute.before', observeGuard(createToolGuard({ agents, binary, directory: ctx.location?.directory, notice })));
    try {
      await ctx.tool.hook('execute.after', notice.after);
    } catch (error) {
      console.error(`Oathbound: the notice about unchecked calls could not be set up (${error?.message ?? error}).`);
    }

    const modelFor = readModels(ctx.options?.models);
    let registered = false;
    const mcp = createMcpPatterns(ctx, {
      warn: console.error,
      onChange: async () => { if (registered) await ctx.agent.reload(); },
    });
    await mcp.refresh();
    const loadedAgents = loadEach(Object.entries(agents), 'agent', (id, entry) => {
      const source = readAgent(join(root, 'agents', `${id}.md`));
      const note = extraToolsNote(entry);
      return {
        ...source,
        system: note ? `${source.system}\n\n${note}` : source.system,
        tools: entry.tools,
        model: modelFor(id, entry.tier),
      };
    });
    await ctx.agent.transform(registerEach(loadedAgents, 'agent', (editor, id, source) => {
      // An agent the user already defined under this ID is left untouched.
      if (editor.get(id)?.system) return;
      editor.update(id, (agent) => {
        agent.description = source.description;
        agent.mode = source.mode;
        agent.system = source.system;
        if (source.model && !agent.model) agent.model = { ...source.model };
        // Read on every replay, since the MCP servers can change.
        agent.permissions.push(...source.permissions.map((rule) => ({ ...rule })), ...mcpDenyRules(source.tools, mcp.patterns()));
      });
    }));
    registered = true;

    const loadedSkills = loadEach(policy.skills.map((skill) => [skill.id, skill]), 'skill', (id, skill) => {
      const path = join(root, 'skills', id, 'SKILL.md');
      return { ...skill, path, content: body(readFileSync(path, 'utf8')) };
    });
    await ctx.skill.transform(registerEach(loadedSkills, 'skill', (editor, id, skill) => {
      if (!editor.get(id)) editor.add({ ...skill });
    }));

    const cleanup = () => {
      for (const dispose of disposers) {
        try {
          dispose();
        } catch (error) {
          console.error(`Oathbound: cleanup failed (${error?.message ?? error}).`);
        }
      }
    };

    if (typeof ctx.rpc?.register === 'function') {
      try {
        const { setupDesktop } = await import('./desktop.js');
        recordDesktop = await setupDesktop(ctx, disposers);
      } catch {
        console.error('Oathbound: the Desktop panel could not be set up.');
      }
    }

    if (ctx.storage && typeof ctx.model?.list === 'function') {
      try {
        const { createModelSettings } = await import('./model-settings.js');
        const settings = createModelSettings(ctx, loadedAgents.map(([id]) => id));
        if (settings) await ctx.tool.hook('execute.before', settings.before);
        if (settings && typeof ctx.rpc?.register === 'function') {
          const registration = await settings.register();
          disposers.push(() => registration.dispose());
        }
      } catch {
        console.error('Oathbound: model settings could not be set up.');
      }
    }

    // A failure only leaves the deny rules as they are; the guard and the tool filter do not depend on them.
    try {
      const { follow } = await import('./events.js');
      const controller = new AbortController();
      disposers.push(() => controller.abort());
      const report = (error) => console.error(`Oathbound: MCP server changes cannot be followed (${error?.message ?? error}).`);
      const refresh = () => {
        if (controller.signal.aborted) return;
        mcp.refresh().catch((error) => { if (!controller.signal.aborted) report(error); });
      };
      if (typeof ctx.mcp?.list === 'function') follow(ctx, { signal: controller.signal, types: ['mcp.status.changed'], handle: refresh, onGap: refresh, report });
    } catch (error) {
      console.error(`Oathbound: MCP server changes could not be followed (${error?.message ?? error}).`);
    }

    // The page tool, the tool filter, the agent rules and routes go last, so that no failure in them can cost the guard, agents or skills.
    try {
      const { createBudget, createPageTool } = await import('./page.js');
      const { follow } = await import('./events.js');
      const budget = createBudget();
      const tool = createPageTool({ permission: ctx.permission, budget });
      const controller = new AbortController();
      disposers.push(() => controller.abort());
      // Runs until the plugin is unloaded. A failure only leaves deleted sessions counted.
      follow(ctx, {
        signal: controller.signal,
        types: ['session.deleted'],
        handle: (event) => budget.forget(event.data?.sessionID),
        report: (error) => console.error(`Oathbound: session deletions cannot be followed (${error?.message ?? error}).`),
      });
      await ctx.tool.transform((editor) => {
        // An exception escaping a transform makes OpenCode disable the whole plugin.
        try {
          editor.add(tool);
        } catch (error) {
          console.error(`Oathbound: the page tool could not be registered (${error?.message ?? error}).`);
        }
      });
    } catch (error) {
      console.error(`Oathbound: the page tool could not be set up (${error?.message ?? error}).`);
    }

    const filter = createToolFilter({ agents, ownTools: ['oathbound_page'] });
    const filterTools = (event) => {
      // A throwing hook would fail the model request.
      try {
        filter(event);
      } catch (error) {
        console.error(`Oathbound: tools could not be filtered (${error?.message ?? error}).`);
      }
    };
    // Compaction and generate requests carry tools too; a different list there would also miss the prompt cache.
    for (const name of ['context', 'compaction', 'generate']) {
      try {
        await ctx.session.hook(name, filterTools);
      } catch (error) {
        console.error(`Oathbound: the ${name} tool filter could not be set up (${error?.message ?? error}).`);
      }
    }

    let log;
    let rawLog;
    const openRawLog = () => rawLog ??= import('./agent-log.js').then(({ openAgentLog }) => openAgentLog(ctx.options));
    const openLog = () => log ??= openRawLog().then((write) => {
      return (entry) => {
        write(entry);
        recordDesktop?.(entry);
      };
    });
    await setupMonitor(ctx, disposers, openLog);
    await setupContextRules(ctx, disposers, openLog);
    if (ctx.options?.agentLog?.approvalEvents === true) {
      try {
        const { followApprovals } = await import('./agent-log.js');
        disposers.push(followApprovals(ctx, await openRawLog()));
      } catch {
        console.error('Oathbound: approval event collection could not be set up.');
      }
    }

    try {
      const router = ctx.options?.routes === undefined ? null : createRouter({ routes: ctx.options.routes });
      if (!router) return cleanup;
      // The transform goes last: without it no `route` is advertised, which leaves the hooks inert.
      await ctx.tool.hook('execute.before', router.before);
      await ctx.tool.hook('execute.after', router.after);
      await ctx.tool.transform(router.transform);
      // Built-in tools register before external plugins, and reading the list applies the transform above.
      // A failed read proves nothing either way, so it stays silent rather than risk a false warning.
      let tools;
      try {
        tools = await ctx.tool.list();
      } catch {
        return cleanup;
      }
      router.verify(tools);
    } catch (error) {
      console.error(`Oathbound: model routes could not be set up (${error?.message ?? error}).`);
    }
    return cleanup;
  },
};
