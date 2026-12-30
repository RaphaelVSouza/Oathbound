#!/usr/bin/env node
// UserPromptSubmit hook: suggests at most one skill per prompt, using Jev (TypeSafe).
// ADR 0001 prototype (docs/adr/0001-skill-suggestion-with-jev.md): NOT registered in settings.json.
// One request: `Choice` selects a skill; `Noul` decides whether any skill applies.
// `subagent` mode (ADR 0002, step 2): `SKILL_SUGGEST_MODE=subagent` replaces the request with a `Choice` among
// subagents (agents/*.md + built-ins) and `inline`, plus one `Noul` per subagent. Never both modes in one request.
// Fails silently without stdout: missing keys, no network, timeouts, or invalid responses do not block the prompt.
// Prompt text goes to the external service after secret redaction; the log does not store the prompt.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redact } = require('./redact.js');

const ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
const MODEL = 'jev-1.14.0'; // pinned version: measurements apply only to this version
const TIMEOUT_MS = 4000;
const MAX_PROMPT = 2000;
const MIN_PROMPT = 15;
const MAX_DESC = 300;
const MAX_STDIN = 1024 * 1024;
// Constants from the `skill_suggestion` cookbook, not yet calibrated on this dataset (ADR 0001, acceptance criterion).
const ACTION_THRESHOLD = 0.3;
const NAMING_THRESHOLD = 0.5;
const CONFIDENCE_THRESHOLD = 0.5;
// Not calibrated on this dataset: initial values, to calibrate in ADR 0002 step 3.
const SUB_PROB_THRESHOLD = 0.5; // probability of the selected `Choice` option (recommended by confidence.md, not `confidence`)
// Selected `Noul` bands: >= HIGH suggests, <= LOW stays silent, middle stays silent and records `band: 'middle'`.
const SUB_NOUL_HIGH = 0.7;
const SUB_NOUL_LOW = 0.3;
const INLINE_OPTION = 'inline';
const INLINE_DESCRIPTION = 'Resolve in the main thread, without delegation: known answer or trivial edit to 1 file.';
// Pairs Jev confused in the ADR 0002 measurement; each Noul's `does_not` points to its pair.
const CONFUSED_PAIRS = {
  smith: 'general-purpose',
  'general-purpose': 'smith',
  scholar: 'claude-code-guide',
  'claude-code-guide': 'scholar',
  assayer: 'sentinel',
  sentinel: 'assayer',
  scout: 'Explore',
  Explore: 'scout',
};
const BUILTIN_SUBAGENTS = {
  Explore: 'Fast code exploration agent: find files by pattern, search keywords, and answer codebase questions.',
  Plan: 'Software architect: designs the implementation plan, identifies critical files, and compares trade-offs.',
  'general-purpose': 'General agent for researching complex questions, searching code, and executing multi-step tasks.',
  'claude-code-guide': 'Answers questions about Claude Code (CLI, hooks, MCP, settings), the Agent SDK, and the Anthropic API.',
  'statusline-setup': 'Configures the Claude Code status line for the user.',
};

const claudeRoot = () => process.env.SKILL_SUGGEST_HOME || path.join(os.homedir(), '.claude');

