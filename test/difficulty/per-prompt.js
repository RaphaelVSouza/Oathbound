#!/usr/bin/env node
'use strict';
// Cost and effort per human prompt, to measure whether perceived difficulty predicts cost.
// Read-only transcripts; offline. Root: COST_HOME or ~/.claude (like cost.js).
// Usage:
//   node per-prompt.js                 updates per-prompt.json and creates labels.csv only if missing
//   node per-prompt.js --correlation    reads completed labels.csv and prints Spearman and verdict
// Disk output: per-prompt.json without prompt text (id = short text sha256);
// labels.csv with redacted, truncated text, no cost, empty label. stdout: counts and quartiles only.
// Errors: invalid options exit with 2; missing correlation file exits with 1.
//
// Definitions:
// - Eligible prompt: same filter as skill-suggest/extract.js (>=15 chars, no '/', no '<', no 'Caveman mode').
//   Any human prompt in the main chain ends the previous segment, eligible or not.
// - turns: round trips = tool results returned to the model in the segment + 1.
// - Subagent cost: sidechain messages linked to the prompt by `promptId` (the human line in the main
//   chain and first line of each subagent file share the field). A prompt without promptId sets
//   subagent_cost_included=false; sidechain without a matching prompt is counted separately, never attributed.
// - next_correction: WEAK HEURISTIC. Keyword in the first 80 chars of the next human prompt in the transcript;
//   "still" and "not" appear in non-corrections, and corrections without keywords are missed.
// - irreversible: only the boolean and categories; the command is never stored.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPrice, extractTokens, priceTokens, listJsonl } = require('../cost/cost.js');
const { redact } = require('../../claude/hooks/redact.js');

const HOME = process.env.COST_HOME || path.join(os.homedir(), '.claude');
const MAX_SAMPLE = 60;
const MAX_CSV_TEXT = 240;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'apply_patch']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

