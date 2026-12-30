#!/usr/bin/env node
'use strict';
// Dollar cost report from Claude Code transcripts.
// Read-only; offline; no dependencies.
// Usage: node cost.js [YYYY-MM] [--json] [--session <id-prefix>]
// Output: never includes prompt text or paths; only session ID (8 chars) and project name.
// Errors: invalid options exit with code 2; unexpected failures exit with code 1.

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const HOME = process.env.COST_HOME || path.join(os.homedir(), '.claude');
const PRICES = JSON.parse(fs.readFileSync(path.join(__dirname, 'prices.json'), 'utf8'));
const NO_DATE = 'no date';

function listJsonl(dir) {
  const out = [];
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listJsonl(p));
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out.sort();
}

// Position determines project and session: projects/<proj>/<session>.jsonl or projects/<proj>/<session>/subagents/*.jsonl
function identify(file, root) {
  const parts = path.relative(root, file).split(path.sep);
  return {
    project: parts[0],
    session: parts[1].replace(/\.jsonl$/, ''),
    inSubagents: parts.includes('subagents'),
  };
}

function monthOf(ts) {
  if (typeof ts !== 'string') return NO_DATE;
  const t = Date.parse(ts);
  if (Number.isNaN(t)) return NO_DATE;
  return new Date(t).toISOString().slice(0, 7);
}

function findPrice(model) {
  const m = PRICES.models;
  if (m[model]) return m[model];
  const key = Object.keys(m).find((k) => model.startsWith(k + '-'));
  return key ? m[key] : null;
}

function extractTokens(usage) {
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const cc = usage.cache_creation;
  let w5 = 0;
  let w1 = 0;
  if (cc && typeof cc === 'object' && (cc.ephemeral_5m_input_tokens !== undefined || cc.ephemeral_1h_input_tokens !== undefined)) {
    w5 = n(cc.ephemeral_5m_input_tokens);
    w1 = n(cc.ephemeral_1h_input_tokens);
  } else {
    w5 = n(usage.cache_creation_input_tokens);
  }
  return { input: n(usage.input_tokens), output: n(usage.output_tokens), cache_read: n(usage.cache_read_input_tokens), w5, w1 };
}

// Rates per million tokens. Haiku: prompts above the limit use the high tier, per message.
function priceTokens(t, p) {
  let rates = p;
  let highTier = false;
  const tier = p.high_tier;
  if (tier && t.input + t.cache_read + t.w5 + t.w1 > tier.prompt_above) {
    rates = { ...p, ...tier };
    highTier = true;
  }
  const c = {
    input: (t.input * rates.input) / 1e6,
    output: (t.output * rates.output) / 1e6,
    cache_read: (t.cache_read * rates.cache_read) / 1e6,
    cache_write: (t.w5 * rates.cache_write_5m + t.w1 * rates.cache_write_1h) / 1e6,
  };
  c.total = c.input + c.output + c.cache_read + c.cache_write;
  return { c, highTier };
}

async function readTranscripts(root) {
  const proj = path.join(root, 'projects');
  const msgs = new Map();
  let unreadable = 0;
  let unkeyed = 0;
  for (const file of listJsonl(proj)) {
    const id = identify(file, proj);
    const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { unreadable++; continue; }
      if (!o || o.type !== 'assistant' || !o.message || !o.message.usage || typeof o.message.usage !== 'object') continue;
      const model = o.message.model;
      if (typeof model !== 'string' || model === '<synthetic>') continue;
      const key = o.message.id || o.requestId || `no-key-${unkeyed++}`;
      // Streaming repeats the ID; the latest occurrence wins.
      msgs.set(key, {
        model,
        source: id.inSubagents || o.isSidechain === true ? 'subagent' : 'main',
        month: monthOf(o.timestamp),
        session: id.session.slice(0, 8),
        project: id.project,
        tokens: extractTokens(o.message.usage),
      });
    }
  }
  return { msgs: [...msgs.values()], unreadable };
}

function newTotals() {
  return { messages: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, usd: 0 };
}
function add(a, t, usd) {
  a.messages++;
  a.input += t.input;
  a.output += t.output;
  a.cache_read += t.cache_read;
  a.cache_write += t.w5 + t.w1;
  a.usd += usd;
}

