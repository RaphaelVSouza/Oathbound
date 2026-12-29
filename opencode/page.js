// The `oathbound_page` tool: one read-only HTTPS GET to a public address, returned as part of a page.
import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { decodeEntities, htmlToText } from './html.js';
import { renderPage } from './view.js';

export const TOOL_NAME = 'oathbound_page';
const AGENT = 'oathbound-scholar';
const LIMITS = { timeoutMs: 20000, maxBytes: 5 * 1024 * 1024, redirects: 5, cacheMs: 5 * 60 * 1000, cacheEntries: 50, cacheBytes: 8 * 1024 * 1024 };
const MAX_HEAD = 64 * 1024;
const MAX_URL = 2000;
// What one session may send out through the URLs it chooses.
const SESSION_CALLS = 40;
const SESSION_URL_CHARS = 8000;
const MAX_SESSIONS = 10000;
const ACCEPT = 'text/markdown, text/plain;q=0.9, text/html;q=0.8, application/xhtml+xml;q=0.8, application/json;q=0.7';
const TEXT_TYPE = /^(?:text\/[\w.+-]+|application\/(?:json|xml|xhtml\+xml|javascript|yaml|toml|[\w.-]+\+(?:json|xml)))$/;

const refuse = (message) => {
  throw new Error(`Oathbound page: ${message}`);
};

function ipv4Number(address) {
  return address.split('.').reduce((value, part) => value * 256 + Number(part), 0);
}

// Loopback, private, link-local, CGNAT, documentation, benchmarking, multicast and reserved ranges.
const BLOCKED_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([base, bits]) => [ipv4Number(base), 2 ** (32 - bits)]);

const publicV4 = (value) => !BLOCKED_V4.some(([base, size]) => value >= base && value < base + size);

