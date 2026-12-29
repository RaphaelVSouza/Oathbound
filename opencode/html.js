// HTML to Markdown-like text. Every scan moves forward only, so hostile input stays linear.

const SKIPPED = new Set(['nav', 'header', 'footer', 'aside', 'svg', 'noscript', 'template', 'iframe', 'button', 'select', 'canvas', 'math', 'dialog']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'ul', 'ol', 'dl', 'table', 'blockquote', 'figure', 'form', 'details', 'summary', 'hr', 'fieldset']);
// The Latin-1 entity names, in code point order from U+00A0.
const LATIN1 = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para '
  + 'middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml '
  + 'Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave '
  + 'aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde '
  + 'ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
const NAMED = {
  ...Object.fromEntries(LATIN1.map((name, index) => [name, String.fromCodePoint(160 + index)])),
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '-', ndash: '-', hellip: '...', lsquo: "'", rsquo: "'",
  ldquo: '"', rdquo: '"', copy: '(c)', reg: '(R)', trade: '(TM)', times: 'x', larr: '<-', rarr: '->', harr: '<->', middot: '.',
  bull: '*', deg: ' deg', plusmn: '+-', le: '<=', ge: '>=', ne: '!=', para: '', sect: 'section ', laquo: '"', raquo: '"',
};
// A preferred region shorter than this is likely a shell, so the whole page is used instead.
const MIN_REGION = 200;

/** Decodes the common named and all numeric character references. */
export function decodeEntities(text) {
  return text.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});/g, (whole, name) => {
    if (name[0] !== '#') return Object.hasOwn(NAMED, name) ? NAMED[name] : whole;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

// Index of the `>` closing the tag that starts at `from`, honouring quoted attribute values; -1 when unterminated.
function tagEnd(html, from) {
  let quote = '';
  let afterEquals = false;
  for (let i = from; i < html.length; i += 1) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '>') return i;
    else if (afterEquals && (char === '"' || char === "'")) {
      quote = char;
      afterEquals = false;
    } else if (char === '=') afterEquals = true;
    else if (char !== ' ' && char !== '\n' && char !== '\t' && char !== '\r') afterEquals = false;
  }
  return -1;
}