function summarize(msgs, unreadable, monthFilter, sessionFilter) {
  const groups = new Map();
  const sessions = new Map();
  const unpriced = new Map();
  const total = newTotals();
  const comp = { cache_read: 0, cache_write: 0, output: 0, input: 0 };
  const cacheTok = { cache_read: 0, creation: 0, input: 0 };
  const mainUsdByModel = new Map();
  let highTierMessages = 0;
  let highTierCacheRead = 0;
  const subs = [];

  for (const m of msgs) {
    if (monthFilter && m.month !== monthFilter) continue;
    if (sessionFilter && !m.session.startsWith(sessionFilter.slice(0, 8))) continue;
    const t = m.tokens;
    const p = findPrice(m.model);
    if (!p) {
      const s = unpriced.get(m.model) || { model: m.model, messages: 0, input: 0, output: 0, cache_read: 0, cache_write: 0 };
      s.messages++; s.input += t.input; s.output += t.output; s.cache_read += t.cache_read; s.cache_write += t.w5 + t.w1;
      unpriced.set(m.model, s);
      continue;
    }
    const { c, highTier } = priceTokens(t, p);
    if (highTier) { highTierMessages++; highTierCacheRead += t.cache_read; }
    const k = `${m.month}\t${m.model}\t${m.source}`;
    if (!groups.has(k)) groups.set(k, { month: m.month, model: m.model, source: m.source, ...newTotals() });
    add(groups.get(k), t, c.total);
    add(total, t, c.total);
    const sk = `${m.session}\t${m.project}`;
    if (!sessions.has(sk)) sessions.set(sk, { session: m.session, project: m.project, main: 0, subagent: 0, usd: 0 });
    const row = sessions.get(sk);
    row.usd += c.total;
    row[m.source] += c.total;
    comp.cache_read += c.cache_read; comp.cache_write += c.cache_write; comp.output += c.output; comp.input += c.input;
    cacheTok.cache_read += t.cache_read; cacheTok.creation += t.w5 + t.w1; cacheTok.input += t.input;
    if (m.source === 'main') mainUsdByModel.set(m.model, (mainUsdByModel.get(m.model) || 0) + c.total);
    else subs.push({ t, usd: c.total });
  }

  let counterfactual = null;
  if (mainUsdByModel.size && subs.length) {
    const [model] = [...mainUsdByModel.entries()].sort((a, b) => b[1] - a[1])[0];
    const p = findPrice(model);
    let hypothetical = 0;
    let real = 0;
    for (const s of subs) { hypothetical += priceTokens(s.t, p).c.total; real += s.usd; }
    counterfactual = { predominant_main_model: model, actual_usd: real, counterfactual_usd: hypothetical, difference_usd: hypothetical - real };
  }

  const denom = cacheTok.cache_read + cacheTok.creation + cacheTok.input;
  const pct = (v) => (total.usd > 0 ? (v / total.usd) * 100 : 0);
  const estimated = [];
  for (const [name, p] of Object.entries(PRICES.models)) {
    const fields = Object.entries(p.verified).filter(([, v]) => v === false).map(([k]) => k);
    if (fields.length) estimated.push({ model: name, fields });
  }

  return {
    filters: { month: monthFilter || null, session: sessionFilter || null },
    prices_date: PRICES.date,
    unreadable_lines: unreadable,
    rows: [...groups.values()].sort((a, b) => (a.month + a.model + a.source).localeCompare(b.month + b.model + b.source)),
    total,
    cache_hit_ratio: denom ? cacheTok.cache_read / denom : null,
    breakdown_pct: { cache_read: pct(comp.cache_read), cache_write: pct(comp.cache_write), output: pct(comp.output), new_input: pct(comp.input) },
    subagent_counterfactual: counterfactual,
    unpriced: [...unpriced.values()],
    sessions: [...sessions.values()].sort((a, b) => b.usd - a.usd),
    haiku_high_tier: { messages: highTierMessages, cache_read_tokens_at_estimated_rate: highTierCacheRead },
    estimated_prices: estimated,
  };
}

