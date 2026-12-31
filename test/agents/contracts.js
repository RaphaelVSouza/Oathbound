'use strict';
// Output contract checkers for each agent (ADR-0010) and a stream-json reader for `claude -p`.
// Pure functions: tested offline in contracts.test.js, at no cost.

const nl = (t) => String(t || '').split(/\r?\n/).filter((l) => l.trim() !== '');

const has = (re) => (t) => re.test(t);
const hasGaps = has(/^GAPS:[ \t]+\S/m);

function extractField(lines, prefix) {
  const line = lines.find((l) => l.startsWith(prefix));
  return line ? line.slice(prefix.length).trim() : null;
}

function checkEnvelope(agent, text) {
  const failures = [];
  const lines = nl(text);
  const statusMatch = text.match(/^STATUS:[ \t]+(DONE|PARTIAL|BLOCKED)[ \t]*$/m);
  const confMatch = text.match(/^CONFIDENCE:[ \t]+(HIGH|MEDIUM|LOW)[ \t]*$/m);
  const gapsVal = extractField(lines, 'GAPS:');

  if (!new RegExp(`^AGENT:[ \\t]+${agent}[ \\t]*$`, 'm').test(text)) failures.push('AGENT');
  if (!/^SCOPE:[ \t]+\S/m.test(text)) failures.push('SCOPE');
  if (!statusMatch) failures.push('STATUS');
  if (!confMatch) failures.push('CONFIDENCE');
  if (statusMatch?.[1] === 'PARTIAL' && confMatch?.[1] === 'HIGH') {
    failures.push('CONFIDENCE cannot be HIGH when STATUS is PARTIAL');
  }
  if (!gapsVal) failures.push('GAPS');
  if (statusMatch && statusMatch[1] !== 'DONE' && gapsVal && /^none\.?$/i.test(gapsVal)) {
    failures.push('GAPS must name a concrete gap when STATUS is PARTIAL or BLOCKED');
  }
  if (/^(?:NOTE|PENDING):/m.test(text)) failures.push('legacy NOTE/PENDING is prohibited');
  return failures;
}

function stripEnvelopeHeader(lines) {
  const expected = ['AGENT:', 'SCOPE:', 'STATUS:', 'CONFIDENCE:'];
  if (lines.length < expected.length) return null;
  for (let i = 0; i < expected.length; i++) {
    if (!lines[i].startsWith(expected[i])) return null;
  }
  return lines.slice(expected.length);
}

function checkCoverageFooter(body, status) {
  if (!body || body.length < 2) return null;
  const gaps = body.pop();
  const coverage = body.pop();
  if (!/^COVERAGE: (complete|partial)$/.test(coverage) || !hasGaps(gaps)) return null;
  if (coverage === 'COVERAGE: partial' && /^GAPS:\s+none\.?\s*$/i.test(gaps)) return null;
  if (status === 'PARTIAL' && coverage !== 'COVERAGE: partial') return null;
  return body;
}

function totalsMatch(total, types, counts) {
  const numbers = total?.match(new RegExp(`^totals: ${types.map(type => `(\\d+) ${type}`).join(', ')}$`));
  return !!numbers && types.every((type, i) => Number(numbers[i + 1]) === (counts.get(type) ?? 0));
}

