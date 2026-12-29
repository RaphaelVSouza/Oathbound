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
  WebFetch: ['webfetch'],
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

const HOST_NOTE = [
  'Host: OpenCode. Read the Claude Code tool names below as follows: Read is `read` (path, offset, limit), Grep is `grep`, Glob is `glob`,',
  'Bash and PowerShell are `shell`, Edit is `edit`, Write is `write`, WebFetch is `webfetch`, WebSearch is `websearch`, Skill is `skill`.',
  'Tools outside this role are refused. RTK output filtering is only present if the user installed it.',
].join(' ');

// Role rules that apply to OpenCode only.
const ROLE_TEXT = {
  scholar: {
    // A second layer only: a user's allow rule overrides it, and the plugin enforces the boundary itself.
    deny: ['external_directory'],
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
 * @returns {{id: string, markdown: string, policy: {guardType: string, tier: string, tools: string[]}}}
 * @throws {Error} When frontmatter is missing, lists a tool without a mapping or a skill that does not exist.
 */
function convertAgent(raw, file, skillsDir = path.join(__dirname, '..', 'skills')) {
  const { fields, body } = parseMarkdown(raw, file);
  if (!fields.name || !fields.description || !fields.tools) throw new Error(`Agent needs name, description and tools: ${file}`);
  const tools = [...new Set(fields.tools.split(',').map((tool) => tool.trim()).filter(Boolean).flatMap((tool) => mapTool(tool, file)))];
  const granted = new Set(tools.map((tool) => ({ write: 'edit', patch: 'edit' })[tool] ?? tool));
  const role = ROLE_TEXT[fields.name] ?? {};
  const permissions = [...DENIABLE_ACTIONS.filter((action) => !granted.has(action)), ...UNUSED_TOOLS, ...(role.deny ?? [])]
    .map((action) => ({ action, resource: '*', effect: 'deny' }));
  const markdown = [
    '---',
    `description: ${JSON.stringify(fields.description)}`,
    'mode: subagent',
    `permissions: ${JSON.stringify(permissions)}`,
    '---',
    '',
    HOST_NOTE,
    '',
    body.replaceAll('mcp__playwright__', 'playwright_'),
    ...inlineSkills(fields.skills || '', file, skillsDir),
    '',
  ].join('\n');
  return { id: `oathbound-${fields.name}`, markdown, policy: { guardType: `oathbound:${fields.name}`, tier: fields.model, tools } };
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
