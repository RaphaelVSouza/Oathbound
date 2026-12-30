'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { eventStreams, host, load, settle } = require('./opencode-host.cjs');

async function following(extra = {}) {
  const { follow } = await load('events.js');
  const h = host();
  const streams = eventStreams(h.ctx);
  const controller = new AbortController();
  const seen = [];
  const reported = [];
  const gaps = [];
  const done = follow(h.ctx, {
    signal: controller.signal,
    handle: (event) => seen.push(event),
    report: (error) => reported.push(error.message),
    onGap: () => gaps.push(streams.length),
    timers: h.timers,
    ...extra,
  });
  const waits = () => [...h.timeouts].map((t) => t.ms);
  const retry = async () => { h.elapse(); await settle(); };
  const stop = async () => { controller.abort(); await done; };
  await settle();
  return { ...h, streams, seen, reported, gaps, waits, retry, stop };
}

test('follow subscribes again after a failure and after a normal end, with a gap notice before each', async () => {
  const f = await following({ types: ['a'] });
  f.streams[0].push(1);
  f.streams[0].fail();
  await settle();
  assert.deepEqual(f.gaps, []);
  await f.retry();
  f.streams[1].push(2);
  f.streams[1].end();
  await settle();
  await f.retry();
  f.streams[2].push(3);
  await settle();
  assert.deepEqual(f.seen, [1, 2, 3]);
  // Each gap notice saw the number of streams opened so far, so it ran before the next one.
  assert.deepEqual(f.gaps, [1, 2]);
  assert.deepEqual(f.streams.map((s) => s.types), [['a'], ['a'], ['a']]);
  assert.deepEqual(f.reported, ['stream broke']);
  await f.stop();
});

test('follow doubles the wait up to one minute, reports once per failure streak and starts over after an event', async () => {
  const f = await following();
  const waits = [];
  for (let i = 0; i < 8; i++) {
    f.streams.at(-1).fail(new Error(`first ${i}`));
    await settle();
    waits.push(...f.waits());
    await f.retry();
  }
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000]);
  assert.deepEqual(f.reported, ['first 0']);
  f.streams.at(-1).push('event');
  f.streams.at(-1).fail(new Error('second'));
  await settle();
  assert.deepEqual(f.waits(), [1000]);
  assert.deepEqual(f.reported, ['first 0', 'second']);
  await f.stop();
});

test('follow stops on abort during a wait', async () => {
  const f = await following();
  f.streams[0].fail();
  await settle();
  assert.equal(f.timeouts.size, 1);
  await f.stop();
  assert.equal(f.timeouts.size, 0);
  assert.equal(f.streams.length, 1);
  assert.deepEqual(f.gaps, []);
});

test('follow stops on abort during a stream without reporting it', async () => {
  const f = await following();
  await f.stop();
  assert.equal(f.streams[0].signal.aborted, true);
  assert.equal(f.streams.length, 1);
  assert.equal(f.timeouts.size, 0);
  assert.deepEqual(f.reported, []);
});
