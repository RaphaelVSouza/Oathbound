'use strict';

// Verify every agent's frontmatter `tools:` only declares tools that exist in its harness registry.
// Prevents runtime executor construction failures such as:
//   unknown component: tool "<name>" not found in registry
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');

// Tools confirmed resolvable in Antigravity's custom-agent component registry.
// Mode-only or undocumented-in-registry tools (e.g. `swarm`, `list_permissions`)
// must NOT be listed here because agy fails executor construction if they appear
// in an agent's frontmatter `tools:`.
const AGY_REGISTRY_TOOLS = new Set([
  'read_file',
  'write_file',
  'edit_file',
  'run_command',
  'manage_task',
  'search_web',
  'define_subagent',
  'invoke_subagent',
  'manage_subagents',
  'send_message',
  'ask_question',
  'ask_permission',
  'update_steps',
  'run_workflow',
  'schedule',
]);

// Known non-registry / mode-only / IDE-only tool names that must never enter agy agent frontmatter.
const AGY_FORBIDDEN_TOOLS = new Set([
  'list_permissions',
  'swarm',
  'create_file',
  'grep_search',
  'find_by_name',
  'view_file',
]);

// Tools documented for Claude Code agents (docs/claude/tools.md + interactive/profile-gated built-ins).
const CLAUDE_REGISTRY_TOOLS = new Set([
  'Agent',
  'AskUserQuestion',
  'Bash',
  'CronCreate',
  'CronDelete',
  'CronList',
  'DesignSync',
  'Edit',
  'EnterPlanMode',
  'EnterWorktree',
  'ExitPlanMode',
  'ExitWorktree',
  'Glob',
  'Grep',
  'ListAgents',
  'McpTaskCheck',
  'Monitor',
  'NotebookEdit',
  'PowerShell',
  'PushNotification',
  'Read',
  'RemoteTrigger',
  'ReportFindings',
  'ScheduleWakeup',
  'SendMessage',
  'Skill',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskStop',
  'TaskUpdate',
  'TodoWrite',
  'ToolSearch',
  'WaitForMcpServers',
  'WebFetch',
  'WebSearch',
  'Workflow',
  'Write',
]);

const CLAUDE_MCP_TOOL_RE = /^mcp__[a-z0-9_-]+__[a-z0-9_-]+$/;

function extractFrontmatter(content) {
  const normalized = content.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  return match ? match[1] : null;
}

// Split a comma-separated list while ignoring commas inside parentheses, e.g. `Agent(a, b), Read`.
function splitTopLevelComma(raw) {
  const items = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      const piece = raw.slice(start, i).trim();
      if (piece) items.push(piece);
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) items.push(tail);
  return items;
}

function parseFrontmatterTools(content) {
  const fm = extractFrontmatter(content);
  if (fm === null) return null;
  const lines = fm.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^tools:[ \t]*(.*)$/);
    if (!match) continue;
    const rest = match[1].trim();
    if (rest.startsWith('[') && rest.endsWith(']')) {
      return splitTopLevelComma(rest.slice(1, -1))
        .map(item => item.replace(/^['"]|['"]$/g, '').trim())
        .filter(Boolean);
    }
    if (rest) {
      return splitTopLevelComma(rest)
        .map(item => item.replace(/^['"]|['"]$/g, '').trim())
        .filter(Boolean);
    }
    const block = [];
    for (let j = i + 1; j < lines.length; j++) {
      const item = lines[j].match(/^[ \t]+-[ \t]+(.+)$/);
      if (!item) break;
      block.push(item[1].trim().replace(/^['"]|['"]$/g, ''));
    }
    return block;
  }
  return null;
}

function findUnknownTools(tools, allowed, extraMatcher = null) {
  const unknown = [];
  const duplicates = [];
  const seen = new Set();
  for (const raw of tools) {
    const base = raw.split('(')[0].trim();
    if (seen.has(base)) duplicates.push(base);
    seen.add(base);
    if (!allowed.has(base) && !(extraMatcher && extraMatcher.test(base))) {
      unknown.push(base);
    }
  }
  return { unknown, duplicates };
}

test('frontmatter tool parser handles inline arrays, block lists, and scoped Claude tools', () => {
  assert.deepEqual(
    parseFrontmatterTools('---\nname: a\ntools: [read_file, run_command]\n---\nbody\n'),
    ['read_file', 'run_command']
  );
  assert.deepEqual(
    parseFrontmatterTools('---\nname: a\ntools:\n  - read_file\n  - "edit_file"\n---\n'),
    ['read_file', 'edit_file']
  );
  assert.deepEqual(
    parseFrontmatterTools('---\nname: a\ntools: Agent(oathbound:scout, oathbound:smith), Read, Bash\n---\n'),
    ['Agent(oathbound:scout, oathbound:smith)', 'Read', 'Bash']
  );
  assert.equal(parseFrontmatterTools('---\nname: breaker\nmodel: flash\n---\n'), null);
  assert.deepEqual(
    findUnknownTools(['read_file', 'list_permissions', 'swarm', 'read_file'], AGY_REGISTRY_TOOLS),
    { unknown: ['list_permissions', 'swarm'], duplicates: ['read_file'] }
  );
});

test('all Antigravity agents declare only tools registered in the AGY component registry', () => {
  const dir = path.join(root, 'agy', 'config', 'agents');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
  assert.ok(!files.includes('oathkeeper.md'), 'unexpected agy/config/agents/oathkeeper.md');

  for (const file of files) {
    const content = fs.readFileSync(path.join(dir, file), 'utf8');
    const tools = parseFrontmatterTools(content);
    if (tools === null) {
      // Only breaker intentionally omits `tools:` so Playwright MCP tools remain accessible.
      assert.equal(file, 'breaker.md', `${file} should explicitly declare tools:`);
      continue;
    }
    assert.ok(tools.length > 0, `agy/config/agents/${file} has empty tools list`);
    for (const tool of tools) {
      assert.ok(
        !AGY_FORBIDDEN_TOOLS.has(tool),
        `agy/config/agents/${file} declares non-registry AGY tool "${tool}"`
      );
    }
    const { unknown, duplicates } = findUnknownTools(tools, AGY_REGISTRY_TOOLS);
    assert.deepEqual(unknown, [], `agy/config/agents/${file} has unknown AGY registry tool(s): ${unknown.join(', ')}`);
    assert.deepEqual(duplicates, [], `agy/config/agents/${file} has duplicate tool(s): ${duplicates.join(', ')}`);
  }
});

test('all Claude Code agents declare only valid Claude built-in or scoped MCP tools', () => {
  const dir = path.join(root, 'claude', 'agents');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
  assert.ok(!files.includes('oathkeeper.md'), 'unexpected claude/agents/oathkeeper.md');

  for (const file of files) {
    const content = fs.readFileSync(path.join(dir, file), 'utf8');
    const tools = parseFrontmatterTools(content);
    assert.ok(Array.isArray(tools) && tools.length > 0, `claude/agents/${file} must declare tools:`);
    const { unknown, duplicates } = findUnknownTools(tools, CLAUDE_REGISTRY_TOOLS, CLAUDE_MCP_TOOL_RE);
    assert.deepEqual(unknown, [], `claude/agents/${file} has unknown Claude tool(s): ${unknown.join(', ')}`);
    assert.deepEqual(duplicates, [], `claude/agents/${file} has duplicate tool(s): ${duplicates.join(', ')}`);
  }
});
