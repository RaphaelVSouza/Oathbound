'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TOOL_MAP = {
  Read: ['read'],
  Grep: ['grep'],
  Glob: ['glob'],
  Bash: ['shell'],
  PowerShell: ['shell'],
  Edit: ['edit', 'patch'],
  Write: ['write', 'patch'],
  // OpenCode has no page reader; the plugin's own tool stands in for it.
  WebFetch: ['oathbound_page'],
  WebSearch: ['websearch'],
  Skill: ['skill'],
  // Claude's deferred-tool loader has no OpenCode counterpart.
  ToolSearch: [],
};

// Only deny rules are emitted: an allow rule would be appended after the user's own and override them.
const DENIABLE_ACTIONS = ['read', 'glob', 'grep', 'edit', 'shell', 'webfetch', 'websearch', 'skill', 'subagent', 'execute', 'question', 'generate_image'];

// Tools OpenCode adds that no role uses. The plugin also removes them per request, since a user allow rule
// overrides these.
const UNUSED_TOOLS = ['automation_*', 'opencode_*', 'machine_*', 'browser', 'browser_*', 'classify', 'cancel', 'cd', 'handoff', 'todowrite', 'generate_video'];

// Every tool the plugin option `tools` must not give a role: it is for MCP tools only. The build writes the list into
// each policy, because the built plugin cannot load this file. `bash` is another name of `shell`.
const RESERVED_TOOLS = [...new Set([...Object.values(TOOL_MAP).flat(), ...DENIABLE_ACTIONS, ...UNUSED_TOOLS, 'bash'])];

// How the prompt explains each tool, keyed by a tool of the role. OpenCode sends the full schemas itself,
// so this only covers the names used in the Claude text and the arguments that matter most.
const TOOL_NOTES = {
  read: 'Read is `read` (path, offset, limit)',
  grep: 'Grep is `grep` (pattern, path, include; returns line numbers)',
  glob: 'Glob is `glob` (pattern, path)',
  shell: 'Bash and PowerShell are `shell`',
  edit: 'Edit is `edit`, or `patch` when that is the one offered',
  write: 'Write is `write`',
  oathbound_page: 'WebFetch is `oathbound_page` (url, find, section)',
  websearch: 'WebSearch is `websearch`',
  skill: 'Skill is `skill`',
};

const ABSENT_NOTES = { shell: 'shell', edit: 'file editing', oathbound_page: 'page fetching', websearch: 'web search', skill: 'skill loading' };

// Roles whose reads the native guard limits (`evaluate_plugin_agent_guard` in native/oathbound-hook/src/main.rs).
const READ_LIMITED = ['assayer', 'scout', 'sentinel', 'witness'];

function hostNote(tools, role) {
  const notes = Object.keys(TOOL_NOTES).filter((tool) => tools.includes(tool)).map((tool) => TOOL_NOTES[tool]);
  if (tools.some((tool) => tool.startsWith('playwright_browser_'))) notes.push('each browser_* tool is `playwright_browser_*`');
  const absent = Object.keys(ABSENT_NOTES).filter((tool) => !tools.includes(tool)).map((tool) => ABSENT_NOTES[tool]);
  return [
    `Host: OpenCode. Your tools, by the Claude Code names used below: ${notes.join('; ')}.`,
    `Not available to this role: ${[...absent, 'subagents'].join(', ')}. Other tools are refused.`,
    // Without this up front, roles spend calls on refused reads.
    ...(READ_LIMITED.includes(role) && tools.includes('read') ? ['Every `read` call must pass a limit of at most 150 lines; page longer files with an offset.'] : []),
    // The plugin drops these matches without a word at run time, so the role has to know beforehand.
    ...(tools.includes('grep') ? ['`grep` never shows matches from credential files (.env, keys, tfstate, appsettings.<environment>.json and similar) or .git, so an empty result there proves nothing.'] : []),
    ...(tools.includes('shell') ? ['RTK output filtering is only present if the user installed it.'] : []),
  ].join(' ');
}

