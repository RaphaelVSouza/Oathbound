# Attack vectors

Select what the diff exposes; not every vector applies.

| Vector | Attacks |
| --- | --- |
| Boundaries | zero, negative, largest safe integer, empty, one, N+1 items, leap day, time zone and DST changes |
| Absence | omitted optional field, null vs undefined, empty object, field missing from a response |
| Money and precision | cent rounding, `0.1 + 0.2`, installments that do not sum to the total, negative amounts, discount above 100% |
| Hostile dependencies | 500, 429, timeout, truncated JSON, cache down, database deadlock, job dying mid-flight |
| Concurrency and idempotency | same request twice, duplicate webhook, reprocessed job, scheduled task racing a request |
| Hostile payloads | emoji and encodings, 10k-character strings, injection strings, markup in free text, number sent as string |
| Unexpected state | value outside an enum, orphaned reference, expired session, "impossible" status combination |
| Access | missing or expired credentials, another user's or tenant's identifier, lower privilege than required |
| Contract drift | field changes type, unknown enum value, extra field, empty second page |