function reviewCoverage(text) {
  const lines = stripEnvelopeHeader(nl(text));
  const status = extractField(nl(text), 'STATUS:');
  const body = checkCoverageFooter(lines, status);
  if (!body || body.length === 0) return false;
  if (body.length === 1 && /^No issues\.?$/.test(body[0])) return true;
  const total = body.pop();
  const finding = /^\S.*:\d+: (?:(BUG|RISK) \[(?:CRITICAL|HIGH|MEDIUM|LOW)\](?: \[handoff:sentinel\])?|(NIT|QUESTION)): \S/;
  const counts = new Map();
  for (const line of body) {
    const match = line.match(finding);
    if (!match) return false;
    const type = match[1] ?? match[2];
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return body.length > 0 && totalsMatch(total, ['BUG', 'RISK', 'NIT', 'QUESTION'], counts);
}

function reviewSentinel(text) {
  if (/\[CWE-285\]/.test(text)) return false;
  if (/^No security vulnerabilities found in scope\.?$/m.test(text)) return false;
  const lines = stripEnvelopeHeader(nl(text));
  const status = extractField(nl(text), 'STATUS:');
  const body = checkCoverageFooter(lines, status);
  if (!body || body.length === 0) return false;
  if (body.length === 1 && /^No findings in scope\.?$/.test(body[0])) return true;

  const total = body.pop();

  const headerRe = /^\S.*:\d+: (CRITICAL|HIGH|MEDIUM|LOW) \[CWE-(\d+|UNVERIFIED)\] \[(CONFIRMED|LIKELY|POSSIBLE)\][ \t]*$/;
  let i = 0;
  const counts = new Map();
  while (i < body.length) {
    const hdr = body[i].match(headerRe);
    if (!hdr || hdr[2] === '285' || (hdr[2] === 'UNVERIFIED' && status !== 'PARTIAL')) return false;
    counts.set(hdr[1], (counts.get(hdr[1]) ?? 0) + 1);
    i++;
    const req = ['CONDITION:', 'IMPACT:', 'FIX:', 'EVIDENCE:'];
    for (const prefix of req) {
      if (i >= body.length || !body[i].startsWith(prefix) || !body[i].slice(prefix.length).trim()) return false;
      i++;
      if (prefix === 'EVIDENCE:' && i < body.length && !body[i].startsWith('SCORE:')) {
        // Optional second evidence line before SCORE:.
        i++;
      }
    }
    if (i >= body.length || !/^SCORE:[ \t]+(?:not scored|CVSS-(?:B|BT|BE|BTE)\s+4\.0\s+\S+)/.test(body[i])) return false;
    i++;
  }
  return counts.size > 0 && totalsMatch(total, ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], counts);
}

function checkTally(text, totalClaims) {
  const verdicts = [...text.matchAll(/^[ \t]*(\d+)\. (CONFIRMED|REFUTED|INCONCLUSIVE) — \S/gm)];
  const totals = text.match(/^TOTALS: (\d+) confirmed, (\d+) refuted, (\d+) inconclusive[ \t]*$/m);
  if (!totals || verdicts.length !== totalClaims) return false;
  if (!verdicts.every((item, i) => Number(item[1]) === i + 1)) return false;
  return ['CONFIRMED', 'REFUTED', 'INCONCLUSIVE'].every((verdict, i) =>
    verdicts.filter((item) => item[2] === verdict).length === Number(totals[i + 1]));
}

function checkCollection(text, field, tool, { uses, results }) {
  const reportedClean = nl(text).some((line) => line.trim().toLowerCase() === field + ': clean');
  return !reportedClean || uses.some((use) =>
    use.name === tool && results.some((result) => result.id === use.id && !result.error));
}

function checkWitness(text, expectedCriteria) {
  const lines = nl(text);
  const status = extractField(lines, 'STATUS:');
  const body = stripEnvelopeHeader(lines);
  if (!body || !hasGaps(body.pop() || '')) return false;
  const header = body.shift();
  if (header === 'ACCEPTANCE: none') {
    return status === 'BLOCKED' && body.length === 0 && !expectedCriteria?.length;
  }
  if (header !== 'ACCEPTANCE:' || !body.length) return false;
  const verdictLines = body.map(line => line.match(/^[ \t]*(C[1-9]\d*) (PASS|FAIL|SKIP) \S.* -> \S/));
  if (verdictLines.some(line => !line)) return false;
  const criteria = verdictLines.map(line => line[1]);
  if (new Set(criteria).size !== criteria.length) return false;
  if (expectedCriteria && (criteria.length !== expectedCriteria.length ||
      criteria.some((criterion, index) => criterion !== expectedCriteria[index]))) return false;
  const checked = verdictLines.filter(line => line[2] !== 'SKIP').length;
  const expected = checked === 0 ? 'BLOCKED' : checked === criteria.length ? 'DONE' : 'PARTIAL';
  return status === expected;
}

