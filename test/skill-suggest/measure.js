#!/usr/bin/env node
'use strict';
// Measures the suggestion hook (ADR 0001) against actual agent actions in the extract.js sample.
// Sends prompts (redacted, truncated) to Jev: USES external calls. Writes results to
// state/skill-suggest-measurement/result.json, without prompt text. Run: node test/skill-suggest/measure.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const hook = require('../../claude/hooks/skill-suggest.js');
const { redact } = require('../../claude/hooks/redact.js');

const root = path.join(os.homedir(), '.claude');
const dir = path.join(root, 'state', 'skill-suggest-measurement');
const sample = JSON.parse(fs.readFileSync(path.join(dir, 'sample.json'), 'utf8'));
const key = process.env.JEV_API_KEY;
if (!key) { console.error('JEV_API_KEY missing'); process.exit(1); }

const skills = hook.loadCatalog();
const agents = new Map();
const agentsDir = fs.existsSync(path.join(__dirname, '..', '..', 'claude', 'agents'))
  ? path.join(__dirname, '..', '..', 'claude', 'agents')
  : path.join(root, 'agents');
try {
  for (const f of fs.readdirSync(agentsDir)) {
    const fm = hook.frontmatter(fs.readFileSync(path.join(agentsDir, f), 'utf8'));
    if (fm) agents.set(fm.name, fm.description.slice(0, 300));
  }
} catch { /* missing or unreadable directory */ }

// Claude Code built-in subagents (summarized descriptions from the session type list).
agents.set('Explore', 'Read-only search across many files to locate something; returns a conclusion, does not review or audit.');
agents.set('general-purpose', 'Researches complex questions and executes multi-step tasks when searching is not obvious.');
agents.set('Plan', 'Software architect: plans implementation strategy, steps, and trade-offs.');
agents.set('claude-code-guide', 'Answers questions about Claude Code (CLI, hooks, MCP, settings), Agent SDK, and Anthropic API.');

async function ask(prompt, catalog, target) {
  const state = redact(prompt.trim().slice(0, 2000));
  const r = await hook.callJev(state, hook.buildQuestions(catalog, prompt, target), key);
  return hook.decide(r, catalog);
}

(async () => {
  const output = [];
  let i = 0;
  const worker = async () => {
    while (i < sample.length) {
      const k = i++;
      const a = sample[k];
      try {
        const [s, g] = await Promise.all([ask(a.prompt, skills, 'skill'), ask(a.prompt, agents, 'subagent')]);
        output[k] = { skills: a.skills, agents: a.agents, s, g };
      } catch (e) { output[k] = { skills: a.skills, agents: a.agents, error: String(e.message || e) }; }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(output));
  console.log('prompts', output.length, 'errors', output.filter((x) => x.error || !x.s || !x.g).length);
})();
