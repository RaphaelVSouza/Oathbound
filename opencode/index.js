import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGuard } from './guard.js';

const root = dirname(fileURLToPath(import.meta.url));
const GUARDED = { shell: 'Bash', read: 'Read' };

function body(markdown) {
  return markdown.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').trim();
}

// The build writes every frontmatter value except `mode` as JSON.
function readAgent(file) {
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const fields = {};
  for (const line of text.match(/^---\n([\s\S]*?)\n---\n/)[1].split('\n')) {
    const at = line.indexOf(': ');
    const key = line.slice(0, at);
    const value = line.slice(at + 2);
    fields[key] = key === 'mode' ? value : JSON.parse(value);
  }
  return { ...fields, system: body(text) };
}

/** Parses `provider/model[#variant]`; throws on any other shape. */
export function parseModel(reference) {
  const match = /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(String(reference));
  if (!match) throw new Error(`Oathbound: invalid model "${reference}", expected provider/model[#variant].`);
  return { providerID: match[1], id: match[2], ...(match[3] ? { variant: match[3] } : {}) };
}

function isAllowed(tools, tool) {
  return tools.some((pattern) => pattern.endsWith('*') ? tool.startsWith(pattern.slice(0, -1)) : tool === pattern);
}

/**
 * Builds the handler for `ctx.tool.hook("execute.before")`. Calls from other agents pass through.
 * Rejects (which blocks the tool call) when the agent's tool allowlist or the native guard denies.
 */
export function createToolGuard({ agents, binary, directory, guard = runGuard, env = process.env, warn = console.error }) {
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
      cwd: directory,
      tool_name: GUARDED[tool],
      tool_input: tool === 'read' ? { file_path: input.path, offset: input.offset, limit: input.limit } : { command: input.command },
    }, { env: guardEnv });
    if (result.warning) warn(result.warning);
    if (result.deny) throw new Error(result.deny);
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

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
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
  const chosen = new Map();
  const callKey = (event) => `${event.sessionID}/${event.messageID}/${event.id}`;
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
      const { content } = event.result;
      const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? [];
      const text = `Route "${route}": requested model ${table.get(route).model}.`;
      event.result = { ...event.result, content: [...parts, { type: 'text', text }] };
    },
  };
}

// Runs until the plugin is unloaded. A failure only leaves deleted sessions counted.
async function forgetDeletedSessions(ctx, budget, signal) {
  try {
    for await (const event of ctx.event.subscribe({ types: ['session.deleted'], signal })) budget.forget(event.data?.sessionID);
  } catch (error) {
    if (!signal.aborted) console.error(`Oathbound: session deletions cannot be followed (${error?.message ?? error}).`);
  }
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
    const binary = join(root, 'native', 'bin', policy.binary);
    if (!existsSync(binary)) console.error(`Oathbound guard binary missing: ${binary}. Shell and read calls will not be checked.`);

    // Before the tool guard, so that a path it refuses never reaches the file system.
    try {
      const { createSecretGuard } = await import('./secrets.js');
      const secrets = createSecretGuard({ directory: ctx.location?.directory });
      await ctx.tool.hook('execute.before', secrets.before);
      await ctx.tool.hook('execute.after', secrets.after);
    } catch (error) {
      console.error(`Oathbound: the secret guard could not be set up (${error?.message ?? error}). oathbound-scholar cannot read, grep or glob.`);
      await ctx.tool.hook('execute.before', (event) => {
        if (event.agent !== 'oathbound-scholar' || !['read', 'grep', 'glob'].includes(event.tool)) return;
        throw new Error('Oathbound: file access cannot be checked, so read, grep and glob are not available.');
      });
    }
    await ctx.tool.hook('execute.before', createToolGuard({ agents: policy.agents, binary, directory: ctx.location?.directory }));

    const models = ctx.options?.models ?? {};
    await ctx.agent.transform((editor) => {
      for (const [id, entry] of Object.entries(policy.agents)) {
        // An agent the user already defined under this ID is left untouched.
        if (editor.get(id)?.system) continue;
        const source = readAgent(join(root, 'agents', `${id}.md`));
        const model = models[id] ?? models[entry.tier];
        editor.update(id, (agent) => {
          agent.description = source.description;
          agent.mode = source.mode;
          agent.system = source.system;
          if (model && !agent.model) agent.model = parseModel(model);
          agent.permissions.push(...source.permissions);
        });
      }
    });

    await ctx.skill.transform((editor) => {
      for (const skill of policy.skills) {
        if (editor.get(skill.id)) continue;
        const path = join(root, 'skills', skill.id, 'SKILL.md');
        editor.add({ ...skill, path, content: body(readFileSync(path, 'utf8')) });
      }
    });

    const disposers = [];
    const cleanup = () => {
      for (const dispose of disposers) {
        try {
          dispose();
        } catch (error) {
          console.error(`Oathbound: cleanup failed (${error?.message ?? error}).`);
        }
      }
    };

    // The page tool, the tool filter, the agent rules and routes go last, so that no failure in them can cost the guard, agents or skills.
    try {
      const { createBudget, createPageTool } = await import('./page.js');
      const budget = createBudget();
      const tool = createPageTool({ permission: ctx.permission, budget });
      const controller = new AbortController();
      disposers.push(() => controller.abort());
      forgetDeletedSessions(ctx, budget, controller.signal);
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

    const filter = createToolFilter({ agents: policy.agents, ownTools: ['oathbound_page'] });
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
    const openLog = () => log ??= import('./agent-log.js').then(({ openAgentLog }) => openAgentLog(ctx.options));
    await setupMonitor(ctx, disposers, openLog);
    await setupContextRules(ctx, disposers, openLog);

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