function link(tag, base) {
  const match = /[\s"']href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
  const value = match && decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim();
  if (!value || value.startsWith('#') || value.length > 500) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Converts `html` to readable Markdown-like text, preferring `<main>`, then `<article>`.
 * Scripts, styles and page chrome are dropped; headings, lists, links, tables and code blocks are kept.
 * Relative links resolve against `base`.
 * @returns {string}
 */
export function htmlToText(html, base) {
  const parts = [];
  const regions = { main: [], article: [] };
  const open = { main: [], article: [] };
  let last = '\n';
  let pre = null;
  let skip = null;
  let skipDepth = 0;
  let anchor = null;
  let lists = 0;
  let cells = 0;

  const push = (text) => {
    if (!text) return;
    parts.push(text);
    last = text[text.length - 1];
  };
  const newline = (count) => {
    if (parts.length) push(count > 1 ? '\n\n' : '\n');
  };
  const text = (value) => {
    if (skip || !value) return;
    if (pre) {
      pre.push(decodeEntities(value));
      return;
    }
    let flat = decodeEntities(value).replace(/\s+/g, ' ');
    if (flat.startsWith(' ') && (last === ' ' || last === '\n')) flat = flat.slice(1);
    push(flat);
  };
  const closeAnchor = () => {
    if (!anchor) return;
    let label = parts.splice(anchor.mark).join('').trim();
    if (anchor.href) label = label.split('\n').map((line) => line.trim()).filter(Boolean).join(' ');
    last = parts.length ? parts[parts.length - 1].slice(-1) : '\n';
    // Heading permalinks add noise only.
    if (label && label !== '#') {
      if (last !== ' ' && last !== '\n' && last !== '(') push(anchor.space ? ' ' : '');
      push(anchor.href ? `[${label}](${anchor.href})` : label);
    }
    anchor = null;
  };
  const closePre = () => {
    const code = pre.join('').replace(/^\n/, '').trimEnd();
    pre = null;
    const fence = code.includes('```') ? '~~~~' : '```';
    newline(2);
    push(`${fence}\n${code}\n${fence}`);
    newline(2);
  };

  let at = 0;
  while (at < html.length) {
    const lt = html.indexOf('<', at);
    if (lt === -1) {
      text(html.slice(at));
      break;
    }
    text(html.slice(at, lt));
    const next = html[lt + 1] ?? '';
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      at = end === -1 ? html.length : end + 3;
      continue;
    }
    if (next === '!' || next === '?') {
      const end = html.indexOf('>', lt + 2);
      at = end === -1 ? html.length : end + 1;
      continue;
    }
    const closing = next === '/';
    const nameAt = lt + (closing ? 2 : 1);
    if (!/[a-zA-Z]/.test(html[nameAt] ?? '')) {
      text('<');
      at = lt + 1;
      continue;
    }
    let nameEnd = nameAt + 1;
    while (nameEnd < html.length && /[a-zA-Z0-9:-]/.test(html[nameEnd])) nameEnd += 1;
    const name = html.slice(nameAt, nameEnd).toLowerCase();
    const end = tagEnd(html, nameEnd);
    if (end === -1) break;
    const tag = html.slice(nameEnd, end);
    at = end + 1;

    if (!closing && RAW.has(name)) {
      const close = new RegExp(`</${name}(?![a-zA-Z0-9])`, 'gi');
      close.lastIndex = at;
      const found = close.exec(html);
      if (!found) break;
      const gt = html.indexOf('>', found.index);
      at = gt === -1 ? html.length : gt + 1;
      continue;
    }
    if (skip) {
      if (name === skip && !tag.endsWith('/')) {
        skipDepth += closing ? -1 : 1;
        if (skipDepth === 0) skip = null;
      }
      continue;
    }
    // A `header` inside the content usually holds the title, and an `aside` there is often a note.
    const inContent = open.main.length > 0 || open.article.length > 0;
    if (!closing && SKIPPED.has(name) && !(inContent && (name === 'header' || name === 'aside'))) {
      if (!tag.endsWith('/')) {
        skip = name;
        skipDepth = 1;
      }
      continue;
    }

    if (name === 'pre') {
      if (!closing) pre ??= [];
      else if (pre) closePre();
      continue;
    }
    if (pre) {
      if (name === 'br') pre.push('\n');
      continue;
    }
    if (name === 'main' || name === 'article') {
      if (!closing) {
        newline(2);
        open[name].push(parts.length);
      } else if (open[name].length) {
        const start = open[name].pop();
        // Only the outermost region is kept, so nested ones are not repeated.
        if (open[name].length === 0) regions[name].push([start, parts.length]);
        newline(2);
      }
    } else if (/^h[1-6]$/.test(name)) {
      closeAnchor();
      newline(2);
      if (!closing) push(`${'#'.repeat(Number(name[1]))} `);
    } else if (name === 'br') newline(1);
    else if (name === 'dd') newline(1);
    else if (name === 'li' || name === 'dt') {
      if (!closing) {
        newline(1);
        push(`${'  '.repeat(Math.max(0, Math.min(lists, 4) - 1))}- `);
      }
    } else if (name === 'tr') {
      if (!closing) newline(1);
      cells = 0;
    } else if (name === 'td' || name === 'th') {
      if (!closing && cells++ > 0) push(' | ');
    } else if (name === 'a') {
      closeAnchor();
      if (!closing) anchor = { mark: parts.length, href: link(` ${tag}`, base), space: last === ' ' };
    } else if (name === 'code' || name === 'kbd') push('`');
    else if (BLOCK.has(name)) {
      if (name === 'ul' || name === 'ol') lists = Math.max(0, lists + (closing ? -1 : 1));
      newline(2);
    }
  }
  closeAnchor();
  if (pre) closePre();

  const tidy = (value) => value.split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  for (const name of ['main', 'article']) {
    for (const start of open[name].slice(0, 1)) regions[name].push([start, parts.length]);
    const found = tidy(regions[name].map(([from, to]) => parts.slice(from, to).join('')).join('\n\n'));
    if (found.length >= MIN_REGION) return found;
  }
  return tidy(parts.join(''));
}
