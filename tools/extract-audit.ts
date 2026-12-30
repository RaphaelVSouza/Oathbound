import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

type Cli = 'claude' | 'codex' | 'agy' | 'antigravity-desktop';
type Kind = 'call' | 'block' | 'audit-error' | 'start' | 'end' | 'invocation';
type Row = Record<string, unknown>;
type Source = { cli: Cli; root: string; path: string; session?: string };
type Event = {
  cli: Cli; type: Kind; timestamp: string; agent: string | null;
  session: string | null; agent_id: string | null; call_id: string | null;
  tool: string | null; attribution: 'confirmed' | 'name-match' | 'unknown';
  child_session?: string;
  child_correlation?: 'confirmed' | 'ambiguous' | 'no_evidence';
  child_evidence?: { method: 'adjacent_creation' | 'same_turn_creation'; source: number; line: number };
  producer?: { name: 'oathbound'; version: string; mode: 'plugin' | null };
  session_id?: string;
  attempt?: true;
  reason?: string;
  origin: { source: number; line: number; index?: number };
};

const token = (value: unknown) =>
  typeof value === 'string' && /^[\w.:-]{1,160}$/.test(value) ? value : null;
const record = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function entries(path: string) {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function auditSources(cli: 'claude' | 'codex', root: string): Promise<Source[]> {
  return (await entries(root))
    .filter(file => file.isFile() && /^agent-audit\.jsonl(?:\.\d+)?$/.test(file.name))
    .map(file => ({ cli, root, path: file.name }));
}

async function transcriptSources(cli: 'agy' | 'antigravity-desktop', root: string): Promise<Source[]> {
  const sources: Source[] = [];
  for (const dir of await entries(join(root, 'brain'))) {
    const session = token(dir.name);
    if (!dir.isDirectory() || !session) continue;
    const path = 'brain/' + session + '/.system_generated/logs/transcript.jsonl';
    try {
      if ((await stat(join(root, path))).isFile()) sources.push({ cli, root, path, session });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return sources;
}

function timestamp(value: unknown) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function inPeriod(time: string, localDate: Intl.DateTimeFormat, from: string, to: string) {
  const parts = localDate.formatToParts(new Date(time));
  const day = ['year', 'month', 'day'].map(part => parts.find(p => p.type === part)?.value).join('-');
  return day >= from && day <= to;
}

async function agyCoverage(root: string, transcripts: Source[],
                           localDate: Intl.DateTimeFormat, from: string, to: string) {
  if (!(await entries(root)).some(file => file.isFile() && file.name === 'history.jsonl')) return null;
  const databases = new Set((await entries(join(root, 'conversations')))
    .filter(file => file.isFile() && file.name.endsWith('.db')).map(file => basename(file.name, '.db')));
  const transcriptIds = new Set(transcripts.map(source => source.session));
  const ids = new Set<string>();
  const counts = { read: 0, invalid: 0, missing_date: 0, outside_period: 0,
    with_id: 0, without_id: 0 };
  const stream = createReadStream(join(root, 'history.jsonl'), { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      counts.read++;
      let row: unknown;
      try { row = JSON.parse(line.trim()); } catch { counts.invalid++; continue; }
      if (!record(row)) { counts.invalid++; continue; }
      const time = new Date(typeof row.timestamp === 'number' ? row.timestamp : NaN);
      if (!Number.isFinite(time.getTime())) { counts.missing_date++; continue; }
      if (!inPeriod(time.toISOString(), localDate, from, to)) { counts.outside_period++; continue; }
      const id = token(row.conversationId);
      if (!id) { counts.without_id++; continue; }
      counts.with_id++;
      ids.add(id);
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  return {
    file: 'antigravity-cli/history.jsonl', ...counts,
    distinct_conversations: ids.size,
    conversations_with_database: [...ids].filter(id => databases.has(id)).length,
    conversations_with_transcript: [...ids].filter(id => transcriptIds.has(id)).length,
  };
}

function readAudit(cli: 'claude' | 'codex', row: Row, time: string, origin: Event['origin'],
                   known: ReadonlySet<string>): Event {
  const agent = token(row.agent);
  const tool = token(row.tool);
  let type: Kind = 'call';
  if (row.error) type = 'audit-error';
  else if (row.blocked === true) type = 'block';
  else if (cli === 'codex' && tool === 'SubagentStart') type = 'start';
  else if (cli === 'codex' && tool === 'SubagentStop') type = 'end';
  const version = record(row.producer) && row.producer.name === 'oathbound'
    ? token(row.producer.version) : null;
  const sessionId = token(row.session_id);
  const reason = type === 'block' ? token(row.reason) : null;
  return {
    cli, type, timestamp: time, agent, session: token(row.session),
    agent_id: token(row.agent_id), call_id: token(row.tool_use_id), tool, origin,
    attribution: agent?.startsWith('oathbound:') && known.has(agent.slice('oathbound:'.length))
      ? 'confirmed' : agent && known.has(agent) ? 'name-match' : 'unknown',
    ...(version ? { producer: { name: 'oathbound' as const, version,
      mode: row.install_mode === 'plugin' ? 'plugin' as const : null } } : {}),
    ...(sessionId ? { session_id: sessionId } : {}),
    ...(version && cli === 'claude' && row.attempt === true && row.install_mode === 'plugin'
      && (type === 'call' || type === 'block') ? { attempt: true as const } : {}),
    ...(reason ? { reason } : {}),
  };
}

function readInvocations(source: Source, row: Row, time: string, origin: Event['origin'],
                         known: ReadonlySet<string>): Event[] {
  if (!Array.isArray(row.tool_calls)) return [];
  const subagentCount = row.tool_calls.filter(
    (call: unknown) => record(call) && call.name === 'invoke_subagent'
  ).length;
  const singleSubagent = subagentCount === 1;
  return row.tool_calls.flatMap((call: unknown, index): Event[] => {
    if (!record(call) || call.name !== 'invoke_subagent') return [];
    const name = record(call.args) ? call.args.TypeName : null;
    const agent = token(typeof name === 'string' ? name.trim().replace(/^"(.+)"$/, '$1') : name);
    return [{
      cli: source.cli, type: 'invocation', timestamp: time, agent, session: source.session ?? null,
      agent_id: null, call_id: token(call.id), tool: 'invoke_subagent',
      child_correlation: singleSubagent ? 'no_evidence' : 'ambiguous',
      attribution: agent && known.has(agent) ? 'name-match' : 'unknown',
      origin: { ...origin, index },
    }];
  });
}

function createdChild(row: Row) {
  if (row.source !== 'MODEL' || row.type !== 'GENERIC' || typeof row.content !== 'string') return null;
  const match = /^Created the following subagent:\s*\{\s*"conversationId"\s*:\s*"([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})"/im
    .exec(row.content);
  return match?.[1].toLowerCase() ?? null;
}

async function extract(source: Source, id: number, groups: Map<Cli, Event[]>,
                       known: ReadonlySet<string>, localDate: Intl.DateTimeFormat, from: string, to: string) {
  const counts = { read: 0, empty: 0, invalid: 0, missing_date: 0, outside_period: 0,
    without_event: 0, with_event: 0, events: 0 };
  const stream = createReadStream(join(source.root, source.path), { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  const isAudit = source.cli === 'claude' || source.cli === 'codex';
  const seenChildren = new Set<string>();
  let pending: {
    event: Event; minStep: number; maxStep: number;
    method: 'adjacent_creation' | 'same_turn_creation';
  } | undefined;
  try {
    for await (const raw of lines) {
      counts.read++;
      const line = raw.trim();
      if (!line) { counts.empty++; continue; }
      let row: unknown;
      try { row = JSON.parse(line); } catch { counts.invalid++; continue; }
      if (!record(row)) { counts.invalid++; continue; }
      if (pending && (Array.isArray(row.tool_calls) ||
          (typeof row.step_index === 'number' && row.step_index > pending.maxStep))) {
        pending = undefined;
      }
      if (!isAudit) {
        const child = createdChild(row);
        if (child && !seenChildren.has(child)) {
          seenChildren.add(child);
          if (pending && typeof row.step_index === 'number' &&
              row.step_index >= pending.minStep && row.step_index <= pending.maxStep &&
              child !== source.session) {
            pending.event.child_session = child;
            pending.event.child_correlation = 'confirmed';
            pending.event.child_evidence = { method: pending.method, source: id, line: counts.read };
            pending = undefined;
          }
        }
      }
      const time = timestamp(isAudit ? row.ts : row.created_at);
      if (!time) { counts.missing_date++; continue; }
      if (!inPeriod(time, localDate, from, to)) { counts.outside_period++; continue; }
      const origin = { source: id, line: counts.read };
      if (isAudit && typeof row.tool !== 'string' && !row.error) { counts.without_event++; continue; }
      const events = source.cli === 'claude' || source.cli === 'codex'
        ? [readAudit(source.cli, row, time, origin, known)]
        : readInvocations(source, row, time, origin, known);
      if (events.length === 1 && events[0].child_correlation === 'no_evidence' &&
          Array.isArray(row.tool_calls) &&
          typeof row.step_index === 'number' && Number.isSafeInteger(row.step_index)) {
        pending = {
          event: events[0],
          minStep: row.step_index + 1,
          maxStep: row.step_index + row.tool_calls.length,
          method: row.tool_calls.length === 1 ? 'adjacent_creation' : 'same_turn_creation',
        };
      }
      if (!events.length) { counts.without_event++; continue; }
      counts.with_event++;
      counts.events += events.length;
      groups.get(source.cli)!.push(...events);
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  return { id, cli: source.cli, file: source.path, ...counts };
}

function countBy(values: (string | null)[]) {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = value ?? '(missing)';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

function summarizeBlockCorrelation(cli: Cli, events: Event[]) {
  const calls = events.filter(event => event.type === 'call');
  const blocks = events.filter(event => event.type === 'block');
  const key = (event: Event) => event.session && event.agent_id && event.call_id
    ? JSON.stringify([event.session, event.agent_id, event.call_id]) : null;
  const callIds = new Set(calls.map(key).filter(id => id !== null));
  const blockIds = new Set(blocks.map(key).filter(id => id !== null));
  const orphans = [...blockIds].filter(id => !callIds.has(id)).length;
  const withoutCallId = calls.filter(event => !key(event)).length;
  const withoutBlockId = blocks.filter(event => !key(event)).length;
  const canComputeRate = cli === 'claude' && callIds.size > 0 &&
    !withoutCallId && !withoutBlockId && !orphans;
  return {
    distinct_identified_calls: callIds.size,
    distinct_identified_blocks: blockIds.size,
    identified_blocks_without_call_in_window: orphans,
    calls_without_key: withoutCallId,
    blocks_without_key: withoutBlockId,
    rate_denominator: canComputeRate ? callIds.size : null,
    rate: canComputeRate ? blockIds.size / callIds.size : null,
  };
}

function summarize(cli: Cli, events: Event[]) {
  return {
    events: events.length,
    by_type: countBy(events.map(event => event.type)),
    by_agent: countBy(events.map(event => event.agent)),
    by_session: countBy(events.map(event => event.session)),
    by_tool: countBy(events.map(event => event.tool)),
    by_attribution: countBy(events.map(event => event.attribution)),
    by_producer_version: countBy(events.map(event => event.producer?.version ?? null)),
    by_install_mode: countBy(events.map(event => event.producer?.mode ?? null)),
    without_agent: events.filter(event => !event.agent).length,
    without_session: events.filter(event => !event.session).length,
    invocations_without_id: events.filter(event => event.type === 'invocation' && !event.call_id).length,
    ...(cli === 'agy' || cli === 'antigravity-desktop' ? {
      child_session_correlation: countBy(events.map(event => event.child_correlation ?? null)),
    } : {}),
    ...(cli === 'claude' ? { plugin_decisions: summarizePluginDecisions(events) } : {}),
    block_correlation: cli === 'claude' || cli === 'codex'
      ? summarizeBlockCorrelation(cli, events)
      : null,
    cohort_correlation: cli === 'claude' || cli === 'codex' ? {
      with_producer: summarizeBlockCorrelation(cli, events.filter(event => event.producer && !event.attempt)),
      legacy: summarizeBlockCorrelation(cli, events.filter(event => !event.producer)),
    } : null,
  };
}

function summarizePluginDecisions(events: Event[]) {
  const decisions = events.filter(event => event.attempt);
  const keyed = new Map<string, Set<Kind>>();
  let unkeyed = 0;
  for (const event of decisions) {
    if (!event.session_id || !event.agent_id || !event.call_id) {
      unkeyed++;
      continue;
    }
    const key = JSON.stringify([event.session_id, event.agent_id, event.call_id]);
    const kinds = keyed.get(key) ?? new Set<Kind>();
    kinds.add(event.type);
    keyed.set(key, kinds);
  }
  const kinds = [...keyed.values()];
  const conflicting = kinds.filter(values => values.size > 1).length;
  const blocked = kinds.filter(values => values.size === 1 && values.has('block')).length;
  const denominator = keyed.size && !unkeyed && !conflicting ? keyed.size : null;
  return {
    records: decisions.length,
    without_key: unkeyed,
    distinct_keys: keyed.size,
    duplicate_records: decisions.length - unkeyed - kinds.reduce((total, values) => total + values.size, 0),
    conflicting_keys: conflicting,
    distinct_blocks: blocked,
    rate_denominator: denominator,
    rate: denominator === null ? null : blocked / denominator,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      start: { type: 'string' }, end: { type: 'string' }, output: { type: 'string' },
      timezone: { type: 'string', default: 'America/Sao_Paulo' },
      claude: { type: 'string' }, codex: { type: 'string' }, gemini: { type: 'string' },
    },
  });
  const { start, end, output, timezone } = values;
  const validDate = (day?: string): day is string => !!day && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    timestamp(day + 'T00:00:00Z')?.slice(0, 10) === day;
  if (!validDate(start) || !validDate(end) || start > end || !output) {
    throw new Error('Use --start YYYY-MM-DD --end YYYY-MM-DD --output <new directory>.');
  }
  const localDate = new Intl.DateTimeFormat('en', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const home = homedir();
  const gemini = resolve(values.gemini ?? join(home, '.gemini'));
  const repo = resolve(import.meta.dirname, '..');
  const known = new Set((await entries(join(repo, 'agy', 'config', 'agents')))
    .filter(file => file.isFile() && file.name.endsWith('.md')).map(file => basename(file.name, '.md')));
  const roots = {
    claude: resolve(values.claude ?? process.env.AGENT_AUDIT_DIR ?? join(home, '.claude', 'state')),
    codex: resolve(values.codex ?? join(process.env.CODEX_HOME ?? join(home, '.codex'), 'state')),
  };
  const sources = [
    ...await auditSources('claude', roots.claude),
    ...await auditSources('codex', roots.codex),
    ...await transcriptSources('agy', join(gemini, 'antigravity-cli')),
    ...await transcriptSources('antigravity-desktop', join(gemini, 'antigravity')),
    ...await transcriptSources('antigravity-desktop', join(gemini, 'antigravity-ide')),
  ].sort((a, b) => a.cli.localeCompare(b.cli) || basename(a.root).localeCompare(basename(b.root)) ||
    a.path.localeCompare(b.path));
  if (!sources.length) throw new Error('No sources found in the specified directories.');
  const groups = new Map<Cli, Event[]>([
    ['claude', []], ['codex', []], ['agy', []], ['antigravity-desktop', []],
  ]);
  const inventory = [];
  for (const source of sources) {
    inventory.push({
      ...await extract(source, inventory.length + 1, groups, known, localDate, start, end),
      ...(source.session ? { antigravity_root: basename(source.root) } : {}),
    });
  }
  const events = [...groups.values()].flat().sort((a, b) => a.timestamp.localeCompare(b.timestamp) ||
    a.origin.source - b.origin.source || a.origin.line - b.origin.line ||
    (a.origin.index ?? 0) - (b.origin.index ?? 0));
  const metrics = {
    schema_version: 2,
    extractor_version: (await readFile(join(repo, 'VERSION'), 'utf8')).trim(),
    period: { start, end, timezone },
    sources: inventory,
    agy_history_coverage: await agyCoverage(join(gemini, 'antigravity-cli'),
      sources.filter(source => source.cli === 'agy'), localDate, start, end),
    by_cli: Object.fromEntries([...groups].map(([cli, rows]) => [cli, summarize(cli, rows)])),
  };
  await mkdir(output);
  await writeFile(join(output, 'events.jsonl'), events.map(event => JSON.stringify(event) + '\n').join(''));
  await writeFile(join(output, 'metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
  console.log(`${events.length} events from ${sources.length} files.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