function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const name = /^name:\s*(.+)$/m.exec(m[1]);
  const desc = /^description:\s*(>-?|\|-?)?\s*([\s\S]*?)(?=^\S|$(?![\s\S]))/m.exec(m[1]);
  if (!name || !desc) return null;
  const description = desc[2].split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(' ').replace(/^["']|["']$/g, '');
  return { name: name[1].trim().replace(/^["']|["']$/g, ''), description };
}

function compareVersions(a, b) {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

// Local skills (`skills/<name>/SKILL.md`) and plugin skills (`plugins/cache/<mkt>/<plugin>/<version>/skills/...`).
// Only the latest version of each plugin. Ignores `_disabled`.
function loadCatalog(root = claudeRoot()) {
  const found = new Map();
  const read = (file, prefix) => {
    try {
      const fm = frontmatter(fs.readFileSync(file, 'utf8'));
      if (!fm) return;
      const name = prefix ? `${prefix}:${fm.name.replace(/^.*:/, '')}` : fm.name;
      found.set(name, fm.description.slice(0, MAX_DESC));
    } catch { /* unreadable file: skip */ }
  };
  const listDirs = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };

  for (const s of listDirs(path.join(root, 'skills'))) {
    if (s.startsWith('_')) continue;
    read(path.join(root, 'skills', s, 'SKILL.md'), '');
  }
  const cache = path.join(root, 'plugins', 'cache');
  for (const mkt of listDirs(cache)) {
    for (const plugin of listDirs(path.join(cache, mkt))) {
      const versions = listDirs(path.join(cache, mkt, plugin)).sort(compareVersions);
      const v = versions[versions.length - 1];
      if (!v) continue;
      const base = path.join(cache, mkt, plugin, v, 'skills');
      for (const s of listDirs(base)) read(path.join(base, s, 'SKILL.md'), plugin);
    }
  }
  return found;
}

// Shuffles deterministically per prompt: controls `Choice` first-option bias.
function shuffle(names, seed) {
  const h = crypto.createHash('sha256').update(seed).digest();
  const list = names.slice();
  for (let i = list.length - 1; i > 0; i--) {
    const j = h[i % h.length] % (i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function buildQuestions(catalog, prompt, target = 'skill') {
  const criteria = {};
  for (const name of shuffle([...catalog.keys()], prompt)) criteria[name] = catalog.get(name);
  return {
    skill: {
      type: 'choice',
      instructions: `Which ${target} in the catalog does exactly what the user request requires? Choose the closest match, even if none fits.`,
      criteria,
    },
    action: {
      type: 'noul',
      instructions: 'Does the request require an action (on files, accounts, services, browser) or a documented procedure, rather than just a text answer?',
    },
    naming: {
      type: 'noul',
      instructions: 'Does the request name a specific tool, format, model, or method (for example a skill, plugin, file type, or slash command)?',
    },
  };
}

async function callJev(state, questions, key, fetchImpl = fetch) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, model: MODEL, questions }),
      signal: ctl.signal,
    });
    if (!r.ok) return null;
    return await r.json();
  } finally { clearTimeout(timer); }
}

// Returns { skill, confidence, action, naming } or null. Suggests only if a skill is wanted
// (action or naming above threshold) and selection confidence passes the threshold.
function decide(response, catalog) {
  const r = response && response.answers;
  if (!r || !r.skill || !r.action || !r.naming) return null;
  const skill = r.skill.choice;
  const confidence = Number(r.skill.confidence);
  const action = Number(r.action.noul);
  const naming = Number(r.naming.noul);
  if (![confidence, action, naming].every(Number.isFinite)) return null;
  const detail = { skill, confidence, action, naming };
  if (!catalog.has(skill)) return { ...detail, suggest: false };
  const wanted = action >= ACTION_THRESHOLD || naming >= NAMING_THRESHOLD;
  return { ...detail, suggest: wanted && confidence >= CONFIDENCE_THRESHOLD };
}

function block(skill) {
  return `<skill_relevance>\nPossibly relevant to the request: ${skill}. Ignore if it does not match what the user requested.\n</skill_relevance>`;
}

function writeLog(entry) {
  try {
    const dir = process.env.SKILL_SUGGEST_LOG_DIR || path.join(claudeRoot(), 'state');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'skill-suggest.jsonl'), JSON.stringify({ ts: new Date().toISOString(), model: MODEL, ...entry }) + '\n');
  } catch { /* logging is optional */ }
}

// Local subagents (`agents/*.md`) plus fixed built-ins. A same-named file does not override a built-in.
function loadSubagents(root = claudeRoot()) {
  const found = new Map();
  try {
    for (const file of fs.readdirSync(path.join(root, 'agents')).filter((f) => f.endsWith('.md')).sort()) {
      try {
        const fm = frontmatter(fs.readFileSync(path.join(root, 'agents', file), 'utf8'));
        if (fm) found.set(fm.name, fm.description.slice(0, MAX_DESC));
      } catch { /* unreadable file: skip */ }
    }
  } catch { /* no agents directory */ }
  for (const [name, desc] of Object.entries(BUILTIN_SUBAGENTS)) found.set(name, desc);
  return found;
}

// Service-safe key: names with hyphens or other symbols become `_`.
const noulKey = (name) => `noul_${name.replace(/[^A-Za-z0-9]/g, '_')}`;