// For roles that edit or run long: the plugin's context notice asks for this.
const HANDOFF = [
  '## Handoff',
  '',
  'When you receive an Oathbound context notice: if you are nearly done, finish. Otherwise complete only the current item and stop. Put this above your usual report, and use STATUS `PARTIAL` where the report has one:',
  '',
  '`HANDOFF`, then done (with evidence), remaining, failed approaches, checks run since the last edit, and changed files.',
];

// Role settings that apply to OpenCode only. `replace` entries must match the Claude agent body exactly.
// `confined` makes the plugin keep `read`, `grep` and `glob` inside the open project and off secret files.
const ROLE_TEXT = {
  scholar: {
    confined: true,
    // A second layer only: a user's allow rule overrides it, and the plugin enforces the boundary itself.
    deny: ['external_directory'],
    replace: [
      [
        '- `WebFetch` may require interactive or profile availability; if unavailable or rejected, fall back to `WebSearch` and report the gap in `GAPS`.',
        '- If `oathbound_page` is unavailable or refuses a page, fall back to `WebSearch` and report the gap in `GAPS`.',
      ],
    ],
    append: [
      '## OpenCode research path',
      '',
      '- Cheapest first: the installed library code and types (`grep`, `read`), then `websearch`, then one section of a page (`oathbound_page` with `find` or `section`).',
      '- Find the official source through the package registry (`https://registry.npmjs.org/<name>/<version>`, `https://pypi.org/pypi/<name>/<version>/json`), matching the version asked.',
      '- Never put project code, project names or paths in a search or a URL.',
      '- `read`, `grep` and `glob` only reach files inside the open project. A session gets a limited number of page calls: when told the limit is reached, answer with what you have.',
      '- When no official source was found, say so in `GAPS`.',
    ],
  },
  smith: { replace: [], append: HANDOFF },
  scribe: { replace: [], append: HANDOFF },
  breaker: { confined: true, replace: [], append: HANDOFF },
  sentinel: { replace: [], append: HANDOFF },
  witness: { replace: [], append: HANDOFF },
  assayer: {
    replace: [],
    append: [
      '## External APIs',
      '',
      '- Check the installed library code and types first.',
      '- If a finding still depends on external API behaviour, mark it unconfirmed and add one line before `totals:`: `VERIFY: <library> <version>: <question>`, without project code or names.',
      '',
      ...HANDOFF,
    ],
  },
};

