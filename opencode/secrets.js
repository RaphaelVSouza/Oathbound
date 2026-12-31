import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BoundedMap, callKey, NOT_A_PATH } from './shared.js';

const SHAREABLE = new Set(['example', 'sample', 'template'].flatMap((kind) => [`.env.${kind}`, `.dev.vars.${kind}`, `appsettings.${kind}.json`]));
const CREDENTIAL_NAMES = new Set(['.npmrc', '.envrc', '.netrc', '_netrc', '.pypirc', 'credentials.json']);
const CREDENTIAL_PATTERNS = [
  // These also cover the per-environment forms, such as `.env.local` and `.dev.vars.production`.
  /^\.(?:env|dev\.vars)(?:\.|$)/,
  /^appsettings\..+\.json$/,
  /\.(?:pem|key|tfstate)$/,
  /\.tfstate\./,
  // Private SSH keys; the `.pub` half is public.
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?!.*\.pub$)/,
];
const REFUSED = 'Oathbound: `.env`, `.npmrc`, `.envrc`, `.dev.vars`, `.netrc`, `.pypirc`, `credentials.json`, `appsettings.<environment>.json`, '
  + 'key files (`*.pem`, `*.key`, `id_*`), Terraform state and `.git` can hold secrets and are not available. '
  + 'Do not retry, under another spelling or tool. Example, sample and template variants of .env, .dev.vars and appsettings are readable.';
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
// A file pattern that climbs, or that starts at a root, a drive or a home directory.
const OUTWARD_PATTERN = /^!?(?:[\\/~]|[A-Za-z]:)|(?:^!?|[\\/{,])\.\.(?=$|[\\/},])/;
const OUTSIDE = 'Oathbound: only files inside the open project are available. Use a path inside it; do not retry this one.';
const OUTSIDE_NETWORK = 'Oathbound: network paths are not available outside the open project.';

// Windows ignores trailing dots and spaces, and `name:stream` opens a stream of `name`.
function bareNames(segment) {
  return segment.split(':').map((part) => {
    let end = part.length;
    while (end > 0 && (part[end - 1] === '.' || part[end - 1] === ' ')) end -= 1;
    return part.slice(0, end).toLowerCase();
  });
}

const isCredentialName = (name) => bareNames(name)
  .some((bare) => CREDENTIAL_NAMES.has(bare) || (CREDENTIAL_PATTERNS.some((pattern) => pattern.test(bare)) && !SHAREABLE.has(bare)));

const lastSegment = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? '';

