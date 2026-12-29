import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const SHAREABLE = new Set(['.env', '.dev.vars'].flatMap((name) => ['example', 'sample', 'template'].map((kind) => `${name}.${kind}`)));
const CREDENTIAL_NAMES = new Set(['.npmrc', '.envrc']);
// Names that also cover their per-environment forms, such as `.env.local` and `.dev.vars.production`.
const CREDENTIAL_PREFIX = /^\.(?:env|dev\.vars)(?:\.|$)/;
const REFUSED = 'Oathbound: `.env`, `.npmrc`, `.envrc`, `.dev.vars` and `.git` can hold secrets and are not available. '
  + 'Do not retry, under another spelling or tool. Example, sample and template variants of .env and .dev.vars are readable.';
const AGENT = 'oathbound-scholar';
// Extra matches ripgrep is asked for, so that hidden matches never displace visible ones (which would leak them).
const HIDDEN_MARGIN = 5000;
const DEFAULT_LIMIT = 100;
// The values of OpenCode's grep renderer.
const MAX_BYTES = 50 * 1024;
const MAX_LINE_CHARS = 2000;
const MAX_SUBMATCHES = 100;
// UNC and device paths, with or without a machine prefix; touching one can reach another host.
const NETWORK_PATH = /^(?!skill:)(?:[^\\/:]{2,}:)?[\\/]{2}/i;
const FILE_TOOLS = new Set(['read', 'grep', 'glob']);
// A home directory, or an address that is not a plain path (`skill://`, `machine:/path`).
const NOT_A_PATH = /^(?:~|[^\\/]{2,}:)/;
// A file pattern that climbs, or that starts at a root, a drive or a home directory.
const OUTWARD_PATTERN = /^!?(?:[\\/~]|[A-Za-z]:)|(?:^!?|[\\/{,])\.\.(?=$|[\\/},])/;
const OUTSIDE = 'Oathbound: only files inside the open project are available. Use a path inside it; do not retry this one.';

// Windows ignores trailing dots and spaces, and `name:stream` opens a stream of `name`.
function bareNames(segment) {
  return segment.split(':').map((part) => {
    let end = part.length;
    while (end > 0 && (part[end - 1] === '.' || part[end - 1] === ' ')) end -= 1;
    return part.slice(0, end).toLowerCase();
  });
}

const isCredentialName = (name) => bareNames(name)
  .some((bare) => CREDENTIAL_NAMES.has(bare) || (CREDENTIAL_PREFIX.test(bare) && !SHAREABLE.has(bare)));

const lastSegment = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? '';

function within(root, target) {
  const path = relative(root, target);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

// Only the segments below `root` count, so a project that itself lies under a `.git` stays readable.
function inGit(root, target) {
  return within(root, target) && relative(root, target).split(/[\\/]/).some((segment) => bareNames(segment).includes('.git'));
}

// Whether `path` is a `.git` of the project, or under one, as written or after following links.
function isGitPath(path, directory) {
  const root = resolve(directory ?? '.');
  const absolute = resolve(root, path);
  if (inGit(root, absolute)) return true;
  try {
    return inGit(realpathSync.native(root), realpathSync.native(absolute));
  } catch {
    return false;
  }
}

/**
 * Whether `path`, or the file it resolves to from `directory` (links and Windows short names), may hold secrets:
 * `.env`, `.env.*`, `.npmrc`, `.envrc`, `.dev.vars` or `.dev.vars.*` (except the `.example`, `.sample` and `.template`
 * variants of `.env` and `.dev.vars`), or anything at or under a `.git` inside `directory`.
 * @returns {boolean}
 */
export function isSecretPath(path, directory) {
  if (typeof path !== 'string' || path === '') return false;
  if (isCredentialName(lastSegment(path)) || isGitPath(path, directory)) return true;
  try {
    return isCredentialName(lastSegment(realpathSync.native(resolve(directory ?? '.', path))));
  } catch {
    return false;
  }
}

// The real location of `path`, which need not exist; null when that cannot be told.
function realLocation(path) {
  const rest = [];
  for (let current = path; ; current = dirname(current)) {
    try {
      return join(realpathSync.native(current), ...rest);
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return null;
    }
    try {
      // A link that cannot be followed may point anywhere.
      if (lstatSync(current, { throwIfNoEntry: false })) return null;
    } catch (error) {
      if (error.code !== 'ENOTDIR') return null;
    }
    if (dirname(current) === current) return null;
    rest.unshift(basename(current));
  }
}

/**
 * The absolute form of `path`, relative ones taken from the project `directory`, when it is inside that directory
 * both as written and after following links. Null otherwise, including when this cannot be established.
 * @returns {string|null}
 */
function projectPath(path, directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || typeof path !== 'string' || NOT_A_PATH.test(path)) return null;
  const absolute = resolve(directory, path);
  // Checked before the file system is touched.
  if (!within(directory, absolute)) return null;
  try {
    const root = realpathSync.native(directory);
    const real = realLocation(absolute);
    return real !== null && within(root, real) ? absolute : null;
  } catch {
    return null;
  }
}

const notice = (shown) => `(Results are truncated: showing first ${shown} results. Consider using a more specific path or pattern.)`;

// A line longer than the limit is previewed around its first match, which can hide the others.
function note({ submatches, text }) {
  const count = submatches?.length ?? 0;
  if (count < 2 || text.length <= MAX_LINE_CHARS) return '';
  return ` (${count < MAX_SUBMATCHES ? count : `${count}+`} matches, showing the first)`;
}