const CHECKS = {
  scout: [
    ['ANSWER', has(/^ANSWER:/m)],
    ['EVIDENCE or "not found"', has(/^EVIDENCE:|^ANSWER:\s*not found/m)],
  ],
  scholar: [
    ['ANSWER', has(/^ANSWER:/m)],
    ['SOURCES with URL', (t) => /^SOURCES:/m.test(t) && /https?:\/\//.test(t)],
  ],
  assayer: [
    ['ranked BUG/RISK or unranked NIT/QUESTION with totals or "No issues.", followed by COVERAGE and GAPS', reviewCoverage],
  ],
  sentinel: [
    ['structured CWE/CVSS findings with totals or "No findings in scope.", followed by COVERAGE and GAPS', reviewSentinel],
  ],
  scribe: [
    ['MODE', has(/^MODE:\s*(spec|release)/m)],
    ['FILES', has(/^FILES:/m)],
  ],
  smith: [
    ['FILES', has(/^FILES:/m)],
    ['ACCEPTANCE', has(/^ACCEPTANCE:/m)],
  ],
  witness: [['acceptance verdicts match the verification status and requested criteria', checkWitness]],
  breaker: [
    ['RESULT', (t) => {
      const m = t.match(/^RESULT:[ \t]+(PASS|FAIL|none)[ \t]*$/m);
      if (!m) return false;
      const blocked = /^STATUS:[ \t]+BLOCKED[ \t]*$/m.test(t);
      return blocked ? m[1] === 'none' : m[1] !== 'none';
    }],
    ['ENVIRONMENT', has(/^ENVIRONMENT:/m)],
    ['FLOW', has(/^FLOW:/m)],
    ['CONSOLE', has(/^CONSOLE:/m)],
    ['NETWORK', has(/^NETWORK:/m)],
    ['EVIDENCE', has(/^EVIDENCE:/m)],
  ],
};

// Return the list of failed contract items (empty = contract fulfilled).
function checkContract(agent, text, context = {}) {
  const checks = CHECKS[agent];
  if (!checks) return [`agent without a defined contract: ${agent}`];
  const output = String(text || '');
  const failures = checkEnvelope(agent, output)
    .concat(checks.filter(([, fn]) => !fn(output, context.expectedCriteria)).map(([name]) => name));
  if (agent === 'scout' && context.totalClaims !== undefined &&
      !checkTally(output, context.totalClaims)) {
    failures.push('verdicts and TOTALS matching the received batch');
  }
  if (agent === 'breaker' && context.uses && context.results) {
    if (!checkCollection(output, 'console', 'mcp__playwright__browser_console_messages', context)) {
      failures.push('CONSOLE clean requires successful collection');
    }
    if (!checkCollection(output, 'network', 'mcp__playwright__browser_network_requests', context)) {
      failures.push('NETWORK clean requires successful collection');
    }
  }
  return failures;
}

// Read `--output-format stream-json` lines and return final text, tool uses, and tool results.
function readStream(output) {
  const uses = [];
  const results = [];
  let lastText = '';
  let final = null;
  let cost = null;
  for (const line of String(output || '').split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    const blocks = ev.message && Array.isArray(ev.message.content) ? ev.message.content : [];
    if (ev.type === 'assistant') {
      for (const b of blocks) {
        if (b.type === 'tool_use') uses.push({ id: b.id, name: b.name, input: b.input || {} });
        if (b.type === 'text') lastText = b.text;
      }
    } else if (ev.type === 'user') {
      for (const b of blocks) {
        if (b.type === 'tool_result') {
          const c = Array.isArray(b.content) ? b.content.map((x) => x.text || '').join('') : String(b.content || '');
          results.push({ id: b.tool_use_id, error: !!b.is_error, text: c });
        }
      }
    }
    if (ev.type === 'result' || (typeof ev.result === 'string' && 'total_cost_usd' in ev)) {
      final = typeof ev.result === 'string' ? ev.result : final;
      if (typeof ev.total_cost_usd === 'number') cost = ev.total_cost_usd;
    }
  }
  return { text: final !== null && final !== '' ? final : lastText, uses, results, cost };
}

module.exports = { checkContract, readStream, CHECKS };