const f = new Intl.NumberFormat('en-US');
const usd = (v) => 'US$ ' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function table(header, rows) {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((l) => String(l[i]).length)));
  const fmt = (l) => l.map((c, i) => (i < 3 ? String(c).padEnd(widths[i]) : String(c).padStart(widths[i]))).join('  ');
  return [fmt(header), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(fmt)].join('\n');
}

function report(r) {
  const o = [];
  o.push('Cost report (prices as of ' + r.prices_date + ')');
  if (r.filters.month || r.filters.session) o.push(`Filters: month=${r.filters.month || '-'} session=${r.filters.session || '-'}`);
  o.push('');
  o.push(table(['month', 'model', 'source', 'msgs', 'input', 'output', 'cache_read', 'cache_write', 'US$'],
    r.rows.map((l) => [l.month, l.model, l.source, f.format(l.messages), f.format(l.input), f.format(l.output), f.format(l.cache_read), f.format(l.cache_write), usd(l.usd)])));
  o.push('');
  o.push(`Grand total: ${usd(r.total.usd)} across ${f.format(r.total.messages)} messages`);
  o.push(`Cache hit ratio: ${r.cache_hit_ratio === null ? 'n/a' : (r.cache_hit_ratio * 100).toFixed(1) + '%'}`);
  const d = r.breakdown_pct;
  o.push(`US$ breakdown: cache read ${d.cache_read.toFixed(1)}% | cache write ${d.cache_write.toFixed(1)}% | output ${d.output.toFixed(1)}% | new input ${d.new_input.toFixed(1)}%`);
  const c = r.subagent_counterfactual;
  if (c) {
    o.push(`Subagents priced at the predominant main model rate (${c.predominant_main_model}): ${usd(c.counterfactual_usd)} vs real ${usd(c.actual_usd)}; difference ${c.difference_usd >= 0 ? '+' : '-'}${usd(Math.abs(c.difference_usd))}`);
  } else {
    o.push('Subagents priced at the predominant main model rate: n/a (no priced subagent or main messages)');
  }
  if (r.unpriced.length) {
    o.push('');
    o.push('Unpriced (dollar amount not calculated):');
    o.push(table(['model', '', '', 'msgs', 'input', 'output', 'cache_read', 'cache_write'],
      r.unpriced.map((s) => [s.model, '', '', f.format(s.messages), f.format(s.input), f.format(s.output), f.format(s.cache_read), f.format(s.cache_write)])));
  }
  o.push('');
  o.push('Highest-cost sessions (id, project, main, subagent, total):');
  for (const s of r.sessions.slice(0, 10)) o.push(`  ${s.session}  ${s.project}  ${usd(s.main)}  ${usd(s.subagent)}  ${usd(s.usd)}`);
  o.push('');
  o.push('WARNING: estimated prices (not confirmed in the official table):');
  for (const e of r.estimated_prices) o.push(`  - ${e.model}: ${e.fields.join(', ')}`);
  if (r.haiku_high_tier.messages) o.push(`  - Haiku prompts above 100K: ${r.haiku_high_tier.messages} message(s); cache_read in this tier (${f.format(r.haiku_high_tier.cache_read_tokens_at_estimated_rate)} tokens) uses an estimated rate`);
  if (r.unreadable_lines) o.push(`Unreadable JSON lines ignored: ${r.unreadable_lines}`);
  return o.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  let json = false;
  let month = null;
  let session = null;
  const usage = 'Usage: node cost.js [YYYY-MM] [--json] [--session <id-prefix>]';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') json = true;
    else if (args[i] === '--session') {
      session = args[++i];
      if (!session) { console.error(usage); process.exit(2); }
    } else if (/^\d{4}-\d{2}$/.test(args[i])) month = args[i];
    else { console.error(usage); process.exit(2); }
  }
  const { msgs, unreadable } = await readTranscripts(HOME);
  const r = summarize(msgs, unreadable, month, session);
  console.log(json ? JSON.stringify(r, null, 2) : report(r));
}

if (require.main === module) {
  main().catch((e) => { console.error('Error: ' + e.message); process.exit(1); });
}

module.exports = { findPrice, extractTokens, priceTokens, listJsonl };