// Mirrors the renderer in OpenCode's grep tool.
function render(matches, truncated, maxBytes, directory) {
  const lines = [matches.length === 0 ? 'No matches found' : `Found ${matches.length} matches`];
  const budget = maxBytes - Buffer.byteLength(`\n\n${notice(matches.length)}`);
  let bytes = Buffer.byteLength(lines[0]);
  let current = '';
  let shown = 0;
  for (const match of matches) {
    const path = resolve(directory, match.entry.path);
    const next = current === path ? [] : [...(current ? [''] : []), `${path}:`];
    next.push(`  Line ${match.line}${note(match)}: ${match.text}`);
    const size = next.reduce((total, line) => total + Buffer.byteLength(line) + 1, 0);
    if (bytes + size > budget) break;
    bytes += size;
    lines.push(...next);
    current = path;
    shown += 1;
  }
  const cut = truncated || shown < matches.length;
  if (cut) lines.push('', notice(shown));
  return { content: lines.join('\n'), truncated: cut };
}

// Whether OpenCode's renderer left matches out to fit its byte budget, and if so how large its output was.
function cutSize(content, total) {
  const text = typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('');
  const shown = /showing first (\d{1,9}) results\. Consider using a more specific path or pattern\.\)$/.exec(text)?.[1];
  return shown === undefined || Number(shown) >= total ? null : Buffer.byteLength(text);
}

// The replacement result for a grep whose native one cannot be kept. The text must depend on the visible matches
// alone, or its cut point would reveal hidden ones. A plugin cannot read `tool_output.max_bytes`: an output close
// under the default means the default, which is mirrored; any other budget is left to OpenCode, which applies the
// user's limit to a result that does not declare `truncated`.
function replacement(shown, incomplete, size, directory) {
  const isDefault = size !== null && size <= MAX_BYTES && size > MAX_BYTES - 8192;
  const rendered = render(shown, incomplete, isDefault ? MAX_BYTES : Infinity, directory);
  const fits = isDefault || size === null || Buffer.byteLength(rendered.content) <= size;
  return {
    output: shown,
    content: rendered.content,
    metadata: { matches: shown.length, ...(fits ? { truncated: rendered.truncated } : {}) },
  };
}

/**
 * Builds the handlers that keep oathbound-scholar inside the project `directory` and away from files that may hold
 * secrets (see `isSecretPath`). Calls of other agents pass through.
 *
 * - `before`: for `execute.before`. Throws (which blocks the call) on `read`, `grep` or `glob` of a network path or of
 *   anything outside `directory` (links included), on a file pattern that points outward, on any of the three at or
 *   under `.git`, and on `read` or `grep` of another secret file. Otherwise it replaces `input.path` (default `.`) with
 *   the checked absolute path, so that OpenCode does not resolve it again against a session working directory, home or
 *   machine prefix.
 * - `after`: for `execute.after`. Drops secret file matches from a completed `grep`, without revealing that any existed;
 *   a complete result with nothing to drop is left as OpenCode produced it.
 */
export function createSecretGuard({ directory }) {
  const limits = new Map();
  const callKey = (event) => `${event.sessionID}/${event.messageID}/${event.id}`;
  return {
    before(event) {
      if (event.agent !== AGENT || !FILE_TOOLS.has(event.tool)) return;
      // Checked first: resolving such a path would already reach out.
      if (typeof event.input?.path === 'string' && NETWORK_PATH.test(event.input.path)) {
        throw new Error('Oathbound: network paths are not available.');
      }
      const path = projectPath(event.input?.path ?? '.', directory);
      const pattern = { glob: event.input?.pattern, grep: event.input?.include }[event.tool];
      if (path === null || (typeof pattern === 'string' && OUTWARD_PATTERN.test(pattern))) throw new Error(OUTSIDE);
      event.input = { ...event.input, path };
      // A glob may list credential file names, but not look into `.git`.
      const secret = event.tool === 'glob' ? isGitPath(path, directory) : isSecretPath(path, directory);
      if (secret) throw new Error(REFUSED);
      if (event.tool === 'glob') return;
      if (event.tool !== 'grep') return;
      const limit = Number.isInteger(event.input?.limit) && event.input.limit > 0 ? event.input.limit : DEFAULT_LIMIT;
      limits.set(callKey(event), limit);
      event.input = { ...event.input, limit: limit + HIDDEN_MARGIN };
    },
    after(event) {
      if (event.agent !== AGENT || event.tool !== 'grep') return;
      const key = callKey(event);
      const limit = limits.get(key) ?? DEFAULT_LIMIT;
      limits.delete(key);
      if (event.status !== 'completed') return;
      const { output } = event.result;
      if (!Array.isArray(output)) {
        event.result = { content: 'Oathbound: the search result could not be checked for secret files, so it was withheld.' };
        return;
      }
      const checked = new Map();
      const visible = output.filter((match) => {
        const path = match?.entry?.path;
        if (typeof path !== 'string') return false;
        if (!checked.has(path)) checked.set(path, isSecretPath(path, directory));
        return !checked.get(path);
      });
      const size = cutSize(event.result.content, output.length);
      if (visible.length === output.length && output.length <= limit && size === null) return;
      const shown = visible.slice(0, limit);
      // A result that used every extra slot may have lost visible matches.
      const incomplete = visible.length > limit || output.length >= limit + HIDDEN_MARGIN;
      event.result = replacement(shown, incomplete, size, directory ?? '.');
    },
  };
}
