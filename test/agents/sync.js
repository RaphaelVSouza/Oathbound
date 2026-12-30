#!/usr/bin/env node
'use strict';
// Synchronize common rules across agent copies (Claude, Codex, agy).
//   node test/agents/sync.js             check; exit 1 on divergence
//   node test/agents/sync.js --apply   append missing rules (Codex and agy)
// Canonical source: common-rules.json. Uses no quota.
// Variables: CLAUDE_AGENTS_DIR, CODEX_AGENTS_DIR, GEMINI_AGENTS_DIR.
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = os.homedir();

const norm = (s) => s.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();

function load(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function resolveRule(r, cli) {
  return typeof r === 'string' ? r : (r?.[cli] ?? r?.default ?? null);
}

// Return the list of issues in an agent copy.
function check(text, agent, cfg, cli) {
  const n = norm(text);
  const out = [];
  for (const r of cfg.rules[agent] || []) {
    const rule = resolveRule(r, cli);
    if (!rule) continue;
    if (!n.includes(norm(rule))) out.push({ type: 'missing', detail: rule.split(':')[0] });
  }
  for (const p of cfg.forbidden || []) {
    if (text.includes(p)) out.push({ type: 'forbidden', detail: p });
  }
  return out;
}

// Append a rule: before "Receipt:" if present, otherwise at the end of instructions.
function insert(text, ext, rule) {
  const line = `- ${rule}`;
  const rec = text.search(/^Receipt:/m);
  if (rec >= 0) return text.slice(0, rec).replace(/\s*$/, '\n') + line + '\n\n' + text.slice(rec);
  if (ext === '.md') return text.replace(/\s*$/, '\n') + '\n' + line + '\n';
  const m = text.indexOf('developer_instructions = """');
  if (m >= 0) {
    const end = text.lastIndexOf('"""');
    return text.slice(0, end).replace(/\s*$/, '\n') + '\n' + line + '\n' + text.slice(end);
  }
  // Single-line string with escaped \n: insert before the final quote on the line.
  const re = /^(developer_instructions = ".*)"([ \t]*)$/m;
  if (re.test(text)) return text.replace(re, (_, a, b) => `${a}\\n\\n${line}"${b}`);
  throw new Error('unrecognized agent format');
}

function run({ apply = false, cfgPath = path.join(__dirname, 'common-rules.json'), dirs } = {}) {
  const cfg = load(cfgPath);
  const report = [];
  const clis = {
    claude: { dir: dirs?.claude || process.env.CLAUDE_AGENTS_DIR || path.join(__dirname, '..', '..', 'claude', 'agents'), ext: '.md', applies: false },
    codex: { dir: dirs?.codex || process.env.CODEX_AGENTS_DIR || path.join(__dirname, '..', '..', 'codex', 'agents'), ext: '.toml', applies: true },
    gemini: { dir: dirs?.gemini || process.env.GEMINI_AGENTS_DIR || path.join(__dirname, '..', '..', 'agy', 'config', 'agents'), ext: '.md', applies: true },
  };
  for (const [cli, c] of Object.entries(clis)) {
    for (const agent of Object.keys(cfg.rules)) {
      const name = cfg.map?.[cli]?.[agent] ?? cfg.names?.[cli]?.[agent] ?? agent;
      const file = path.join(c.dir, name + c.ext);
      if (!fs.existsSync(file)) { report.push({ cli, agent, type: 'absent', detail: file }); continue; }
      let text = fs.readFileSync(file, 'utf8');
      let issues = check(text, agent, cfg, cli);
      if (apply && c.applies) {
        for (const p of issues.filter((x) => x.type === 'missing')) {
          const rule = cfg.rules[agent].map((r) => resolveRule(r, cli)).find((r) => r && r.split(':')[0] === p.detail);
          if (rule) text = insert(text, c.ext, rule);
        }
        fs.writeFileSync(file, text, 'utf8');
        issues = check(text, agent, cfg, cli);
      }
      for (const p of issues) report.push({ cli, agent, ...p });
    }
  }
  return report;
}

module.exports = { norm, resolveRule, check, insert, run };

if (require.main === module) {
  const report = run({ apply: process.argv.includes('--apply') });
  for (const r of report) console.log(`${r.cli}/${r.agent}: ${r.type} ${r.detail}`);
  console.log(report.length ? `${report.length} divergence(s)` : 'ok synchronization');
  process.exit(report.length ? 1 : 0);
}
