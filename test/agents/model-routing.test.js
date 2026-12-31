'use strict';

// Offline instruction contracts. These do not execute agents or prove runtime routing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const runnerGuidance = Object.fromEntries(
  ['codex', 'claude', 'agy'].map(runner => [runner, read(`skills/oathkeeper/references/${runner}.md`)]),
);
const workflow = read('skills/oathkeeper/references/workflow.md');
const delegation = read('skills/oathkeeper/references/delegation.md');
const skillVariants = {
  portable: read('skills/oathkeeper/SKILL.md'),
  claude: read('skills/oathkeeper/SKILL.claude.md'),
  agy: read('skills/oathkeeper/SKILL.agy.md'),
  codex: read('skills/oathkeeper/SKILL.codex.md'),
};
test('short native-session entrypoint', () => {
  const variants = ['SKILL.md', 'SKILL.claude.md', 'SKILL.agy.md', 'SKILL.codex.md'];
  let common;
  for (const file of variants) {
    const source = read(`skills/oathkeeper/${file}`);
    assert.ok(source.trimEnd().split('\n').length <= 65, `${file}: entrypoint exceeds 65 lines`);
    const [frontmatter, body] = source.slice(4).split('\n---\n');
    assert.doesNotMatch(frontmatter, /^(?:allowed-tools|tools|context):/m, file);
    const core = body.replace(/^Read \[runner guidance\].*\n/m, '').trim();
    common ??= core;
    assert.equal(core, common, file);
  }
});

const roles = ['scout', 'scholar', 'scribe', 'smith', 'assayer', 'sentinel', 'breaker', 'witness'];