function within(root, target) {
  const path = relative(root, target);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

// Inside `root` only the segments below it count, so a project that itself lies under a `.git` stays readable.
function inGit({ root, target }) {
  const path = within(root, target) ? relative(root, target) : target;
  return path.split(/[\\/]/).some((segment) => bareNames(segment).includes('.git'));
}

// The project itself may have any name.
const isCredentialFile = ({ root, target }) => relative(root, target) !== '' && isCredentialName(lastSegment(target));

function realPlace({ root, target }) {
  try {
    const real = realLocation(target);
    return real === null ? null : { root: realpathSync.native(root), target: real };
  } catch {
    return null;
  }
}

const isSecret = (place) => inGit(place) || isCredentialFile(place);

/**
 * Whether `path`, or the file it resolves to from `directory`, may hold secrets: `.env`, `.dev.vars` and their
 * per-environment forms, `.npmrc`, `.envrc`, `.netrc`, `_netrc`, `.pypirc`, `credentials.json`,
 * `appsettings.<environment>.json`, `*.pem`, `*.key`, private SSH keys (`id_rsa*` and the like, not `.pub`), Terraform
 * state, or anything at or under a `.git`. The `example`, `sample` and `template` variants of `.env`, `.dev.vars` and
 * `appsettings` do not count, nor does a `.git` above `directory`.
 * A false result is not authorization: it includes paths where the real location could not be determined.
 *
 * @param {unknown} path
 * @param {string} [directory]
 * @param {{touchNetwork?: boolean}} [options] With `touchNetwork: false` a network path is judged by its name alone.
 * @returns {boolean}
 */
export function isSecretPath(path, directory, { touchNetwork = true } = {}) {
  if (typeof path !== 'string' || path === '') return false;
  const root = resolve(directory ?? '.');
  const target = resolve(root, path);
  const written = { root, target };
  if (isSecret(written)) return true;
  if (!touchNetwork && [path, target, root].some((value) => NETWORK_PATH.test(value))) return false;
  const real = realPlace(written);
  return real !== null && isSecret(real);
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

// Check the exact path handed to OpenCode, both as written and after following links.
function checkedPath(given, directory, { confined, tool }) {
  const networkAddress = typeof given === 'string' && NETWORK_PATH.test(given);
  if (typeof given !== 'string' || NOT_A_PATH.test(given) || ((confined || !isAbsolute(given)) && !isAbsolute(directory ?? ''))) {
    if (networkAddress) throw new Error(OUTSIDE_NETWORK);
    throw new Error(confined ? OUTSIDE : 'Oathbound: use an ordinary local path inside or outside the project. The supplied path could not be checked.');
  }
  const root = resolve(directory ?? '.');
  const target = resolve(root, given);
  const inside = within(root, target);
  const network = networkAddress || NETWORK_PATH.test(target);
  // Only the share already opened as the project may be touched.
  if (network && !(NETWORK_PATH.test(root) && NETWORK_PATH.test(target) && inside)) {
    throw new Error(OUTSIDE_NETWORK);
  }
  if (confined && !inside) throw new Error(OUTSIDE);
  // A glob may list credential file names, but not look into `.git`.
  const secret = tool === 'glob' ? inGit : isSecret;
  const written = { root, target };
  if (secret(written)) throw new Error(REFUSED);
  const real = realPlace(written);
  if (!real) throw new Error(confined ? OUTSIDE : 'Oathbound: the file location could not be checked. Do not retry.');
  const realInside = within(real.root, real.target);
  if ((confined || network) && !realInside) throw new Error(OUTSIDE);
  if (NETWORK_PATH.test(real.target) && !(NETWORK_PATH.test(real.root) && realInside)) {
    throw new Error(OUTSIDE_NETWORK);
  }
  if (secret(real)) throw new Error(REFUSED);
  return target;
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
 * Builds the handlers that keep Oathbound roles away from files that may hold secrets (see `isSecretPath`), and the
 * roles whose policy has `confined` inside the project `directory`. Calls of other agents pass through.
 *
 * - `before`: blocks `read` or `grep` of secret files, all three file tools at or under `.git`, and paths that
 *   cannot be checked as ordinary local paths. It passes the checked absolute path to OpenCode so it cannot be
 *   resolved against a different working directory. Confined roles also reject paths outside the project
 *   (including via links), outward file patterns and `skill://` reads.
 * - `after`: for `execute.after`. Drops secret file matches from a completed `grep`, without revealing that any existed;
 *   a complete result with nothing to drop is left as OpenCode produced it.
 */
export function createSecretGuard({ agents, directory }) {
  const limits = new BoundedMap();
  const policyOf = (event) => Object.hasOwn(agents, event.agent) ? agents[event.agent] : null;
  const askForMore = (event) => {
    const limit = Number.isInteger(event.input?.limit) && event.input.limit > 0 ? event.input.limit : DEFAULT_LIMIT;
    limits.set(callKey(event), limit);
    event.input = { ...event.input, limit: limit + HIDDEN_MARGIN };
  };
  return {
    before(event) {
      const policy = policyOf(event);
      if (!policy || !FILE_TOOLS.has(event.tool)) return;
      const given = event.input?.path ?? '.';
      if (!policy.confined && event.tool === 'read' && typeof given === 'string' && given.startsWith('skill://')) return;
      const pattern = { glob: event.input?.pattern, grep: event.input?.include }[event.tool];
      if (policy.confined && typeof pattern === 'string' && OUTWARD_PATTERN.test(pattern)) throw new Error(OUTSIDE);
      const path = checkedPath(given, directory, { confined: policy.confined, tool: event.tool });
      event.input = { ...event.input, path };
      if (event.tool === 'grep') askForMore(event);
    },
    after(event) {
      const policy = policyOf(event);
      if (!policy || event.tool !== 'grep') return;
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
        if (!checked.has(path)) {
          try {
            // The host returns paths relative to the opened folder. These are names, not input shortcuts.
            const file = NETWORK_PATH.test(path) ? path : resolve(directory ?? '.', path);
            checkedPath(file, directory, { confined: policy.confined, tool: 'grep' });
            checked.set(path, true);
          } catch {
            checked.set(path, false);
          }
        }
        return checked.get(path);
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
