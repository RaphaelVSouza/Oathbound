'use strict';
// Skill suggestion hook test. Run: node test/hooks/skill-suggest.test.js
// Offline: transport is injected. No real Jev calls.
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-suggest-'));
process.env.SKILL_SUGGEST_LOG_DIR = path.join(tmp, 'log');
const { loadCatalog, buildQuestions, decide, suggest, shuffle, frontmatter,
  loadSubagents, buildSubagentQuestions, decideSubagent, suggestSubagent, SUB_PROB_THRESHOLD, SUB_NOUL_HIGH, SUB_NOUL_LOW, CONFUSED_PAIRS } = require(path.join(__dirname, '..', '..', 'claude', 'hooks', 'skill-suggest.js'));

const write = (rel, text) => {
  const file = path.join(tmp, 'home', rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

try {
  // Frontmatter: single line, folded block (>-), and quotes.
  assert.deepStrictEqual(frontmatter('---\nname: a\ndescription: Does A.\n---\nbody'), { name: 'a', description: 'Does A.' });
  assert.deepStrictEqual(frontmatter('---\nname: b\ndescription: >-\n  Does B\n  on two lines.\n---\n'), { name: 'b', description: 'Does B on two lines.' });
  assert.strictEqual(frontmatter('no frontmatter'), null);

  // Catalog: local skills, plugin (latest version only), and ignored `_disabled`.
  write('skills/grill-me/SKILL.md', '---\nname: grill-me\ndescription: Interview.\n---\n');
  write('skills/_disabled/old/SKILL.md', '---\nname: old\ndescription: Must not be included.\n---\n');
  write('plugins/cache/mkt/plug/0.9.0/skills/x/SKILL.md', '---\nname: x\ndescription: Old version.\n---\n');
  write('plugins/cache/mkt/plug/0.10.0/skills/x/SKILL.md', '---\nname: x\ndescription: New version.\n---\n');
  const cat = loadCatalog(path.join(tmp, 'home'));
  assert.deepStrictEqual([...cat.keys()].sort(), ['grill-me', 'plug:x']);
  assert.strictEqual(cat.get('plug:x'), 'New version.');

  // Shuffle: deterministic per seed, preserves the set, changes with the seed.
  const names = Array.from({ length: 30 }, (_, i) => `s${i}`);
  assert.deepStrictEqual(shuffle(names, 'p1'), shuffle(names, 'p1'));
  assert.deepStrictEqual(shuffle(names, 'p1').slice().sort(), names.slice().sort());
  assert.notDeepStrictEqual(shuffle(names, 'p1'), shuffle(names, 'p2'));

  // Questions: one `choice` with all skills and two `noul`.
  const q = buildQuestions(cat, 'prompt');
  assert.strictEqual(q.skill.type, 'choice');
  assert.deepStrictEqual(Object.keys(q.skill.criteria).sort(), ['grill-me', 'plug:x']);
  assert.strictEqual(q.action.type, 'noul');
  assert.strictEqual(q.naming.type, 'noul');

  // Threshold-based decision.
  const answer = (skill, conf, action, naming) => ({ answers: {
    skill: { type: 'choice', choice: skill, confidence: conf },
    action: { type: 'noul', noul: action },
    naming: { type: 'noul', noul: naming },
  } });
  assert.strictEqual(decide(answer('grill-me', 0.9, 0.8, 0.1), cat).suggest, true);
  assert.strictEqual(decide(answer('grill-me', 0.9, 0.1, 0.1), cat).suggest, false, 'no skill wanted');
  assert.strictEqual(decide(answer('grill-me', 0.9, 0.1, 0.6), cat).suggest, true, 'naming suffices');
  assert.strictEqual(decide(answer('grill-me', 0.3, 0.9, 0.9), cat).suggest, false, 'low probability');
  assert.strictEqual(decide(answer('made-up', 0.9, 0.9, 0.9), cat).suggest, false, 'skill outside the catalog');
  assert.strictEqual(decide({ answers: {} }, cat), null);
  assert.strictEqual(decide(null, cat), null);
  assert.strictEqual(decide(answer('grill-me', 'x', 0.9, 0.9), cat), null, 'nonnumeric field');

  // suggest: fake transport.
  const fetchImpl = (response, ok = true) => async () => ({ ok, json: async () => response });
  const base = { catalog: cat, key: 'k' };
  (async () => {
    const prompt = 'grill me about the migration plan';
    const s = await suggest(prompt, { ...base, fetchImpl: fetchImpl(answer('grill-me', 0.9, 0.8, 0.1)) });
    assert.strictEqual(s.skill, 'grill-me');
    assert.match(s.context, /<skill_relevance>[\s\S]*grill-me[\s\S]*<\/skill_relevance>/);

    // Missing key, short prompt, slash command, HTTP error, network failure, invalid response: nothing.
    assert.strictEqual(await suggest(prompt, { ...base, key: '', fetchImpl: fetchImpl(answer('grill-me', 0.9, 1, 1)) }), null);
    assert.strictEqual(await suggest('hi', { ...base, fetchImpl: fetchImpl(answer('grill-me', 0.9, 1, 1)) }), null);
    assert.strictEqual(await suggest('/grill-me migration plan', { ...base, fetchImpl: fetchImpl(answer('grill-me', 0.9, 1, 1)) }), null);
    assert.strictEqual(await suggest(prompt, { ...base, fetchImpl: fetchImpl({}, false) }), null);
    await assert.rejects(suggest(prompt, { ...base, fetchImpl: async () => { throw new Error('network'); } }));
    assert.strictEqual(await suggest(prompt, { ...base, fetchImpl: fetchImpl({ garbage: 1 }) }), null);

    // Secret is redacted before leaving; the log does not store the prompt.
    let body = '';
    const spy = async (_u, options) => { body = options.body; return { ok: true, json: async () => answer('grill-me', 0.9, 0.9, 0.9) }; };
    await suggest('use key sk-abcdefghijklmnop1234 to interview me', { ...base, fetchImpl: spy });
    assert.ok(!body.includes('sk-abcdefghijklmnop1234'), 'secret leaked in body');
    assert.ok(body.includes('"model":"jev-1.14.0"'));
    const log = fs.readFileSync(path.join(tmp, 'log', 'skill-suggest.jsonl'), 'utf8');
    assert.ok(!log.includes('interview'), 'prompt in log');
    assert.ok(log.split('\n').filter(Boolean).every((l) => JSON.parse(l).model === 'jev-1.14.0'));

    // Subagent mode.
    write('agents/reviewer-x.md', '---\nname: reviewer-x\ndescription: Reviews code.\n---\n');
    write('agents/b.md', '---\nname: b\ndescription: Does B.\n---\n');
    const sub = loadSubagents(path.join(tmp, 'home'));
    assert.strictEqual(sub.size, 7, 'test catalog: 2 local + 5 built-in');
    const real = loadSubagents(path.join(__dirname, '..', '..', 'claude'));
    assert.ok(['Explore', 'Plan', 'general-purpose', 'claude-code-guide', 'statusline-setup'].every((n) => real.has(n)));
    const qs = buildSubagentQuestions(sub, 'prompt');
    assert.strictEqual(Object.values(qs).filter((x) => x.type === 'choice').length, 1);
    assert.strictEqual(Object.values(qs).filter((x) => x.type === 'noul').length, sub.size);
    assert.strictEqual(Object.keys(qs.subagent.criteria).length, sub.size + 1, 'catalog plus inline');
    assert.ok(qs.subagent.criteria.inline.includes('without delegation'));
    assert.ok(!qs.noul_inline, 'no Noul for inline');
    assert.ok(!qs.action && !qs.naming);
    assert.strictEqual(qs.noul_reviewer_x.instructions, 'Should this request be delegated to subagent reviewer-x?');
    assert.strictEqual(qs.noul_reviewer_x.criteria.true.does, 'Reviews code.');
    assert.ok(Array.isArray(qs.noul_reviewer_x.criteria.false.does_not));
    assert.ok(Object.values(qs).filter((x) => x.type === 'noul').every((x) => typeof x.criteria.true.does === 'string' && x.criteria.false.does_not.length === 1));
    assert.deepStrictEqual(Object.keys(CONFUSED_PAIRS).sort(), ['Explore', 'assayer', 'claude-code-guide', 'general-purpose', 'scholar', 'scout', 'sentinel', 'smith']);
    const withPair = buildSubagentQuestions(new Map([['smith', 'Implements.'], ['general-purpose', 'Generic.']]), 'prompt');
    assert.strictEqual(withPair.noul_smith.criteria.false.does_not[0], 'Request suited to general-purpose: Generic.');
    assert.ok(Object.keys(qs).every((k) => /^[A-Za-z0-9_]+$/.test(k)));
    const ranked = (name, conf, noul) => ({ answers: {
      subagent: { type: 'choice', choice: name, confidence: 0, probabilities: { [name]: conf } },
      [`noul_${name.replace(/[^A-Za-z0-9]/g, '_')}`]: { type: 'noul', noul },
    } });
    assert.ok(SUB_PROB_THRESHOLD === 0.5 && SUB_NOUL_HIGH === 0.7 && SUB_NOUL_LOW === 0.3);
    assert.deepStrictEqual(decideSubagent(ranked('reviewer-x', 0.9, 0.8), sub), { subagent: 'reviewer-x', prob: 0.9, noul: 0.8, band: 'high', suggest: true });
    const edge = decideSubagent(ranked('reviewer-x', 0.9, 0.7), sub);
    assert.ok(edge.band === 'high' && edge.suggest === true, 'inclusive 0.7 suggests');
    const middle = decideSubagent(ranked('reviewer-x', 0.9, 0.69), sub);
    assert.ok(middle.band === 'middle' && middle.suggest === false, '0.69 stays silent in middle band');
    assert.strictEqual(decideSubagent(ranked('reviewer-x', 0.9, 0.31), sub).band, 'middle');
    const low = decideSubagent(ranked('reviewer-x', 0.9, 0.3), sub);
    assert.ok(low.band === 'low' && low.suggest === false, 'inclusive 0.3 stays silent');
    const inlineDecision = decideSubagent({ answers: { subagent: { choice: 'inline', probabilities: { inline: 0.99 } } } }, sub);
    assert.deepStrictEqual(inlineDecision, { subagent: 'inline', prob: 0.99, noul: null, inline: true, suggest: false });
    assert.strictEqual(decideSubagent(ranked('reviewer-x', 0.4, 0.8), sub).suggest, false, 'low confidence');
    assert.strictEqual(decideSubagent(ranked('reviewer-x', 0.9, 0.4), sub).suggest, false, 'noul in middle band');
    assert.strictEqual(decideSubagent(ranked('Explore', 0.5, 0.7), sub).suggest, true, 'inclusive probability');
    assert.strictEqual(decideSubagent(ranked('reviewer-x', 0.9, 0.4), sub, { high: 0.4 }).suggest, true, 'custom threshold');
    assert.strictEqual(decideSubagent(ranked('made-up', 0.9, 0.9), sub).suggest, false);
    assert.strictEqual(decideSubagent({ answers: {} }, sub), null);
    assert.strictEqual(decideSubagent({ answers: { subagent: { choice: 'Plan', probabilities: { Plan: 0.9 } } } }, sub), null, 'no noul');
    const choiceWithoutProb = ranked('reviewer-x', undefined, 1);
    choiceWithoutProb.answers.subagent.confidence = 1;
    choiceWithoutProb.answers.subagent.probabilities = { Plan: 0.95 };
    assert.strictEqual(decideSubagent(choiceWithoutProb, sub), null, 'confidence and another agent probability do not replace the selected probability');
    const otherHighNoul = ranked('reviewer-x', 0.9, 0.3);
    otherHighNoul.answers.noul_Plan = { type: 'noul', noul: 1 };
    assert.strictEqual(decideSubagent(otherHighNoul, sub).suggest, false, 'uses only the selected candidate Noul');
    const subDeps = { catalog: sub, key: 'k' };
    const subPrompt = 'review the database migration diff';
    const suggestion = await suggestSubagent(subPrompt, { ...subDeps, fetchImpl: fetchImpl(ranked('reviewer-x', 0.9, 0.9)) });
    assert.strictEqual(suggestion.subagent, 'reviewer-x');
    assert.match(suggestion.context, /<subagent_relevance>\nPossibly suitable subagent: reviewer-x\. Ignore if it does not match\.\n<\/subagent_relevance>/);
    assert.strictEqual(await suggestSubagent(subPrompt, { ...subDeps, fetchImpl: fetchImpl(ranked('reviewer-x', 0.2, 0.9)) }), null);
    const mustNotCallJev = async () => assert.fail('ineligible request called Jev');
    const noCallDeps = { ...subDeps, fetchImpl: mustNotCallJev };
    assert.strictEqual(await suggestSubagent(subPrompt, { ...noCallDeps, key: '' }), null);
    assert.strictEqual(await suggestSubagent('hi', noCallDeps), null);
    assert.strictEqual(await suggestSubagent('/x review the migration diff', noCallDeps), null);
    assert.strictEqual(await suggestSubagent(subPrompt, {
      ...noCallDeps, catalog: new Map([['Plan', sub.get('Plan')]]),
    }), null, 'catalog without enough candidates');
    assert.strictEqual(await suggestSubagent(subPrompt, { ...subDeps, fetchImpl: fetchImpl({}, false) }), null);
    assert.strictEqual(await suggestSubagent(subPrompt, { ...subDeps, fetchImpl: fetchImpl({ garbage: 1 }) }), null);
    await assert.rejects(suggestSubagent(subPrompt, { ...subDeps, fetchImpl: async () => { throw new Error('network'); } }));
    let subBody = '';
    const subSpy = async (_u, options) => { subBody = options.body; return { ok: true, json: async () => ranked('reviewer-x', 0.9, 0.9) }; };
    await suggestSubagent('use sk-abcdefghijklmnop1234 to review the diff', { ...subDeps, fetchImpl: subSpy });
    assert.ok(!subBody.includes('sk-abcdefghijklmnop1234'));
    const subLog = fs.readFileSync(path.join(tmp, 'log', 'skill-suggest.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.mode === 'subagent');
    const inlineResponse = { answers: { subagent: { choice: 'inline', probabilities: { inline: 0.9 } } } };
    assert.strictEqual(await suggestSubagent(subPrompt, { ...subDeps, fetchImpl: fetchImpl(inlineResponse) }), null, 'silent inline');
    assert.strictEqual(await suggestSubagent(subPrompt, { ...subDeps, fetchImpl: fetchImpl(ranked('reviewer-x', 0.9, 0.5)) }), null, 'silent middle band');
    const subLog2 = fs.readFileSync(path.join(tmp, 'log', 'skill-suggest.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.mode === 'subagent');
    assert.ok(subLog2.some((l) => l.inline === true), 'log with inline');
    assert.ok(subLog2.some((l) => l.band === 'middle'), 'log with middle band');
    assert.ok(subLog2.some((l) => l.band === 'high'), 'log with high band');
    assert.ok(!JSON.stringify(subLog2).includes('migration'), 'prompt in log');
    assert.ok(subLog.length >= 1);
    assert.ok(!JSON.stringify(subLog).includes('migration'), 'prompt in log');
    assert.ok(!JSON.stringify(subLog).includes('diff'), 'prompt in log');

    // Real process: no key and invalid stdin exits 0 without stdout.
    const env = { ...process.env, JEV_API_KEY: '', SKILL_SUGGEST_HOME: path.join(tmp, 'home') };
    for (const input of [JSON.stringify({ prompt }), 'not json', '']) {
      const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'claude', 'hooks', 'skill-suggest.js')], { input: input, env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0);
      assert.strictEqual(r.stdout, '');
    }
    console.log('skill-suggest: ok');
    fs.rmSync(tmp, { recursive: true, force: true });
  })().catch((e) => { console.error(e); process.exitCode = 1; });
} catch (e) {
  console.error(e);
  process.exitCode = 1;
}
