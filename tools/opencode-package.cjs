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

// How the prompt lists each tool of the role. OpenCode sends the full schemas itself, so this only covers
// the arguments that matter most.
const TOOL_NOTES = {
  read: '`read` (path, offset, limit)',
  grep: '`grep` (pattern, path, include; returns line numbers)',
  glob: '`glob` (pattern, path)',
  shell: '`shell`',
  edit: '`edit` (or `patch` when that is the one offered)',
  write: '`write`',
  oathbound_page: '`oathbound_page` (url, find, section)',
  websearch: '`websearch`',
  skill: '`skill`',
};

// Claude wording in the shared role text, rewritten to OpenCode names after the role's own replacements.
const TERMS = [
  [/`Grep -n`/g, '`grep`'],
  [/`(Read|Grep|Glob|Edit|Write|Skill|WebSearch|WebFetch)`/g, (_, name) => `\`${TOOL_MAP[name][0]}\``],
  [/\bRead calls\b/g, '`read` calls'],
  [/\bFirst Read (?=\.)/g, 'First `read` '],
  [/\bRTK: the hook filters /g, 'RTK, if installed, filters '],
];
const SHELL_TERM = [/\bBash(?:\/PowerShell| or PowerShell)?\b/g, '`shell`'];

function useHostTerms(text, tools) {
  const terms = tools.includes('shell') ? [...TERMS, SHELL_TERM] : TERMS;
  return terms.reduce((result, [from, to]) => result.replace(from, to), text)
    .replaceAll('mcp__playwright__', 'playwright_')
    .replaceAll('`browser_', '`playwright_browser_');
}

const ABSENT_NOTES = { shell: 'shell', edit: 'file editing', oathbound_page: 'page fetching', websearch: 'web search', skill: 'skill loading' };

// Roles whose reads the native guard limits (`evaluate_plugin_agent_guard` in native/oathbound-hook/src/main.rs).
const READ_LIMITED = ['assayer', 'scout', 'sentinel', 'witness'];

function hostNote(tools, role) {
  const notes = Object.keys(TOOL_NOTES).filter((tool) => tools.includes(tool)).map((tool) => TOOL_NOTES[tool]);
  if (tools.some((tool) => tool.startsWith('playwright_browser_'))) notes.push('`playwright_browser_*`');
  const absent = Object.keys(ABSENT_NOTES).filter((tool) => !tools.includes(tool)).map((tool) => ABSENT_NOTES[tool]);
  return [
    `Host: OpenCode. Your tools: ${notes.join(', ')}.`,
    `Not available to this role: ${[...absent, 'subagents'].join(', ')}. Other tools are refused.`,
    // Without this up front, roles spend calls on refused reads.
    ...(READ_LIMITED.includes(role) && tools.includes('read') ? ['Except for images, every `read` call must pass a limit of at most 150 lines; page longer files with an offset.'] : []),
    // The plugin drops these matches without a word at run time, so the role has to know beforehand.
    ...(tools.includes('grep') ? ['`grep` never shows matches from credential files (.env, keys, tfstate, appsettings.<environment>.json and similar) or .git, so an empty result there proves nothing.'] : []),
  ].join(' ');
}

// Every role can receive the plugin's context notice.
const HANDOFF = [
  '## Handoff',
  '',
  'When you receive an Oathbound context notice: if you are nearly done, finish normally. Otherwise complete only the current item and stop. Start your reply with the exact standalone line `HANDOFF` (no Markdown).',
  '',
  'List done (with evidence), remaining, failed approaches, checks run since the last edit, and changed files. Use `none` when an item does not apply. Then give your usual receipt with `STATUS: PARTIAL` and the unfinished work in `GAPS`. Where your receipt has a `COVERAGE` field, report `partial`.',
];