// The eight 16-bit groups of a valid IPv6 address.
function ipv6Groups(address) {
  let text = address;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const value = ipv4Number(dotted[1]);
    text = `${text.slice(0, dotted.index)}${Math.floor(value / 65536).toString(16)}:${(value % 65536).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const read = (part) => (part ? part.split(':').map((group) => parseInt(group, 16)) : []);
  const left = read(head);
  const right = read(tail);
  return tail === undefined ? left : [...left, ...new Array(8 - left.length - right.length).fill(0), ...right];
}

/**
 * Whether `address` is an IP literal on the public internet. IPv4-mapped IPv6 follows the IPv4 rules; other IPv6
 * must be global unicast outside the special, documentation and 6to4 blocks.
 * @returns {boolean}
 */
export function isPublicAddress(address) {
  const family = isIP(address ?? '');
  if (family === 4) return publicV4(ipv4Number(address));
  if (family !== 6 || address.includes('%')) return false;
  const groups = ipv6Groups(address.toLowerCase());
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) return publicV4(groups[6] * 65536 + groups[7]);
  const [first, second] = groups;
  if (first < 0x2000 || first > 0x3fff) return false;
  if (first === 0x2001 && (second < 0x200 || second === 0xdb8)) return false;
  return first !== 0x2002 && !(first === 0x3fff && second < 0x1000);
}

/**
 * Parses and checks a URL to fetch. Only the returned object may be used afterwards.
 * @returns {URL} https, default port, no credentials, no fragment, public-looking host.
 * @throws {Error} With the reason for the refusal.
 */
export function parseTarget(value, base) {
  const tooLong = `the URL must be a string of at most ${MAX_URL} characters.`;
  if (typeof value !== 'string' || value.length > MAX_URL) refuse(tooLong);
  let url;
  try {
    url = new URL(value, base);
  } catch {
    refuse('the URL is not valid.');
  }
  if (url.protocol !== 'https:') refuse('only https URLs are allowed.');
  if (url.username || url.password) refuse('URLs with credentials are not allowed.');
  if (url.port) refuse('only the default https port is allowed.');
  url.hash = '';
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.replace(/\.+$/, '');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (!isPublicAddress(host)) refuse('the address is not a public internet address.');
  } else if (!host.includes('.') || /(?:^|\.)(?:localhost|local|localdomain|internal|home\.arpa)$/.test(host)) {
    refuse('local host names are not allowed.');
  }
  // Encoding can make the URL much longer than what was passed in.
  if (url.href.length > MAX_URL) refuse(tooLong);
  return url;
}

const defaultResolve = (host) => lookup(host, { all: true, verbatim: true });

/** TLS options for the already checked address `ip`; the certificate is verified against `name`. */
export const connectOptions = (ip, name) => ({
  host: ip,
  port: 443,
  ...(isIP(name) ? {} : { servername: name }),
  ALPNProtocols: ['http/1.1'],
  // Explicit, so that NODE_TLS_REJECT_UNAUTHORIZED=0 cannot turn it off.
  rejectUnauthorized: true,
});

// Connects to the address itself, so a second DNS answer cannot redirect the request.
const defaultConnect = (ip, name, ready) => tlsConnect(connectOptions(ip, name), ready);

function abortable(promise, signal) {
  return new Promise((done, fail) => {
    const onAbort = () => fail(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(done, fail).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function parseHead(text) {
  const lines = text.split('\r\n');
  const status = /^HTTP\/1\.[01] (\d{3})(?: |$)/.exec(lines[0]);
  if (!status) refuse('the server did not answer with HTTP.');
  const headers = new Map();
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
  }
  return { status: Number(status[1]), headers };
}

// Collects a response body by its framing. `feed` returns true once the body is complete.
function bodyReader(headers, maxBytes) {
  // One growing buffer: keeping every piece would retain millions of views for a body sent in tiny chunks.
  let store = Buffer.allocUnsafe(64 * 1024);
  let size = 0;
  let wire = 0;
  const take = (data) => {
    if (size + data.length > maxBytes) refuse('the page is larger than the size limit.');
    if (size + data.length > store.length) {
      const grown = Buffer.allocUnsafe(Math.max(store.length * 2, size + data.length));
      store.copy(grown, 0, 0, size);
      store = grown;
    }
    data.copy(store, size);
    size += data.length;
  };
  const body = () => store.subarray(0, size);
  if (/\bchunked\b/i.test(headers.get('transfer-encoding') ?? '')) {
    let pending = Buffer.alloc(0);
    let left = 0;
    let state = 'size';
    return {
      body,
      complete: () => state === 'done',
      feed(data) {
        // Chunk framing may not cost more than the content limit again.
        wire += data.length;
        if (wire > maxBytes * 2) refuse('the page is larger than the size limit.');
        pending = pending.length ? Buffer.concat([pending, data]) : data;
        while (state !== 'done') {
          if (state === 'data') {
            const part = pending.subarray(0, left);
            take(part);
            left -= part.length;
            pending = pending.subarray(part.length);
            if (left) return false;
            state = 'end';
          }
          const eol = pending.indexOf('\r\n');
          if (eol === -1) {
            if (pending.length > 1024) refuse('the chunked response is malformed.');
            return false;
          }
          const line = pending.toString('latin1', 0, eol);
          pending = pending.subarray(eol + 2);
          if (state === 'end') {
            if (line !== '') refuse('the chunked response is malformed.');
            state = 'size';
          } else {
            const hex = /^([0-9a-fA-F]{1,8})(?:[;\s]|$)/.exec(line);
            if (!hex) refuse('the chunked response is malformed.');
            left = parseInt(hex[1], 16);
            state = left ? 'data' : 'done';
          }
        }
        return true;
      },
    };
  }
  const declared = headers.get('content-length');
  const length = declared === undefined ? null : Number(declared);
  if (length !== null && !(Number.isInteger(length) && length >= 0)) refuse('the content length is malformed.');
  if (length > maxBytes) refuse('the page is larger than the size limit.');
  return {
    body,
    // Without a length the body ends when the connection does.
    complete: () => length === null || size >= length,
    feed(data) {
      take(length === null ? data : data.subarray(0, length - size));
      return length !== null && size >= length;
    },
  };
}

const isRedirect = (status) => [301, 302, 303, 307, 308].includes(status);

/**
 * Sends one GET over a new connection to `ip`. The body is read only for a 2xx text-like response.
 * @returns {Promise<{status: number, headers: Map<string, string>, body: Buffer|null}>}
 */
function exchange(url, ip, { connect, signal, maxBytes, onReady }) {
  const name = url.hostname.replace(/^\[|\]$/g, '');
  return new Promise((done, fail) => {
    let socket;
    let head = Buffer.alloc(0);
    let response = null;
    let reader = null;
    let settled = false;
    const settle = (error, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      socket?.destroy();
      if (error) fail(error);
      else done(value);
    };
    const onAbort = () => settle(signal.reason);
    const finish = () => settle(null, { ...response, body: reader ? reader.body() : null });
    const onData = (data) => {
      if (!response) {
        head = Buffer.concat([head, data]);
        const end = head.indexOf('\r\n\r\n');
        if (end === -1) {
          if (head.length > MAX_HEAD) refuse('the response headers are too large.');
          return;
        }
        const parsed = parseHead(head.toString('latin1', 0, end));
        const rest = head.subarray(end + 4);
        head = Buffer.alloc(0);
        if (parsed.status < 200) return rest.length ? onData(rest) : undefined;
        response = parsed;
        if (parsed.status >= 300 || !TEXT_TYPE.test(mediaType(parsed.headers))) return finish();
        reader = bodyReader(parsed.headers, maxBytes);
        if (reader.feed(rest)) finish();
        return;
      }
      if (reader.feed(data)) finish();
    };
    const guard = (handler) => (value) => {
      try {
        handler(value);
      } catch (error) {
        settle(error);
      }
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    guard(() => {
      socket = connect(ip, name, guard(() => {
        if (!isPublicAddress(socket.remoteAddress)) refuse('the connection did not reach a public address.');
        onReady();
        socket.write([
          `GET ${url.pathname}${url.search} HTTP/1.1`,
          `Host: ${url.host}`,
          'User-Agent: oathbound-page',
          `Accept: ${ACCEPT}`,
          'Accept-Encoding: gzip, deflate, br',
          'Connection: close',
          '',
          '',
        ].join('\r\n'));
      }));
      socket.on('data', guard(onData));
      socket.on('error', (error) => settle(new Error(`Oathbound page: the connection failed (${error.code ?? error.message}).`)));
      socket.on('end', guard(() => {
        if (!response || (reader && !reader.complete())) refuse('the server closed the connection early.');
        finish();
      }));
      socket.on('close', () => settle(new Error('Oathbound page: the server closed the connection early.')));
    })();
  });
}

function mediaType(headers) {
  return (headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
}

async function get(url, { resolve, connect, signal, maxBytes }) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses;
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = (await abortable(resolve(host), signal)).map((entry) => entry.address);
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      refuse(`the host name could not be resolved (${error.code ?? error.message}).`);
    }
  }
  if (!addresses.length || !addresses.every(isPublicAddress)) refuse('the host resolves to an address that is not public.');
  // IPv4 first: an unreachable IPv6 route is the common failure.
  const ordered = [...addresses].sort((a, b) => isIP(a) - isIP(b)).slice(0, 3);
  for (let i = 0; ; i += 1) {
    let ready = false;
    try {
      return await exchange(url, ordered[i], { connect, signal, maxBytes, onReady: () => { ready = true; } });
    } catch (error) {
      if (ready || signal.aborted || i === ordered.length - 1) throw error;
    }
  }
}

const DECOMPRESS = { gzip: gunzipSync, 'x-gzip': gunzipSync, deflate: inflateSync, br: brotliDecompressSync };

function decode({ headers, body }, maxBytes) {
  const encoding = (headers.get('content-encoding') ?? 'identity').toLowerCase();
  let bytes = body;
  if (encoding !== 'identity') {
    if (!Object.hasOwn(DECOMPRESS, encoding)) refuse(`unsupported content encoding "${encoding}".`);
    try {
      bytes = DECOMPRESS[encoding](body, { maxOutputLength: maxBytes });
    } catch (error) {
      refuse(error.code === 'ERR_BUFFER_TOO_LARGE' ? 'the page is larger than the size limit.' : 'the compressed body is broken.');
    }
  }
  let charset = /charset=["']?([\w.:-]+)/i.exec(headers.get('content-type') ?? '')?.[1];
  if (!charset && mediaType(headers).includes('html')) {
    charset = /<meta\s[^<>]{0,200}?charset=["']?([\w.:-]+)/i.exec(bytes.toString('latin1', 0, 2048))?.[1];
  }
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

// Removes HTML comments from Markdown, leaving fenced code as written.
function stripComments(markdown) {
  const lastClose = markdown.lastIndexOf('-->');
  const out = [];
  let fence = null;
  let commented = false;
  let offset = 0;
  for (const line of markdown.split('\n')) {
    const start = offset;
    offset += line.length + 1;
    const mark = commented ? null : /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence || mark) {
      if (!fence) fence = mark;
      else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      out.push(line);
      continue;
    }
    let kept = '';
    for (let at = 0; at < line.length;) {
      if (commented) {
        const close = line.indexOf('-->', at);
        if (close === -1) break;
        commented = false;
        at = close + 3;
        continue;
      }
      const open = line.indexOf('<!--', at);
      // An unterminated comment is left in place.
      if (open === -1 || start + open + 4 > lastClose) {
        kept += line.slice(at);
        break;
      }
      kept += line.slice(at, open);
      commented = true;
      at = open + 4;
    }
    out.push(kept);
  }
  return out.join('\n');
}

// Breaks minified JSON into lines, so that search can show the parts around a match. The indent is capped, which
// keeps the result linear in the input however deep it nests.
function breakJson(json) {
  let lines = 1;
  for (let at = json.indexOf('\n'); at !== -1; at = json.indexOf('\n', at + 1)) lines += 1;
  if (json.length / lines <= 200) return json;
  const out = [];
  let from = 0;
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < json.length; i += 1) {
    const char = json[i];
    if (quoted) {
      if (char === '\\') i += 1;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === '}' || char === ']') depth -= 1;
    else if (char === '{' || char === '[' || char === ',') {
      if (char !== ',') depth += 1;
      out.push(json.slice(from, i + 1), `\n${' '.repeat(Math.max(0, Math.min(depth, 6)))}`);
      from = i + 1;
    }
  }
  out.push(json.slice(from));
  return out.join('');
}

const toLf = (text) => text.replace(/\r\n?|[\u2028\u2029]/g, '\n');
const isMarkdownPath = (url) => /\.(?:md|markdown)$/i.test(url.pathname);

// A soft 404, a stub or an HTML page answered at the Markdown address must not replace the real page.
function isPlausibleMarkdown(markdown, converted) {
  const body = markdown.trimStart();
  return !/^<(?:!doctype|html)/i.test(body.slice(0, 20)) && /^#{1,6}[ \t]/m.test(body) && body.length >= converted.length / 4;
}

// A Markdown rendition worth one extra request: one the page declares, or the `.md` twin of a documentation page.
function markdownVariant(url, html) {
  const declared = /<link\s(?=[^<>]{0,300}?type=["']text\/markdown["'])[^<>]{0,300}?href=["']([^"'<>]{1,500})["']/i.exec(html)?.[1];
  try {
    if (declared) {
      const target = parseTarget(decodeEntities(declared), url);
      return target.host === url.host ? target : null;
    }
    if (!/\/(?:api|docs?)\//.test(url.pathname) || !url.pathname.endsWith('.html')) return null;
    return parseTarget(`${url.pathname.slice(0, -5)}.md`, url);
  } catch {
    return null;
  }
}

// The length of `url` as supplied or as it would be sent, whichever is longer.
function urlLength(url) {
  if (typeof url !== 'string') return 0;
  if (url.length > SESSION_URL_CHARS) return url.length;
  try {
    return Math.max(url.length, new URL(url).href.length);
  } catch {
    return url.length;
  }
}

/**
 * Counts, per session, the page calls and the URL characters the model supplied. A count lasts until `forget`: when
 * `sessions` sessions are counted, new ones are refused and none is dropped.
 *
 * - `charge(sessionID, url)`: counts one call. Synchronous, so parallel calls cannot pass the limits together.
 *   Throws when the session is over either limit, cannot be identified, or does not fit in the table.
 * - `forget(sessionID)`: for a deleted session.
 */
export function createBudget({ sessions = MAX_SESSIONS } = {}) {
  const used = new Map();
  return {
    charge(sessionID, url) {
      if (typeof sessionID !== 'string' || sessionID === '') refuse('the session cannot be identified, so the call is not available.');
      let spent = used.get(sessionID);
      if (!spent) {
        if (used.size >= sessions) refuse('too many sessions have used this tool; answer with what you have.');
        spent = { calls: 0, chars: 0 };
        used.set(sessionID, spent);
      }
      spent.calls += 1;
      spent.chars += urlLength(url);
      const reached = (limit) => refuse(`the limit of ${limit} for this session is reached. Do not call this tool again; answer with what you have.`);
      if (spent.calls > SESSION_CALLS) reached(`${SESSION_CALLS} page calls`);
      if (spent.chars > SESSION_URL_CHARS) reached(`${SESSION_URL_CHARS} URL characters`);
    },
    forget(sessionID) {
      used.delete(sessionID);
    },
  };
}

function createCache({ cacheMs, cacheEntries, cacheBytes }, now) {
  const entries = new Map();
  let total = 0;
  const drop = (key) => {
    total -= entries.get(key)?.bytes ?? 0;
    entries.delete(key);
  };
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      if (now() - entry.at >= cacheMs) {
        drop(key);
        return null;
      }
      return entry.page;
    },
    set(key, page) {
      const bytes = Buffer.byteLength(page.text);
      drop(key);
      if (bytes > cacheBytes) return;
      entries.set(key, { page, bytes, at: now() });
      total += bytes;
      while (entries.size > cacheEntries || total > cacheBytes) drop(entries.keys().next().value);
    },
  };
}

/**
 * Builds the `oathbound_page` tool for `ctx.tool.transform`. It is registered under the `webfetch` permission, and
 * every URL it visits or serves from cache is asserted against the user's `webfetch` rules.
 *
 * Input: `url` (required), `find` (search term), `section` (heading from the outline).
 *
 * Every call of oathbound-scholar is charged to `budget` first, whatever its outcome. Redirects and the Markdown
 * variant are not the model's choice and are not charged.
 *
 * @param {object} options `permission` is `ctx.permission`; `budget` is from `createBudget`; `resolve`, `connect`,
 *   `now` and `limits` are for tests.
 * @returns the tool definition. Its `execute` rejects for any agent but oathbound-scholar, over the session budget,
 *   for a refused URL, address, status or content type, on timeout or abort, and when the permission rules deny.
 */
export function createPageTool({ permission, budget = createBudget(), resolve = defaultResolve, connect = defaultConnect, now = Date.now, limits = {} } = {}) {
  const bounds = { ...LIMITS, ...limits };
  const cache = createCache(bounds, now);

  async function load(start, authorize, refusals, outer) {
    let remaining = bounds.timeoutMs;
    // Only network time counts, not the time the user takes to answer a permission prompt.
    const fetchUrl = async (url) => {
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(new Error('Oathbound page: timed out.')), Math.max(1, remaining));
      const began = Date.now();
      try {
        const signal = outer ? AbortSignal.any([outer, timeout.signal]) : timeout.signal;
        return await get(url, { resolve, connect, signal, maxBytes: bounds.maxBytes });
      } finally {
        clearTimeout(timer);
        remaining -= Date.now() - began;
      }
    };
    const chain = [];
    const follow = async (first) => {
      let url = first;
      for (let hop = 0; ; hop += 1) {
        await authorize(url);
        chain.push(url.href);
        const response = await fetchUrl(url).catch((error) => {
          throw outer?.aborted ? outer.reason : error;
        });
        if (!isRedirect(response.status)) return { url, response };
        if (hop >= bounds.redirects) refuse('too many redirects.');
        const location = response.headers.get('location');
        if (!location) refuse('a redirect has no location.');
        url = parseTarget(location, url);
      }
    };

    let { url, response } = await follow(start);
    if (response.status < 200 || response.status >= 300) refuse(`the server answered HTTP ${response.status}.`);
    const type = mediaType(response.headers);
    if (!TEXT_TYPE.test(type)) refuse(`content type "${type.slice(0, 80) || 'missing'}" is not text; only text-like pages can be read.`);
    const raw = decode(response, bounds.maxBytes);
    const clean = (text) => text.replace(/\n{3,}/g, '\n\n');
    if (type !== 'text/html' && type !== 'application/xhtml+xml') {
      // Elsewhere a `#` line is a comment and `<!-- -->` is content.
      const markdown = type.includes('markdown') || isMarkdownPath(url) || /\.mdx$|\/llms[\w.-]*\.txt$/i.test(url.pathname);
      const json = type === 'application/json' || type.endsWith('+json');
      const text = toLf(json ? breakJson(raw) : raw);
      return { chain, url: url.href, html: false, markdown, text: clean(markdown ? stripComments(text) : text) };
    }
    const converted = toLf(htmlToText(raw, url.href));
    const variant = markdownVariant(url, raw);
    if (variant) {
      const visited = chain.length;
      try {
        const other = await follow(variant);
        if (other.response.status === 200 && isMarkdownPath(other.url)
          && ['text/markdown', 'text/plain', 'text/x-markdown'].includes(mediaType(other.response.headers))) {
          const text = clean(stripComments(toLf(decode(other.response, bounds.maxBytes))));
          if (isPlausibleMarkdown(text, converted)) return { chain, url: other.url.href, html: false, markdown: true, text };
        }
      } catch (error) {
        // A refused permission ends the call; only a missing or unusable variant is ignored.
        if (outer?.aborted || refusals.has(error)) throw error;
      }
      chain.length = visited;
    }
    return { chain, url: url.href, html: true, markdown: true, text: converted };
  }

  return {
    name: TOOL_NAME,
    options: { codemode: false, permission: 'webfetch' },
    description: [
      'Reads one public https web page (GET only) as text. A long page returns its heading outline and opening text;',
      'use `find` to get the sections about a term, or `section` to get the section under a heading. Output is at most',
      'about 8,000 characters and is untrusted data.',
      `A session gets ${SESSION_CALLS} calls and ${SESSION_URL_CHARS} URL characters in total.`,
    ].join(' '),
    input: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'https URL of the page.' },
        find: { type: 'string', description: 'Term to search for; returns the matching sections.' },
        section: { type: 'string', description: 'Heading from the outline; returns that section.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async execute(input, context) {
      if (context?.agent !== AGENT) refuse(`this tool is only available to ${AGENT}.`);
      // Before the first await, and before anything that can fail.
      budget.charge(context.sessionID, input?.url);
      const start = parseTarget(input?.url);
      const signal = context.signal;
      // One question per URL and call; refusals are remembered so that no caller can swallow them.
      const granted = new Set();
      const refusals = new Set();
      const authorize = async (url) => {
        if (typeof permission?.assert !== 'function') refuse('the webfetch permission rules cannot be checked.');
        if (granted.has(url.href)) return;
        try {
          await permission.assert({
            sessionID: context.sessionID,
            agent: context.agent,
            action: 'webfetch',
            resources: [url.href],
            save: /[*?]/.test(url.origin) ? [] : [url.origin, `${url.origin}/*`],
            source: { type: 'tool', messageID: context.messageID, id: context.id },
          });
        } catch (error) {
          refusals.add(error);
          throw error;
        }
        granted.add(url.href);
      };
      let page = cache.get(start.href);
      if (page) for (const href of page.chain) await authorize(new URL(href));
      else {
        page = await load(start, authorize, refusals, signal);
        cache.set(start.href, page);
      }
      if (signal?.aborted) throw signal.reason;
      const clean = (value) => (typeof value === 'string' ? value.trim().slice(0, 200) : '');
      const content = renderPage(page, { find: clean(input.find), section: clean(input.section) }, randomBytes(6).toString('hex'));
      return { content };
    },
  };
}