function section(profile, heading) {
  const start = profile.indexOf(heading + '\n');
  assert.notEqual(start, -1, `Missing ${heading}`);
  return profile.slice(start + heading.length + 1).split(/\n#{2,3} /)[0].trim();
}


test('delegation policy preserves the adaptive safety and reporting contract', () => {
  const shared = section(delegation, '### Adaptive selection');
  for (const role of roles) assert.ok(delegation.includes("`" + role + "`"), role);
  // Safety clauses are release contracts, independent of provider wording.
  assert.match(shared, /User\/project pins, organization restrictions, environment-forced settings/);
  assert.match(shared, /Never skip required review or security steps/);
  assert.match(shared, /Allow at most one escalation per subtask across all children/);
  assert.match(shared, /Smith still stops after two identical errors/);
  assert.match(shared, /missing access,[\s\S]*not escalation/);
  assert.match(shared, /runtime metadata, not subagent self-identification/);
  assert.match(shared, /\*\*Routing\*\* .*role, tier, requested model, requested or inherited effort, reason, and attempt \(1 or 2\)/);
  assert.match(shared, /\*\*Routing result\*\* .*observed model and effort .*`unverified`.*fallback reason/);
  assert.match(shared, /For `smith` and `witness`, number acceptance criteria .*one verdict per criterion/);
  assert.match(shared, /For other roles, ask for their standard receipt/);
});

test('workflow reference preserves the formatted plans and numbered final report', () => {
  const messagesHeading = '### User-facing messages';
  const messages = section(workflow, messagesHeading);
  assert.doesNotMatch(messages, /^\s*```/m);
  assert.match(messages, /^\*\*PLAN\*\*\n\n1\. /m);
  assert.match(messages, /^\*\*USER GATES\*\* /m);
  assert.match(messages, /main-session-only plan, use \*\*TASK\*\*, \*\*STEPS\*\* as a numbered list, and \*\*USER GATES\*\*/);
  const shared = section(workflow, '## 7. Final report');
  assert.doesNotMatch(shared, /^\s*```/m);
  for (const label of ['RESULT', 'AGENTS', 'VALIDATIONS', 'ENVIRONMENT', 'PENDING']) {
    assert.match(shared, new RegExp(`^\\*\\*${label}\\*\\*`, 'm'));
  }
  assert.match(shared, /^- \*\*A01\*\* /m);
  assert.match(shared, /^- \*\*V01\*\* \*\*PASS\|FAIL\|SKIP\*\* /m);
  assert.match(shared, /^- \*\*P01\*\* \*\*decision\|risk\|blocked\*\* .*\*\*Recommendation\*\*/m);
  assert.match(shared, /When the evidence supports a next step, include a \*\*Recommendation\*\*/);
  assert.match(messages, /Use the host question tool when available and suitable; otherwise ask in Markdown/);
  assert.match(messages, /Keep dependent work paused until the user explicitly answers/);
  assert.match(messages, /An acknowledgment, timeout, or empty reply leaves the decision open/);
  assert.match(messages, /Use one host checklist for multi-step work with meaningful milestones when the tool is available/);
  assert.match(messages, /Update it as steps start, finish, or change/);
  assert.match(messages, /If the tool is unavailable, use a short Markdown checklist/);
  assert.match(messages, /A checklist records progress\. Follow the separate approval rules/);
  assert.match(shared, /An empty field is `none`/);
  assert.match(shared, /mark it `SKIP`/);
  assert.match(shared, /Include requested work that remains blocked/);
  assert.match(shared, /Carry only unresolved items into PENDING/);
  assert.match(shared, /Order PENDING by dependency/);
  assert.match(shared, /after P01/);
  assert.match(workflow, /is the confirmation: do\s+not ask again/);
  assert.match(workflow, /only for actions the user did not request/);
});

test('one role can use different complexity tiers without duplicating role definitions', () => {
  for (const [runner, profile] of Object.entries(runnerGuidance)) {
    const provider = section(profile, '### Provider selection');
    const rows = provider.split('\n').filter(line => /^\| /.test(line)).slice(1);
    const preference = term => rows.find(row => row.toLowerCase().includes(term))?.split('|').map(s => s.trim());
    const routine = preference('routine');
    const standard = preference('standard');
    const complex = preference('complex') || preference('deep cross-system');
    assert.ok(routine && standard && complex, runner);
    assert.notEqual(routine[2], standard[2], runner);
    assert.notDeepEqual(standard.slice(2, 4), complex.slice(2, 4), runner);
    // Scribe stays one role; release notes and architecture are task classifications.
    const agentDir = runner === 'codex' ? 'codex/agents' : runner === 'claude' ? 'claude/agents' : 'agy/config/agents';
    const files = fs.readdirSync(path.join(root, agentDir));
    assert.equal(files.filter(file => file.startsWith('scribe.')).length, 1);
  }
});

test('runner adapters retain capability checks instead of inventing invocation support', () => {
  assert.match(section(runnerGuidance.codex, '### Checklist tool'), /`update_plan` only when exposed and allowed.*In Plan mode.*Markdown fallback/);
  assert.match(section(runnerGuidance.codex, '### Subagent permissions'), /inherit the parent session's sandbox.*read-only sandbox and approvals disabled/s);
  assert.match(section(runnerGuidance.claude, '### Checklist tool'), /`TaskCreate`.*`TaskUpdate`.*`TodoWrite`/);
  assert.match(section(runnerGuidance.agy, '### Checklist tool'), /`update_steps` when exposed/);
  assert.match(section(runnerGuidance.codex, '### Question tool'), /`request_user_input`.*`request_user_input_async`/);
  assert.match(section(runnerGuidance.claude, '### Question tool'), /`AskUserQuestion`/);
  assert.match(section(runnerGuidance.agy, '### Question tool'), /`ask_question`/);
  for (const role of roles) {
    assert.doesNotMatch(read(`codex/agents/${role}.toml`), /^(model|model_reasoning_effort)\s*=/m);
  }
  assert.match(runnerGuidance.codex, /fork_turns="none"/);
  assert.match(runnerGuidance.claude, /model alias, not a full version ID or inherit/);
  assert.match(runnerGuidance.claude, /per-invocation effort requires Claude Code v2\.1\.292/);
  assert.match(runnerGuidance.agy, /session model slugs do not prove child invocation support/);
  assert.match(runnerGuidance.agy, /tier-only invocation support, request flash for routine and pro for/);
  assert.match(runnerGuidance.agy, /Without a child effort field, retain inherited effort/);
  assert.match(runnerGuidance.agy, /Orchestrator has fixed effort/);
  for (const role of roles) {
    const frontmatter = read(`agy/config/agents/${role}.md`).split('---')[1];
    assert.doesNotMatch(frontmatter, /^(effort|reasoning_effort):/m);
    assert.doesNotMatch(frontmatter, /^model:.*gemini-4-/m);
  }
});

test('workflow stays autonomous on clear bounded work and avoid unnecessary rounds', () => {
  const approval = section(workflow, '### Approval proportional to scope');
  assert.match(approval, /Check mandatory approval before deciding to proceed autonomously/);
  assert.match(approval, /If no mandatory approval applies, proceed without waiting for plan OK/);
  assert.match(approval, /counts every agent started for the task across all rounds, including replacements/);
  assert.match(approval, /Following up with an existing agent uses no additional slot/);
  assert.match(section(workflow, '### Review triggers'), /final snapshot, numbered criteria, and allowed checks.*different agent from the implementer.*failed and skipped criteria in PENDING/);
  assert.match(section(workflow, '### Review evidence and fixes'), /same snapshot.*Recheck the affected findings against the updated diff/s);
  assert.match(section(workflow, '### Test review in the daily workflow'), /assertions would fail if the behavior regressed/);
  assert.match(section(workflow, '### Checkpoints and ownership'), /disjoint write scopes.*reconcile agent status and the current diff/s);
  assert.match(workflow, /not mandatory separate subagent spawns/);
  assert.match(workflow, /never ask permission for required local checks/i);
});

test('oathkeeper keeps dependent work in the main session and preserves review gates', () => {
  for (const [variant, content] of Object.entries(skillVariants)) {
    const triage = section(content, '## Triage');
    assert.match(triage, /Keep causally dependent work in the main session by default/, variant);
    assert.match(triage, /targeted searches, focused reads, or batched checks before delegating/, variant);
    assert.match(triage, /are not delegation triggers on their own/, variant);
    assert.match(triage, /genuinely independent scope, a concrete need to isolate context/, variant);
    assert.match(triage, /Default CAP: four children started per task, including replacements/, variant);
    assert.doesNotMatch(triage, /Delegate the edit to `smith` even when it is simple|200\+ lines/, variant);
    const verification = section(content, '## Approvals and verification');
    for (const role of ['assayer', 'sentinel', 'breaker', 'witness']) assert.ok(verification.includes("`" + role + "`"), role);
    assert.match(verification, /`witness` when independent acceptance is requested, required, or warranted by risk/);
    assert.match(verification, /same snapshot.*recheck affected criteria after changes/);
  }
});

test('OpenCode accounts for required verification separately and reuses completed reviews', () => {
  const content = read('skills/oathkeeper/SKILL.opencode.md');
  const budget = section(content, '## Delegation budget');
  assert.match(budget, /Default optional CAP: four children started per task across all rounds, including replacements/);
  assert.match(budget, /required verification separately.*Reserve those calls even when the optional CAP is exhausted/);
  assert.match(budget, /A follow-up reuses a child slot.*at most two same-child follow-up attempts per task across both budgets/);
  assert.match(budget, /`HANDOFF`.*remaining scope in the original budget.*one required replacement per verification assignment/);
  assert.match(budget, /Explicit user, project, and host limits always apply.*if required verification is still blocked, report it in `PENDING`/);
  const verification = section(content, '## Approvals and verification');
  assert.match(verification, /Present a plan and wait for explicit approval.*work beyond the applicable budget/);
  for (const role of ['assayer', 'sentinel', 'breaker', 'witness']) assert.ok(verification.includes("`" + role + "`"), role);
  assert.match(verification, /`sentinel` for changes touching user input, authentication, authorization, secrets, SQL, shell, deserialization, uploads, networking, dependency manifests or lockfiles, or CI workflows/);
  assert.match(verification, /if the user permits it, since the audit sends the dependency list to the registry/);
  assert.match(verification, /one Assayer pass and one Sentinel pass per finished change.*Never review an unchanged diff again.*reuse the reviewer.*focused recheck/);
  assert.match(content, /A finding tagged \[handoff:sentinel\].*regardless of the other review triggers/);
  assert.match(content, /report optional slots used, required children started, and follow-up attempts separately/);
  assert.match(workflow, /\*\*CAP\*\* Planned counts and limits under the active delegation policy/);
  assert.match(read('skills/oathkeeper/references/report-examples.md'), /For OpenCode.*Optional children: 1 of 4; required children: 0; follow-up attempts: 0 of 2/);
});

test('workflow reference preserves request-reading and handoff rules', () => {
  const reading = section(workflow, '### Reading requests');
  assert.match(reading, /two plausible readings[\s\S]*ask one short question first/);
  assert.match(reading, /name the conflict in one line, take the safer and more reversible reading/);
  assert.match(reading, /state in one line what will and will not be deleted/);
  assert.match(reading, /do only the non-destructive part and ask about deletion in the same turn/);
  assert.match(reading, /applies only to the conflicting item; named actions without a conflict keep the confirmation gate/);
  assert.match(reading, /approves exactly those options/);
  assert.match(reading, /longer than about 30 seconds/);
  const limits = section(workflow, '### Limits and handoffs');
  assert.match(limits, /outside the current repository[\s\S]*stop changing code/);
  assert.match(limits, /do not simulate it[\s\S]*`blocked` in PENDING/);
  assert.match(limits, /After a second identical failure, stop and report the diagnosis/);
  assert.match(workflow, /After pushing a release tag, confirm that its CI workflow run started/);
  assert.match(workflow, /With no agents spawned, write \*\*AGENTS\*\* none \(main session only\)/);
});

test('all subagents have emoji-free standardized contracts, batching rules, and expected isolation', () => {
  const { run } = require('./sync.js');
  assert.deepEqual(run(), [], 'all 3 runners must stay synchronized with common-rules.json');
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const envelopeContracts = [
    /^AGENT:\s+/m,
    /^SCOPE:\s+/m,
    /^STATUS:\s+DONE \| PARTIAL \| BLOCKED/m,
    /^CONFIDENCE:\s+HIGH \| MEDIUM \| LOW/m,
    /^GAPS:\s+/m,
  ];
  const requiredContracts = {
    scout: [/ANSWER:/, /EVIDENCE:/, /CONFIRMED\|REFUTED\|INCONCLUSIVE/, /TOTALS:/],
    scholar: [/ANSWER:/, /SOURCES:/],
    smith: [/FILES:/, /ACCEPTANCE:/],
    witness: [/ACCEPTANCE:/, /C1 PASS\|FAIL\|SKIP/, /final revision or diff/],
    scribe: [/MODE:/, /FILES:/],
    assayer: [/BUG \[CRITICAL\|HIGH\|MEDIUM\|LOW\]/, /RISK \[CRITICAL\|HIGH\|MEDIUM\|LOW\]/, /NIT/, /QUESTION/, /totals:.*BUG.*RISK.*NIT.*QUESTION/, /COVERAGE:/, /No issues\./],
    sentinel: [/CRITICAL/, /HIGH/, /MEDIUM/, /LOW/, /CWE-862/, /CWE-863/, /\bCONFIRMED\b/, /\bLIKELY\b/, /\bPOSSIBLE\b/, /CONDITION:/, /IMPACT:/, /FIX:/, /EVIDENCE:/, /SCORE:/, /totals:.*CRITICAL.*HIGH.*MEDIUM.*LOW/, /COVERAGE:/, /No findings in scope\./],
    breaker: [/RESULT: PASS \| FAIL \| none/, /ENVIRONMENT:/, /FLOW:/, /CONSOLE:/, /NETWORK:/, /EVIDENCE:/, /\.scratch\/breaker\//],
  };
  for (const role of roles) {
    const files = [
      read(`claude/agents/${role}.md`),
      read(`agy/config/agents/${role}.md`),
      read(`codex/agents/${role}.toml`),
    ];
    for (const content of files) {
      assert.doesNotMatch(content, emojiRe, `${role} must not contain emojis`);
      assert.doesNotMatch(content, /^(?:NOTE|PENDING):/m, `${role} must not use legacy NOTE/PENDING fields`);
      assert.doesNotMatch(content, /CWE-285|No security vulnerabilities found in scope/, `${role} must not use legacy sentinel CWE-285 or absence claim`);
      assert.match(content, /\bparallel\b/i, `${role} should batch independent operations`);
      for (const re of envelopeContracts) {
        assert.match(content, re, `${role} missing ADR-0010 envelope marker ${re}`);
      }
      for (const re of requiredContracts[role]) {
        assert.match(content, re, `${role} missing standardized contract marker ${re}`);
      }
    }
  }
  for (const roRole of ['scout', 'assayer', 'sentinel', 'scholar']) {
    const role = read(`codex/agents/${roRole}.toml`);
    assert.match(role, /read-only/i, roRole);
    assert.doesNotMatch(role, /^(sandbox_mode|web_search)\s*=/m, roRole);
  }
});

test('all runners preserve E1-E6 subagent alignment and orchestrator receipt gates', () => {
  const confLine = 'CONFIDENCE (envelope): HIGH = every claim is backed by evidence read or executed in this call; MEDIUM = some claims rest on inference or unread context; LOW = mostly inference or incomplete evidence. Never HIGH when STATUS is PARTIAL.';
  const gapsLine = 'GAPS is never "none" when STATUS is PARTIAL or BLOCKED.';
  const smithGapsLine = '`GAPS` is never "none" when `STATUS` is `PARTIAL` or `BLOCKED`.';
  const plainLine = 'Respond in plain text: no code fence, no heading, no preamble, and no emojis. The receipt block shown here is only an example.';
  const count = (text, needle) => text.split(needle).length - 1;

  for (const file of ['claude/agents/assayer.md', 'agy/config/agents/assayer.md']) {
    const content = read(file);
    assert.equal(content.split('\n')[0], '---', `${file} must start with --- at col 0`);
    assert.doesNotMatch(content, /^ +---$/m, `${file} must not indent frontmatter delimiters`);
  }

  for (const role of roles) {
    for (const file of [`claude/agents/${role}.md`, `agy/config/agents/${role}.md`, `codex/agents/${role}.toml`]) {
      const content = read(file);
      assert.equal(count(content, confLine), 1, `${file} CONFIDENCE rubric count`);
      if (['smith', 'scribe', 'breaker', 'witness'].includes(role)) {
        const expectedGapsLine = role === 'smith' ? smithGapsLine : gapsLine;
        assert.equal(count(content, expectedGapsLine), 1, `${file} GAPS never-none count`);
        assert.doesNotMatch(content, /Return only the receipt block/, `${file} legacy receipt phrasing`);
      } else {
        assert.equal(count(content, gapsLine), 0, `${file} should not duplicate GAPS never-none line`);
      }
      if (['scout', 'scholar', 'smith', 'scribe', 'breaker', 'witness'].includes(role)) {
        assert.equal(count(content, plainLine), 1, `${file} plain-text line count`);
      }
    }
  }

  for (const file of ['claude/agents/sentinel.md', 'agy/config/agents/sentinel.md', 'codex/agents/sentinel.toml']) {
    const content = read(file);
    assert.ok(content.includes('Envelope CONFIDENCE is the agent\'s certainty about the whole output; the finding tag [CONFIRMED|LIKELY|POSSIBLE] is the proof level of one finding. Do not mix them.'), `${file} confidence vs tag`);
    const bands = 'LOW 0.1-3.9, MEDIUM 4.0-6.9, HIGH 7.0-8.9, CRITICAL 9.0-10.0';
    if (file === 'claude/agents/sentinel.md') {
      assert.match(content, /Reference data .* comes from the appsec-reference skill\./);
      assert.match(content, /If it is not in your context, .*set STATUS: PARTIAL and record it in GAPS\./);
      const reference = read('.agents/skills/appsec-reference/SKILL.md');
      assert.ok(reference.includes(bands), 'appsec-reference CVSS bands');
      assert.match(reference, /22, 798, 862 and 863 .*allowed with review; treat them as REVIEW/);
    } else {
      assert.ok(content.includes(bands), `${file} CVSS bands`);
      assert.ok(content.includes('CWE IDs 22, 798, 862 and 863 are "allowed with review" at MITRE'), `${file} MITRE mapping note`);
    }
  }

  for (const file of ['claude/agents/breaker.md', 'agy/config/agents/breaker.md', 'codex/agents/breaker.toml']) {
    const content = read(file);
    assert.ok(content.includes('.gitignore'), `${file} must mention .gitignore`);
    assert.ok(content.includes('EVIDENCE: <persistent path under .scratch/breaker/ for a screen free of sensitive data, or "none">'), `${file} EVIDENCE receipt line`);
    assert.ok(content.includes('SCOPE: <journey and repo commit/build under test>'), `${file} SCOPE receipt line`);
    assert.doesNotMatch(content, /redacted screenshots/i, `${file} must not claim redacted screenshots`);
  }

  for (const file of ['claude/agents/assayer.md', 'agy/config/agents/assayer.md', 'codex/agents/assayer.toml']) {
    assert.ok(read(file).includes('[handoff:sentinel]'), `${file} must document [handoff:sentinel]`);
  }

  const finalReplyLine = 'Always end with a visible plain-text assistant message containing the filled receipt; never stop right after a tool call or with an empty response.';
  for (const role of roles) {
    for (const file of [`claude/agents/${role}.md`, `agy/config/agents/${role}.md`, `codex/agents/${role}.toml`]) {
      const content = read(file);
      assert.equal(count(content, finalReplyLine), 1, `${file} final visible receipt count`);
      assert.doesNotMatch(content, /do not output it/i, `${file} must not suppress output with "do not output it"`);
    }
  }

  for (const [runner, profile] of Object.entries(skillVariants)) {
    assert.ok(profile.includes('Before relying on any receipt, read STATUS, CONFIDENCE, COVERAGE (when present) and GAPS.'), `${runner} receipt gate`);
    assert.ok(profile.includes('An empty reply or a receipt missing an envelope field is unverified: re-request it once, then report it.'), `${runner} empty reply gate`);
    assert.ok(profile.includes('A finding tagged [handoff:sentinel] in an assayer receipt triggers sentinel'), `${runner} handoff trigger`);
  }
});

test('receipt renderer replaces stale rules across runners and is idempotent', t => {
  const { randomUUID } = require('node:crypto');
  const { renderReceiptContracts } = require('../../tools/render-receipt-contracts.cjs');
  const contract = require('../../tools/receipt-contract.json');
  assert.deepEqual(renderReceiptContracts(root), [], 'checked-in instructions must match the contract');

  const rules = {
    ...contract,
    status: 'STATUS: UPDATED',
    receiptGate: contract.receiptGate + ' Verify the revision.',
    openCodeOutcomes: contract.openCodeOutcomes + ' Check the outcomes.',
  };
  const changes = renderReceiptContracts(root, rules);
  assert.equal(changes.length, roles.length * 3 + 5);

  const fixture = path.join(root, '.scratch', 'receipt-contract-' + randomUUID());
  fs.mkdirSync(fixture, { recursive: true });
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  for (const { file, output } of changes) {
    const original = fs.readFileSync(path.join(root, file), 'utf8');
    let expected = roles.some(role => file.endsWith('/' + role + '.md') || file.endsWith('/' + role + '.toml'))
      ? original.replace(contract.status, rules.status)
      : original.replace(contract.receiptGate, rules.receiptGate);
    if (file.endsWith('/SKILL.opencode.md')) {
      assert.match(original, /Keep failed outcomes unresolved and skipped outcomes unverified in PENDING, even when STATUS is DONE\./);
      assert.match(original, /denied before execution as SKIP, blocked\./);
      expected = expected.replace(contract.openCodeOutcomes, rules.openCodeOutcomes);
    }
    assert.notEqual(output, original, file);
    assert.equal(output, expected, file);
    const destination = path.join(fixture, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, output);
  }
  assert.deepEqual(renderReceiptContracts(fixture, rules), []);
});

test('oathkeeper is explicit and loads the policy references only when needed', () => {
  for (const [variant, content] of Object.entries(skillVariants)) {
    assert.match(content, /^name: oathkeeper$/m, variant);
    assert.match(content, /Explicit user invocation only\./, variant);
    assert.match(content, /Activate only on explicit user invocation/, variant);
    assert.match(content, /current native session until the user asks to stop/, variant);
    assert.match(content, /continue permitted work and report required independent checks that could not run in `PENDING`/, variant);
    if (variant !== 'codex') assert.match(content, /^disable-model-invocation: true$/m, variant);
    const links = [...content.matchAll(/\]\(references\/([^)]*)\)/g)].map(match => match[1]);
    assert.deepEqual(links, ['workflow.md', 'delegation.md', 'report-examples.md',
      ...(variant === 'portable' ? [] : [`${variant}.md`])], variant);
    assert.match(section(content, '## Read only when needed'), /before spawning/);
  }
  for (const [runner, heading, constraint] of [
    ['claude', '### Dynamic Workflows', /Count its four agents against the task cap/],
    ['claude', '### MCP startup', /`ToolSearch`.*`WaitForMcpServers`.*`PENDING`/],
    ['agy', '### Dynamic Workflow pilot', /explicitly asks.*remaining agent cap.*preserve successful results by scope/s],
    ['agy', '### Permission tools', /`list_permissions`.*`ask_permission`.*`PENDING`/],
    ['codex', '### Subagent permissions', /read-only sandbox and approvals disabled/],
    ['codex', '### Agent lifecycle', /v2.*`followup_task`.*v1.*`send_input`.*`resume_agent`.*`wait_agent`.*`close_agent`/s],
  ]) {
    const guidance = section(runnerGuidance[runner], heading);
    assert.match(guidance, constraint, runner);
  }
  const openaiYaml = read('skills/oathkeeper/agents/openai.yaml');
  assert.match(openaiYaml, /allow_implicit_invocation: false/);
});

test('delegation briefing carries evidence by reference and a stopping rule', () => {
  const briefing = section(delegation, '### Delegation briefing');
  for (const label of ['Objective', 'Inputs', 'Boundaries', 'Stop', 'Return']) {
    assert.match(briefing, new RegExp(`^- \\*\\*${label}\\*\\*:`, 'm'));
  }
  assert.match(briefing, /path:line.*raw logs/);
  assert.match(briefing, /exact allowed command.*blocker/i);
});