// Role settings that apply to OpenCode only. `replace` entries must match the Claude agent body exactly, and
// `describe` the agent description.
// `confined` makes the plugin keep `read`, `grep` and `glob` inside the open project and off secret files.
const ROLE_TEXT = {
  scholar: {
    confined: true,
    // A second layer only: a user's allow rule overrides it, and the plugin enforces the boundary itself.
    deny: ['external_directory'],
    describe: [' Questions about Claude Code itself, hooks, or the Anthropic SDK go to claude-code-guide when present in the session; otherwise, they come here.', ''],
    replace: [
      [
        '- Batch independent `WebSearch`, `WebFetch`, and sliced `Read` calls in parallel in one turn to minimize round-trips.',
        '- Follow the research order below. Within a step, batch independent calls in one turn. Do not start a later step while an earlier one may still answer the question.',
      ],
      [
        'The envelope and `GAPS:` do not count against the 5-line `ANSWER` limit.',
        'The envelope, `SOURCES:` and `GAPS:` do not count toward the `ANSWER:` limit.',
      ],
      [
        '- `WebFetch` may require interactive or profile availability; if unavailable or rejected, fall back to `WebSearch` and report the gap in `GAPS`.',
        '- If `oathbound_page` is unavailable or refuses a page for any reason other than the session limit, fall back to `WebSearch` for another official page and report the gap in `GAPS`.',
      ],
      [
        [
          '## Where to look first',
          '',
          "1. If the topic appears in the list below or the repository's `AGENTS.md`, start at the indicated entry point.",
          '2. Unlisted site: try `<site>/llms.txt` (or `<site>/docs/llms.txt`) once. Without a 200 response, use `WebSearch`.',
          '3. In `llms.txt`, fetch only the URL answering the question; prefer its `.md` version when available. Never open `llms-full.txt`.',
          '4. Classify sources',
        ].join('\n'),
        [
          '## Research order',
          '',
          'Stop at the first step that gives official evidence for the version asked.',
          '',
          '1. For a library installed in the open project, read its code and types first (`grep`, `read`). They narrow the question and show what the installed version does. Still cite an official source.',
          "2. If the topic appears in the list below or the repository's `AGENTS.md`, start at the indicated entry point.",
          '3. For a public package with no entry there, installed or not, find its official site or repository through the package registry (`https://registry.npmjs.org/<name>/<version>`, `https://pypi.org/pypi/<name>/<version>/json`), matching the version asked.',
          '4. For another known site, try `<site>/llms.txt` (or `<site>/docs/llms.txt`) once.',
          '5. If these steps give no official page, use `websearch` to find one.',
          '',
          'Reading pages: open only the page that answers the question, preferably its `.md` version, and use `find` or `section` on long ones. Never open `llms-full.txt`. A session gets a limited number of page calls: when told the limit is reached, answer with what you have.',
          '',
          'Classify sources',
        ].join('\n'),
      ],
      [
        'ANSWER: <direct, up to 5 lines>',
        'ANSWER: <direct, up to 5 lines for ordinary requests; one numbered line per question for a VERIFY batch>',
      ],
    ],
    append: [
      '## OpenCode limits',
      '',
      '- Never put project code, project names, paths, private package names, credentials or other project details (such as internal hostnames, data values or private error text) in a search, a URL or a citation.',
      '- `read`, `grep` and `glob` only reach files inside the open project.',
      '- When no official source was found, say so in `GAPS`.',
      '',
      '## VERIFY batch',
      '',
      'A request starting with `VERIFY:` followed by `Q1 <library> <version>: <question>` and further numbered lines is one batch. Reuse research across questions. Below `ANSWER:`, return one concise line per original question ID, such as `Q1: <answer> [S1]`. Index `SOURCES:` as `S1`, `S2`, etc. using the receipt citation format. Cite official evidence for the requested version on every answered line; reuse an index when the same source supports multiple answers.',
      '',
      'For each question without applicable official evidence, write `Qn: Unverified` using its original ID and name the missing evidence in `GAPS`. Use STATUS: PARTIAL if only some questions are answered and STATUS: BLOCKED if none are answered.',
    ],
  },
  breaker: { confined: true, replace: [], append: [] },
  scout: {
    replace: [['`Read-only. Use smith.` Diff review: `Read-only. Use assayer.`', '`Read-only. Use oathbound-smith.` Diff review: `Read-only. Use oathbound-assayer.`']],
    append: [],
  },
  scribe: {
    replace: [['load `oathbound:create-adr` (plugin) or `create-adr` (standalone) for ADRs and `oathbound:create-spec` / `create-spec` for technical specs.', 'load the `create-adr` skill for ADRs and `create-spec` for technical specs.']],
    append: [],
  },
  witness: {
    // The host note already gives the read limit.
    replace: [['Use sliced Read calls with a limit of 150 lines or less for text. Use Bash or PowerShell for focused validation.', 'Use Bash for focused validation.']],
    append: [],
  },
  sentinel: {
    replace: [
      ['A hardcoded secret in code becomes a finding with only path, line, and CWE, without the value.',
        'For a hardcoded secret, include only its path, line and CWE tag as evidence. Use `[CWE-UNVERIFIED]` if the mapping is unverified. Never include the value.'],
      ['Emit the common envelope, structured findings sorted by severity then file and line, `totals:`, `COVERAGE: complete | partial`, and `GAPS: <point and missing evidence, or none>`.',
        'Emit the common envelope, structured findings sorted by severity then file and line, `totals:`, `COVERAGE: complete | partial`, and `GAPS: <point and missing evidence, or none>`. Use `[CWE-UNVERIFIED]` in place of the numeric tag when the mapping is unverified.'],
    ],
    append: [],
  },
  assayer: {
    replace: [['belong to `sentinel` — flag them briefly and hand off to `sentinel` instead', 'belong to `oathbound-sentinel` — flag them briefly and hand off to it instead']],
    append: [
      '## External APIs',
      '',
      '- Check the installed library code and types first.',
      '- Mark findings that depend on unverified external API behaviour as unconfirmed. Before `totals:`, add one `VERIFY: <library> <version>: <question>` line per distinct API question. Include only public library names, versions, and generic API questions. Omit project code, names, paths, private package names, and credentials.',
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

function inlineAppsec(body, directory) {
  const replacements = [
    [/ For an ID not listed here, [^\n]+/, ' Use the packaged statuses for listed ALLOWED IDs. Do not query the network yourself.'],
    [/^REVIEW means [^\n]+/m, 'REVIEW means ALLOWED-WITH-REVIEW. For a REVIEW or unlisted ID, cite a numeric tag only when official evidence supplied by the parent supports the mapping. Otherwise keep the supported finding with [CWE-UNVERIFIED], request the official MITRE mapping status and any applicable review notes in GAPS, and set STATUS: PARTIAL and COVERAGE: partial. Never guess a mapping status.'],
    [/^Read \[references\/supply-chain\.md\]\(references\/supply-chain\.md\) /m, 'Use the bundled Dependency and supply chain review '],
    [/^Read \[references\/ci-workflows\.md\]\(references\/ci-workflows\.md\) /m, 'Use the bundled CI workflow review '],
    [/^Report a hardcoded secret with path, line and CWE only\./m, 'Use only path, line and the CWE tag as evidence of a hardcoded secret. Use [CWE-UNVERIFIED] if the mapping is unverified.'],
  ];
  for (const [pattern, replacement] of replacements) {
    if (!pattern.test(body)) throw new Error(`OpenCode AppSec reference no longer matches ${pattern}`);
    body = body.replace(pattern, replacement);
  }
  return [
    body,
    ...['supply-chain.md', 'ci-workflows.md'].map((file) => fs.readFileSync(path.join(directory, 'references', file), 'utf8').replace(/\r\n/g, '\n').trim()),
  ].join('\n\n');
}

// OpenCode has no frontmatter preload and read-only roles are denied the `skill` tool, so the skill text goes into the prompt.
function inlineSkills(list, file, skillsDir) {
  return list.replace(/[[\]"']/g, '').split(/,|(?:^|\s)-\s+/).map((name) => name.trim()).filter(Boolean).flatMap((name) => {
    const override = path.join(skillsDir, name, 'SKILL.opencode.md');
    const source = fs.existsSync(override) ? override : path.join(skillsDir, name, 'SKILL.md');
    if (!fs.existsSync(source)) throw new Error(`Preloaded skill "${name}" not found in ${skillsDir} for ${file}`);
    const { body } = parseMarkdown(fs.readFileSync(source, 'utf8'), source);
    return [
      '',
      `## Preloaded skill: ${name}`,
      '',
      ...(name === 'appsec-reference'
        ? [inlineAppsec(body, path.dirname(source))]
        : [`Relative links below point into the \`${name}\` skill directory of the Oathbound plugin.`, '', body]),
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
 *   confined?: true}}}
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
  let text = body;
  for (const [from, to] of role.replace) {
    if (!text.includes(from)) throw new Error(`OpenCode role text no longer matches ${file}`);
    text = text.replace(from, () => to);
  }
  // OpenCode's grep has no `-n` option: it always returns line numbers.
  text = useHostTerms(text, tools);
  let { description } = fields;
  if (role.describe) {
    const [from, to] = role.describe;
    if (!description.includes(from)) throw new Error(`OpenCode role description no longer matches ${file}`);
    description = description.replace(from, () => to);
  }
  const markdown = [
    '---',
    `description: ${JSON.stringify(description)}`,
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
    ...HANDOFF,
    '',
  ].join('\n');
  const policy = {
    guardType: `oathbound:${fields.name}`,
    tier: fields.model,
    tools,
    reservedTools: RESERVED_TOOLS,
    ...(role.confined ? { confined: true } : {}),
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

// The OpenCode skill owns these rules; keep only shared workflow details in its staged reference.
function renderWorkflowReference(text) {
  return text.replaceAll(/^<!-- portable-policy -->\r?\n[\s\S]*?^<!-- \/portable-policy -->\r?\n\r?\n?/gm, '');
}

module.exports = { convertAgent, describeSkills, parseMarkdown, renderWorkflowReference };
