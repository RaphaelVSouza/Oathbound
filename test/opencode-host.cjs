'use strict';

// Test doubles for the OpenCode agent modules. No test here waits for real time.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { findNativeHookBinary, stageOpencodePackage } = require('../tools/build-plugin.cjs');

const ROOT = path.resolve(__dirname, '..');
const load = (file) => import(pathToFileURL(path.join(ROOT, 'opencode', file)).href);
const DIR = '/project';
const T0 = 1_000_000_000;
const hasBinary = (() => { try { findNativeHookBinary(ROOT); return true; } catch { return false; } })();
const needsBinary = { skip: hasBinary ? false : 'native hook binary not built' };

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oathbound-ag-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

// A host with a manual clock and manual timers: nothing here waits for real time.
function host({ sessions = {}, contexts = {}, models = [] } = {}) {
  const clock = { at: T0 };
  const sent = [];
  const logged = [];
  const intervals = new Set();
  const timeouts = new Set();
  const ctx = {
    location: { directory: DIR },
    session: {
      get: async ({ sessionID }) => {
        if (!sessions[sessionID]) throw new Error('not found');
        return { id: sessionID, location: { directory: DIR }, time: {}, ...sessions[sessionID] };
      },
      context: async ({ sessionID }) => contexts[sessionID] ?? [],
      synthetic: async (input) => { sent.push(input); },
    },
    model: { list: async () => ({ data: models }) },
    event: { subscribe: async function* () {} },
  };
  return {
    ctx, clock, sent, logged, sessions, contexts, intervals, timeouts,
    // Fires every pending timeout once.
    elapse: () => { for (const handle of [...timeouts]) { timeouts.delete(handle); handle.callback(); } },
    log: (entry) => logged.push(entry),
    now: () => clock.at,
    timers: {
      setInterval: (callback) => { const handle = { callback }; intervals.add(handle); return handle; },
      clearInterval: (handle) => intervals.delete(handle),
      setTimeout: (callback, ms) => { const handle = { callback, ms }; timeouts.add(handle); return handle; },
      clearTimeout: (handle) => timeouts.delete(handle),
    },
  };
}

// Replaces the host's event stream with ones the test drives; returns them in subscription order. Abort ends a stream with an error.
function eventStreams(ctx) {
  const opened = [];
  ctx.event.subscribe = ({ signal, types }) => {
    const queue = [];
    let wake = () => {};
    const put = (next) => { queue.push(next); wake(); };
    const stream = {
      signal,
      types,
      push: (event) => put({ event }),
      end: () => put({ end: true }),
      fail: (error = new Error('stream broke')) => put({ error }),
    };
    signal.addEventListener('abort', () => stream.fail(new Error('aborted')), { once: true });
    opened.push(stream);
    return (async function* () {
      for (;;) {
        while (!queue.length) await new Promise((resolve) => { wake = resolve; });
        const next = queue.shift();
        if (next.error) throw next.error;
        if (next.end) return;
        yield next.event;
      }
    })();
  };
  return opened;
}

// Runs the built plugin's setup and its cleanup; returns the hooks it registered.
async function pluginSetup(t) {
  const out = tmp(t);
  stageOpencodePackage(out, ROOT);
  const { default: plugin } = await import(pathToFileURL(path.join(out, 'index.js')).href);
  return async (options, { sessionHook } = {}) => {
    const hooks = [];
    const subscriptions = [];
    const h = host();
    const add = (domain) => async (name) => { hooks.push(`${domain}.${name}`); };
    h.ctx.options = { agentLog: false, ...options };
    h.ctx.session.hook = sessionHook ? async (name) => { await sessionHook(name); await add('session')(name); } : add('session');
    h.ctx.tool = { hook: add('tool'), transform: async () => {}, list: async () => [] };
    h.ctx.agent = { transform: async () => {} };
    h.ctx.skill = { transform: async () => {} };
    h.ctx.event.subscribe = async function* (input) { subscriptions.push(input.signal); };
    const cleanup = await plugin.setup(h.ctx);
    assert.equal(typeof cleanup, 'function');
    await settle();
    cleanup();
    // The page tool follows events too; each rule that is on adds one subscription.
    const approvals = options.agentLog?.approvalEvents === true;
    assert.equal(subscriptions.length, 1 + (options.monitor !== false) + (options.contextRules !== false) + approvals);
    assert.equal(subscriptions.filter((signal) => !signal?.aborted).length, 0);
    return hooks.sort();
  };
}

// The hooks of `after` that `before` does not account for.
function added(before, after) {
  const rest = [...after];
  for (const name of before) rest.splice(rest.indexOf(name), 1);
  return rest;
}

module.exports = { DIR, T0, added, eventStreams, host, load, needsBinary, pluginSetup, settle, tmp };