/** Parses the frontmatter subset used by claude/agents and SKILL.md files: scalars, `>-` blocks and lists. */
function parseMarkdown(raw, file) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw.replace(/\r\n/g, '\n'));
  if (!match) throw new Error(`Missing frontmatter: ${file}`);
  const fields = {};
  let key;
  for (const line of match[1].split('\n')) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (pair) {
      key = pair[1];
      fields[key] = /^[>|][-+]?$/.test(pair[2]) ? '' : pair[2].replace(/^(["'])(.*)\1$/, '$2');
    } else if (key && line.trim()) {
      fields[key] = `${fields[key]} ${line.trim()}`.trim();
    }
  }
  return { fields, body: match[2].trim() };
}

function mapTool(name, file) {
  if (name.startsWith('mcp__')) return [name.slice('mcp__'.length).replace('__', '_')];
  if (!Object.hasOwn(TOOL_MAP, name)) throw new Error(`No OpenCode mapping for tool "${name}" in ${file}`);
  return TOOL_MAP[name];
}

// OpenCode has no frontmatter preload and read-only roles are denied the `skill` tool, so the skill text goes into the prompt.
function inlineSkills(list, file, skillsDir) {
  return list.replace(/[[\]"']/g, '').split(/,|(?:^|\s)-\s+/).map((name) => name.trim()).filter(Boolean).flatMap((name) => {
    const override = path.join(skillsDir, name, 'SKILL.opencode.md');
    const source = fs.existsSync(override) ? override : path.join(skillsDir, name, 'SKILL.md');
    if (!fs.existsSync(source)) throw new Error(`Preloaded skill "${name}" not found in ${skillsDir} for ${file}`);
    return [
      '',
      `## Preloaded skill: ${name}`,
      '',
      `Relative links below point into the \`${name}\` skill directory of the Oathbound plugin.`,
      '',
      parseMarkdown(fs.readFileSync(source, 'utf8'), source).body,
    ];
  });
}

/**
 * Converts one Claude agent file to OpenCode.
 *
 * @param {string} raw Claude agent Markdown.
 * @param {string} file Name used in errors.
 * @param {string} [skillsDir] Source of the skills named in the agent's `skills` list, inlined into the prompt.
 * @returns {{id: string, markdown: string, policy: {guardType: string, tier: string, tools: string[], reservedTools: string[],
 *   confined?: true, failClosed?: true}}} `failClosed`: shell calls are refused when the native guard cannot check them.
 * @throws {Error} When frontmatter is missing, lists a tool without a mapping or a skill that does not exist.
 */
function convertAgent(raw, file, skillsDir = path.join(__dirname, '..', 'skills')) {
  const { fields, body } = parseMarkdown(raw, file);
  if (!fields.name || !fields.description || !fields.tools) throw new Error(`Agent needs name, description and tools: ${file}`);
  const tools = [...new Set(fields.tools.split(',').map((tool) => tool.trim()).filter(Boolean).flatMap((tool) => mapTool(tool, file)))];
  // The page tool is registered under the `webfetch` permission.
  const granted = new Set(tools.map((tool) => ({ write: 'edit', patch: 'edit', oathbound_page: 'webfetch' })[tool] ?? tool));
  const role = ROLE_TEXT[fields.name] ?? { replace: [], append: [] };
  const permissions = [...DENIABLE_ACTIONS.filter((action) => !granted.has(action)), ...UNUSED_TOOLS, ...(role.deny ?? [])]
    .map((action) => ({ action, resource: '*', effect: 'deny' }));
  // OpenCode's grep has no `-n` option: it always returns line numbers.
  let text = body.replaceAll('mcp__playwright__', 'playwright_').replaceAll('`Grep -n`', '`Grep`');
  for (const [from, to] of role.replace) {
    if (!text.includes(from)) throw new Error(`OpenCode role text no longer matches ${file}`);
    text = text.replace(from, () => to);
  }
  if (tools.includes('oathbound_page')) text = text.replaceAll('WebFetch', 'oathbound_page');
  const markdown = [
    '---',
    `description: ${JSON.stringify(fields.description)}`,
    'mode: subagent',
    `permissions: ${JSON.stringify(permissions)}`,
    '---',
    '',
    hostNote(tools, fields.name),
    '',
    text,
    ...(role.append.length ? ['', ...role.append] : []),
    ...inlineSkills(fields.skills || '', file, skillsDir),
    '',
  ].join('\n');
  // The guard is what keeps the shell of a role without file editing from changing anything.
  const failClosed = tools.includes('shell') && !['edit', 'write', 'patch'].some((tool) => tools.includes(tool));
  const policy = {
    guardType: `oathbound:${fields.name}`,
    tier: fields.model,
    tools,
    reservedTools: RESERVED_TOOLS,
    ...(role.confined ? { confined: true } : {}),
    ...(failClosed ? { failClosed: true } : {}),
  };
  return { id: `oathbound-${fields.name}`, markdown, policy };
}

/** Lists the skills in a built package as OpenCode `Skill.Info` metadata (without path and content). */
function describeSkills(skillsDir) {
  return fs.readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(skillsDir, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort()
    .map((id) => {
      const { fields } = parseMarkdown(fs.readFileSync(path.join(skillsDir, id, 'SKILL.md'), 'utf8'), `${id}/SKILL.md`);
      return {
        id,
        name: fields.name || id,
        ...(fields.description ? { description: fields.description } : {}),
        ...(fields['disable-model-invocation'] === 'true' ? { autoinvoke: false } : {}),
      };
    });
}

module.exports = { convertAgent, describeSkills, parseMarkdown };
