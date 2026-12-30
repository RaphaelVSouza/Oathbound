#!/usr/bin/env node
'use strict';
// Extracts each human prompt from the main chain of transcripts (projects/**/*.jsonl) and what the agent
// did until the next prompt: loaded skills (Skill.input.skill) and subagents (Agent.input.subagent_type).
// Writes state/skill-suggest-measurement/sample.json (outside the repository). Does not print prompt content.
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(os.homedir(), '.claude');
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (e.name.endsWith('.jsonl')) files.push(p);
  }
})(path.join(root, 'projects'));

const sample = [];
for (const f of files) {
  let current = null;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain) continue;
    if (o.type === 'user' && !o.isMeta && typeof o.message?.content === 'string') {
      current = { file: path.basename(f), prompt: o.message.content, skills: [], agents: [] };
      sample.push(current);
    } else if (o.type === 'assistant' && current && Array.isArray(o.message?.content)) {
      for (const b of o.message.content) {
        if (b.type !== 'tool_use') continue;
        if (b.name === 'Skill' && b.input?.skill) current.skills.push(b.input.skill);
        if ((b.name === 'Agent' || b.name === 'Task') && b.input?.subagent_type) current.agents.push(b.input.subagent_type);
      }
    }
  }
}
// Out of scope: slash commands, local command output, notifications, and short prompts.
const eligible = sample.filter((a) => {
  const t = a.prompt.trim();
  return t.length >= 15 && !t.startsWith('/') && !t.startsWith('<') && !t.startsWith('Caveman mode');
});
const dir = path.join(root, 'state', 'skill-suggest-measurement');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'sample.json'), JSON.stringify(eligible));
const count = (k) => { const m = {}; for (const a of eligible) for (const n of a[k]) m[n] = (m[n] || 0) + 1; return m; };
console.log(JSON.stringify({
  total_prompts: sample.length, eligible_prompts: eligible.length,
  with_skill: eligible.filter((a) => a.skills.length).length, with_agent: eligible.filter((a) => a.agents.length).length,
  skills: count('skills'), agents: count('agents'),
}, null, 1));
