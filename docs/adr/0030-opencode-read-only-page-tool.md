---
status: Proposed
date: 2026-12-29
decision-makers: [Raphael Vieira]
---

# 0030 - Read web pages in OpenCode through the plugin's own read-only tool

## Context and Problem Statement

OpenCode 2.7.0 has no standalone `webfetch` tool. Page fetching exists only as `fetch()` inside Code Mode (`execute`), which the Oathbound roles are refused ([ADR-0029](0029-opencode-plugin-port.md)), so `oathbound-scholar` could search the web but not open a page. `fetch()` also returns the raw page: on 2026-12-29 `https://nodejs.org/api/fs.html` was 1,131,255 bytes and its `.md` variant 312,840 bytes.

## Decision Drivers

- Let research open official sources, including library sites and git repositories that are not known in advance.
- Keep large pages out of the model context.
- Give a role that reads untrusted pages no way to run commands or send request bodies.
- Add no npm dependency and no outside service.

## Considered Options

| Option | Outcome |
| --- | --- |
| A read-only page tool in the plugin | Chosen. |
| Allow `execute` for `oathbound-scholar` | Rejected. In a prototype on 2.7.0, the role could use the `opencode://` API to start a session under another agent that ran shell commands, `fetch` could send arbitrary bodies to any https site, and textual URL deny rules could be bypassed with leading whitespace. |
| A fixed allowlist of documentation sites | Rejected. Libraries and git repositories outside the list become unreachable. |
| Third-party plugins | Rejected. They depend on an outside service, need a browser or target an older plugin API. |
| Give `oathbound-assayer` web access | Rejected. Its input is code under review, and lookups are better done by one role. |

## Decision Outcome

We will add `oathbound_page`, a tool that sends one GET for a public https page and returns a bounded part of it as text, marked as untrusted data.

- Only `oathbound-scholar` can use it. It is registered under the `webfetch` permission, so the user's `webfetch` rules apply.
- The `read`, `grep` and `glob` of `oathbound-scholar` and `oathbound-breaker`, the two roles that read untrusted pages, only reach the folder opened in OpenCode (`ctx.location.directory`), checked as written and after following links. When that cannot be established, the call is refused. Network (UNC) paths, `skill://` and `machine:` addresses, `~` and outward file patterns are refused too. A user's allow rule, including `external_directory`, does not widen this.
- The plugin keeps files that usually hold secrets, recognized by name ([list](../opencode/README.md#file-access)), out of the `read` and `grep` of those two roles, and refuses their `read`, `grep` and `glob` at or under `.git`.
- For every other Oathbound role it filters only `grep`. OpenCode checks `grep` permission against the search pattern, so a user rule that denies `read` of `.env` does not stop `grep` from printing it. Their `read` stays under the user's rules.
- Each scholar session gets 40 page calls and 8,000 URL characters, counting failed, refused and cached calls. A new scholar session, a plugin reload or a restart starts a new count.
- Tools that no role uses are hidden from the Oathbound roles by static `deny` rules. A per-request filter also offers each role only the tools on its allowlist, whatever the user's rules allow, and offers the page tool to no other agent.
- `oathbound-assayer` gets no web search or page tool. It returns `VERIFY` questions about external APIs, without project code or names, and `oathkeeper` sends them to `oathbound-scholar`.

### Consequences

- **Good:** the research role reads any public documentation site in small parts, without Code Mode.
- **Bad:** the tool has no proxy support, so it does not work where a proxy is the only way out. _Mitigation:_ the role falls back to `websearch` and reports the gap.
- **Bad:** it reads only https on the default port and text content types, with limits on time, size, redirects and output. PDFs and pages that need JavaScript are not readable.
- **Bad:** the tool has to maintain its own HTTP, address and HTML handling. _Mitigation:_ tests for each.
- **Bad:** for documentation pages the tool may make an extra request for a Markdown variant, which is one more prompt when the rule is `ask`. Refusing that prompt ends the call.
- **Bad:** page URLs can still carry data out, up to the session budget, and `websearch` queries are free text with no quota or content check. _Mitigation:_ `webfetch` rules apply to every URL visited (path rules can be bypassed with percent-encoding, so only whole-host rules are reliable), and the role is told never to put project code, names or paths in a URL or a search.
- **Bad:** files above the opened folder, such as a hoisted `node_modules` when OpenCode is opened in a repository subfolder, are unreachable. If a drive root or the home directory is opened, that whole tree is the boundary.
- **Bad:** the secret guard goes by name. Credentials under any other file name, including copies of the listed files, stay readable.
- **Bad:** `shell` is not checked for secret files, and agents that are not Oathbound roles are not covered at all.
- **Bad:** filtered matches are dropped without a message at run time. _Mitigation:_ each role's prompt says that `grep` never shows them.
- **Bad:** neither the secret guard nor the project boundary covers hard links inside the project or a link swapped between the check and the read.
- **Bad:** some OpenCode behaviour is outside the plugin's control ([usage](../opencode/README.md#file-access)).
- **Neutral:** MCP tools configured by the user are not offered to Oathbound roles, unless a role's own list or the `tools` option names them.

### Confirmation

`test/opencode-page.test.cjs` covers address and URL checks, redirects and permission checks, limits, the per-session budget, the cache, text conversion, the secret guard, the project boundary (links, network paths and outward patterns), the tool filter and the OpenCode role text, without reaching the internet. `test/opencode.test.cjs` covers plugin setup.

## References

- [ADR-0029](0029-opencode-plugin-port.md)
- [Usage](../opencode/README.md#web-pages)
