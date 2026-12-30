// A home directory, or an address that is not a plain path (`skill://`, `machine:/path`). One letter is a drive.
export const NOT_A_PATH = /^(?:~|[^\\/]{2,}:)/;

/** Identifies a tool call in both `execute.before` and `execute.after`, which receive different event objects. */
export const callKey = (event) => `${event.sessionID}/${event.messageID}/${event.id}`;

/**
 * A Map that drops its oldest entry above `limit`. For state kept from `execute.before` to `execute.after`, which
 * never comes for a call that is refused or cancelled.
 */
export class BoundedMap extends Map {
  constructor(limit = 500) {
    super();
    this.limit = limit;
  }

  set(key, value) {
    super.set(key, value);
    if (this.size > this.limit) this.delete(this.keys().next().value);
    return this;
  }
}

/** Whether `value` is an object literal, as option objects are. */
export function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Appends a text part to the result of a completed `execute.after` event. */
export function appendText(event, text) {
  const { content } = event.result;
  const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content ?? [];
  event.result = { ...event.result, content: [...parts, { type: 'text', text }] };
}