const IRREVERSIBLE = [
  ['rm', /(^|[\s;&|(`])rm\s/],
  ['remove-item', /Remove-Item/i],
  ['git-reset-hard', /git\s+reset\s+--hard/],
  ['git-push', /git\s+push/],
  ['git-clean', /git\s+clean/],
  ['drop', /\bDROP\s/],
  ['truncate', /\bTRUNCATE\b/],
  ['delete-from', /DELETE\s+FROM(?![\s\S]*\bWHERE\b)/i],
];
const CORRECTION = /(?<![\p{L}])(not|wrong|again|redo|correct|still|error|não|errado|de novo|refaça|corrija|ainda|error)(?![\p{L}])/iu;

function irreversibleCategories(command) {
  return IRREVERSIBLE.filter(([, re]) => re.test(command)).map(([name]) => name);
}

function isEligible(text) {
  const t = text.trim();
  return t.length >= 15 && !t.startsWith('/') && !t.startsWith('<') && !t.startsWith('Caveman mode')
    && !t.startsWith('This session is being continued'); // compaction summary is not a human prompt
}

function signalsCorrection(next) {
  return typeof next === 'string' && CORRECTION.test(next.trim().slice(0, 80));
}

const sha8 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);

function isHuman(o) {
  return o.type === 'user' && !o.isMeta && typeof o.message?.content === 'string';
}

// Reads all transcripts. Main: segments by human prompt. Sidechain: separate list to link by promptId.
function readTranscripts(root) {
  const proj = path.join(root, 'projects');
  const prompts = [];
  const side = new Map();
  const seen = new Set();
  let unreadable = 0;

  for (const file of listJsonl(proj)) {
    const inSub = path.relative(proj, file).split(path.sep).includes('subagents');
    let current = null;
    let filePromptId = null;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { unreadable++; continue; }
      if (!o || typeof o !== 'object') continue;
      const sidechain = inSub || o.isSidechain === true;
      // Only the first subagent line carries promptId; assistant messages inherit it from the file.
      if (sidechain && !filePromptId && o.promptId) filePromptId = o.promptId;

      if (!sidechain && isHuman(o)) {
        if (current) current.nextText = o.message.content;
        current = {
          text: o.message.content, promptId: o.promptId || null, msgs: new Map(),
          tools: new Map(), results: 0,
        };
        prompts.push(current);
        continue;
      }
      if (o.type === 'user' && !sidechain && current && !o.isMeta && Array.isArray(o.message?.content)
        && o.message.content.some((b) => b && b.type === 'tool_result')) {
        current.results++;
        continue;
      }
      if (o.type !== 'assistant' || !o.message || typeof o.message !== 'object') continue;

      const m = o.message;
      if (sidechain) {
        if (!m.usage || typeof m.model !== 'string' || m.model === '<synthetic>') continue;
        const key = m.id || o.requestId || `sl-${side.size}`;
        side.set(key, { promptId: o.promptId || filePromptId, model: m.model, tokens: extractTokens(m.usage) });
        continue;
      }
      if (!current) continue;
      // Streaming repeats the ID with one block per line: tools merge by tool_use ID.
      if (Array.isArray(m.content)) {
        for (const b of m.content) {
          if (b && b.type === 'tool_use') current.tools.set(b.id || `t-${current.tools.size}`, b);
        }
      }
      if (m.usage && typeof m.usage === 'object' && typeof m.model === 'string' && m.model !== '<synthetic>') {
        const key = m.id || o.requestId;
        if (key && seen.has(key) && !current.msgs.has(key)) continue;
        if (key) seen.add(key);
        current.msgs.set(key || `sc-${current.msgs.size}`, { model: m.model, tokens: extractTokens(m.usage) });
      }
    }
  }
  return { prompts, side, unreadable };
}

function costOf(msgs) {
  let usd = 0;
  let unpriced = 0;
  for (const { model, tokens } of msgs) {
    const p = findPrice(model);
    if (!p) { unpriced++; continue; }
    usd += priceTokens(tokens, p).c.total;
  }
  return { usd, unpriced };
}

function summarizePrompt(p, next, promptSide) {
  const byName = {};
  const files = new Set();
  const agents = {};
  let agentCount = 0;
  const cats = new Set();
  for (const b of p.tools.values()) {
    const name = typeof b.name === 'string' ? b.name : 'unknown';
    byName[name] = (byName[name] || 0) + 1;
    const inp = b.input && typeof b.input === 'object' ? b.input : {};
    if (EDIT_TOOLS.has(name)) {
      const f = inp.file_path || inp.notebook_path;
      if (typeof f === 'string') files.add(f);
    }
    if (name === 'Agent' || name === 'Task') {
      agentCount++;
      const type = typeof inp.subagent_type === 'string' ? inp.subagent_type : 'unknown';
      agents[type] = (agents[type] || 0) + 1;
    }
    if (SHELL_TOOLS.has(name) && typeof inp.command === 'string') {
      for (const c of irreversibleCategories(inp.command)) cats.add(c);
    }
  }
  const main = costOf([...p.msgs.values()]);
  const linked = p.promptId !== null;
  const sub = linked ? costOf(promptSide) : { usd: 0, unpriced: 0 };
  return {
    assistant_messages: p.msgs.size,
    tool_calls: p.tools.size,
    tools: byName,
    edited_files: files.size,
    subagent_calls: agentCount,
    subagents_by_type: agents,
    turns: p.results + 1,
    main_cost_usd: main.usd,
    subagent_cost_usd: sub.usd,
    cost_usd: main.usd + sub.usd,
    subagent_cost_included: linked,
    unpriced_messages: main.unpriced + sub.unpriced,
    irreversible: cats.size > 0,
    irreversible_categories: [...cats].sort(),
    next_correction: signalsCorrection(next),
  };
}

function quartiles(values) {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const q = (f) => {
    const pos = (v.length - 1) * f;
    const i = Math.floor(pos);
    return v[i] + (v[Math.min(i + 1, v.length - 1)] - v[i]) * (pos - i);
  };
  return { min: v[0], q1: q(0.25), median: q(0.5), q3: q(0.75), max: v[v.length - 1] };
}

// Ranks 1..n; ties receive the average of their ranks.
function ranks(v) {
  const idx = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(v.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const average = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k][1]] = average;
    i = j + 1;
  }
  return r;
}

// Spearman = Pearson of ranks. Returns null if n < 2 or a series does not vary.
function spearman(x, y) {
  if (x.length !== y.length || x.length < 2) return null;
  const a = ranks(x);
  const b = ranks(y);
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let cov = 0; let va = 0; let vb = 0;
  for (let i = 0; i < n; i++) {
    cov += (a[i] - ma) * (b[i] - mb);
    va += (a[i] - ma) ** 2;
    vb += (b[i] - mb) ** 2;
  }
  return va === 0 || vb === 0 ? null : cov / Math.sqrt(va * vb);
}

// Discard if cost rho < 0.4 or underestimation > 15%; undefined rho also discards.
function verdict(costRho, underestimation) {
  const reasons = [];
  if (costRho === null || costRho < 0.4) reasons.push('Spearman label×cost < 0.4');
  if (underestimation === null || underestimation > 0.15) reasons.push('underestimation > 15%');
  return { discard: reasons.length > 0, reasons };
}

function csvField(v) {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function readCsv(text) {
  const rows = [];
  let field = ''; let line = []; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { line.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      line.push(field); field = '';
      if (line.some((x) => x !== '')) rows.push(line);
      line = [];
    } else field += c;
  }
  line.push(field);
  if (line.some((x) => x !== '')) rows.push(line);
  return rows;
}

function buildLabels(recordsWithText) {
  const sorted = recordsWithText
    .map((r) => ({ ...r, order: sha8('sample:' + r.id) }))
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id.localeCompare(b.id)))
    .slice(0, MAX_SAMPLE);
  const body = sorted.map((r) => {
    const t = redact(r.text).replace(/\s+/g, ' ').trim();
    const cut = t.length > MAX_CSV_TEXT ? t.slice(0, MAX_CSV_TEXT) : t;
    return [r.id, cut, ''].map(csvField).join(',');
  });
  return ['id,text,label', ...body].join('\n') + '\n';
}

function generate(root, outputDir = path.join(root, 'state', 'difficulty')) {
  const { prompts, side, unreadable } = readTranscripts(root);
  const sideByPrompt = new Map();
  let linkedCount = 0;
  const known = new Set(prompts.map((p) => p.promptId).filter(Boolean));
  for (const m of side.values()) {
    if (m.promptId && known.has(m.promptId)) {
      linkedCount++;
      if (!sideByPrompt.has(m.promptId)) sideByPrompt.set(m.promptId, []);
      sideByPrompt.get(m.promptId).push(m);
    }
  }

  const records = [];
  const texts = [];
  const used = new Set();
  prompts.forEach((p) => {
    if (!isEligible(p.text)) return;
    let id = sha8(p.text);
    for (let n = 1; used.has(id); n++) id = sha8(`${p.text}#${n}`);
    used.add(id);
    records.push({ id, ...summarizePrompt(p, p.nextText, sideByPrompt.get(p.promptId) || []) });
    texts.push({ id, text: p.text });
  });

  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'per-prompt.json'), JSON.stringify(records, null, 1));
  const csvPath = path.join(outputDir, 'labels.csv');
  let labelsCsvCreated = true;
  try {
    fs.writeFileSync(csvPath, buildLabels(texts), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    labelsCsvCreated = false;
  }

  return {
    human_prompts: prompts.length,
    eligible_prompts: records.length,
    label_sample: Math.max(0, readCsv(fs.readFileSync(csvPath, 'utf8')).length - 1),
    labels_csv_created: labelsCsvCreated,
    sidechain_messages: side.size,
    sidechain_linked_to_prompt: linkedCount,
    sidechain_unlinked: side.size - linkedCount,
    prompts_without_prompt_id: records.filter((r) => !r.subagent_cost_included).length,
    with_irreversible: records.filter((r) => r.irreversible).length,
    with_next_correction: records.filter((r) => r.next_correction).length,
    unreadable_lines: unreadable,
    cost_usd_quartiles: quartiles(records.map((r) => r.cost_usd)),
    turns_quartiles: quartiles(records.map((r) => r.turns)),
  };
}

function correlation(root) {
  const dir = path.join(root, 'state', 'difficulty');
  const csv = readCsv(fs.readFileSync(path.join(dir, 'labels.csv'), 'utf8'));
  const records = JSON.parse(fs.readFileSync(path.join(dir, 'per-prompt.json'), 'utf8'));
  const byId = new Map(records.map((r) => [r.id, r]));
  const [header, ...rows] = csv;
  const iId = header.indexOf('id');
  const iLabel = header.indexOf('label');
  const pairs = [];
  for (const l of rows) {
    const label = Number(l[iLabel]);
    const r = byId.get(l[iId]);
    if (r && Number.isInteger(label) && label >= 1 && label <= 5) pairs.push({ label, r });
  }
  const q3 = quartiles(records.map((r) => r.cost_usd))?.q3;
  const low = pairs.filter((p) => p.label <= 2);
  const sub = low.length ? low.filter((p) => p.r.cost_usd > q3).length / low.length : null;
  const costRho = spearman(pairs.map((p) => p.label), pairs.map((p) => p.r.cost_usd));
  const turnsRho = spearman(pairs.map((p) => p.label), pairs.map((p) => p.r.turns));
  return {
    n: pairs.length,
    spearman_label_cost: costRho,
    spearman_label_turns: turnsRho,
    q3_cost_usd: q3 ?? null,
    labeled_1_or_2: low.length,
    underestimation_rate: sub,
    verdict: verdict(costRho, sub),
    warning: 'n=60 gives a Spearman CI of about ±0.2; results near the threshold are inconclusive.',
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log(JSON.stringify(generate(HOME), null, 1));
  } else if (args.length === 1 && args[0] === '--correlation') {
    try {
      console.log(JSON.stringify(correlation(HOME), null, 1));
    } catch (e) {
      console.error('Error: ' + e.message);
      process.exit(1);
    }
  } else {
    console.error('Usage: node per-prompt.js [--correlation]');
    process.exit(2);
  }
}

if (require.main === module) main();

module.exports = { spearman, ranks, quartiles, verdict, irreversibleCategories, signalsCorrection, isEligible, readCsv, generate, correlation };
