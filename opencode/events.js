const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 60_000;

// Resolves after `ms`, or as soon as `signal` aborts. Never keeps the process alive.
function pause(ms, signal, timers) {
  return new Promise((resolve) => {
    const done = () => {
      timers.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = timers.setTimeout(done, ms);
    timer?.unref?.();
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Passes server events to `handle` until `signal` aborts. When the stream fails or ends, it subscribes again after a
 * wait that doubles from one second to one minute and starts over once an event arrives.
 *
 * @param {object} ctx The plugin context.
 * @param {object} options
 * @param {AbortSignal} options.signal Stops following, also during a wait.
 * @param {(event: object) => void} options.handle
 * @param {string[]} [options.types] Event types to subscribe to; all of them when omitted.
 * @param {() => void} [options.onGap] Called before each new subscription, since events may have been missed.
 * @param {(error: unknown) => void} [options.report] Called for the first failure since the last event received.
 * @returns {Promise<void>} Resolves once `signal` aborts. Never rejects unless `onGap` or `report` throws.
 */
export async function follow(ctx, { signal, handle, types, onGap = () => {}, report = () => {}, timers = globalThis }) {
  let wait = FIRST_WAIT_MS;
  let reported = false;
  while (!signal.aborted) {
    try {
      for await (const event of ctx.event.subscribe({ ...(types ? { types } : {}), signal })) {
        wait = FIRST_WAIT_MS;
        reported = false;
        handle(event);
      }
    } catch (error) {
      if (signal.aborted) return;
      if (!reported) report(error);
      reported = true;
    }
    if (signal.aborted) return;
    await pause(wait, signal, timers);
    if (signal.aborted) return;
    wait = Math.min(wait * 2, LONGEST_WAIT_MS);
    onGap();
  }
}