// One `Choice` among all subagents and one `Noul` per subagent, in a single request.
function buildSubagentQuestions(catalog, prompt) {
  const criteria = {};
  for (const name of shuffle([...catalog.keys(), INLINE_OPTION], prompt)) criteria[name] = name === INLINE_OPTION ? INLINE_DESCRIPTION : catalog.get(name);
  const questions = {
    subagent: {
      type: 'choice',
      instructions: 'Which subagent in the catalog is best suited to execute the user request? Choose the closest match, even if none fits.',
      criteria,
    },
  };
  for (const [name, desc] of catalog) {
    const pair = CONFUSED_PAIRS[name];
    const does_not = pair && catalog.has(pair) ? [`Request suited to ${pair}: ${catalog.get(pair)}`] : ['Request better handled by another subagent in the catalog.'];
    questions[noulKey(name)] = {
      type: 'noul',
      instructions: `Should this request be delegated to subagent ${name}?`,
      criteria: { true: { does: desc }, false: { does_not } },
    };
  }
  return questions;
}

// Returns { subagent, prob, noul, band, suggest } or null. Selected `inline`: silent, with `inline: true`.
// Suggests only if the selected `Choice` probability passes the threshold and its `Noul` falls in the high band.
function decideSubagent(response, catalog, thresholds = {}) {
  const { conf = SUB_PROB_THRESHOLD, high = SUB_NOUL_HIGH, low = SUB_NOUL_LOW } = thresholds;
  const r = response && response.answers;
  if (!r || !r.subagent) return null;
  const subagent = r.subagent.choice;
  const probs = r.subagent.probabilities;
  const prob = Number(probs && probs[subagent]);
  if (!Number.isFinite(prob)) return null;
  if (subagent === INLINE_OPTION) return { subagent, prob, noul: null, inline: true, suggest: false };
  if (!catalog.has(subagent)) return { subagent, prob, noul: null, suggest: false };
  const resp = r[noulKey(subagent)];
  const noul = resp ? Number(resp.noul) : NaN;
  if (!Number.isFinite(noul)) return null;
  const band = noul >= high ? 'high' : noul <= low ? 'low' : 'middle';
  return { subagent, prob, noul, band, suggest: prob >= conf && band === 'high' };
}

function subagentBlock(name) {
  return `<subagent_relevance>\nPossibly suitable subagent: ${name}. Ignore if it does not match.\n</subagent_relevance>`;
}

// Same safeguards as `suggest`. `deps` injects catalog, key, and transport.
async function suggestSubagent(prompt, deps = {}) {
  const key = deps.key !== undefined ? deps.key : process.env.JEV_API_KEY;
  if (!key) return null;
  const text = String(prompt || '').trim();
  if (text.length < MIN_PROMPT || text.startsWith('/')) return null;
  const catalog = deps.catalog || loadSubagents();
  if (catalog.size < 2) return null;
  const state = redact(text.slice(0, MAX_PROMPT));
  const response = await callJev(state, buildSubagentQuestions(catalog, text), key, deps.fetchImpl);
  const d = decideSubagent(response, catalog);
  if (!d) return null;
  writeLog({ mode: 'subagent', ...d, size: text.length, catalog: catalog.size });
  return d.suggest ? { subagent: d.subagent, context: subagentBlock(d.subagent) } : null;
}

// `deps` allows injecting catalog, key, and transport in tests.
async function suggest(prompt, deps = {}) {
  const key = deps.key !== undefined ? deps.key : process.env.JEV_API_KEY;
  if (!key) return null;
  const text = String(prompt || '').trim();
  if (text.length < MIN_PROMPT || text.startsWith('/')) return null;
  const catalog = deps.catalog || loadCatalog();
  if (catalog.size < 2) return null;
  const state = redact(text.slice(0, MAX_PROMPT));
  const response = await callJev(state, buildQuestions(catalog, text), key, deps.fetchImpl);
  const d = decide(response, catalog);
  if (!d) return null;
  writeLog({ ...d, size: text.length, catalog: catalog.size });
  return d.suggest ? { skill: d.skill, context: block(d.skill) } : null;
}

async function main() {
  let raw = '';
  const timer = setTimeout(() => process.exit(0), TIMEOUT_MS + 1000);
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > MAX_STDIN) return;
  }
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  const prompt = input && input.prompt;
  const s = process.env.SKILL_SUGGEST_MODE === 'subagent' ? await suggestSubagent(prompt) : await suggest(prompt);
  if (s) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: s.context } }));
  }
  clearTimeout(timer);
}

if (require.main === module) main().catch(() => {}).finally(() => process.exit(0));

module.exports = { callJev, loadCatalog, buildQuestions, decide, suggest, shuffle, frontmatter, block,
  loadSubagents, buildSubagentQuestions, decideSubagent, suggestSubagent, subagentBlock,
  SUB_PROB_THRESHOLD, SUB_NOUL_HIGH, SUB_NOUL_LOW, CONFUSED_PAIRS };
