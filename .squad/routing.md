# Work Routing

How to decide who handles what.

## Routing Table

| Work Type | Route To | Examples |
|-----------|----------|----------|
| Architecture, scope, SDK contract | Lead | New extension design, `CONTRACT.md` changes, folder conventions, catalog/README |
| Code review & merge gating | Lead | PR review, approving/rejecting work |
| Final sign-off & human decisions | carlos-sardo | Carlos Sardo: priorities and scope calls, final approval to merge to `main`, anything only a human can do (accounts, secrets, releases) |
| Canvas UI | Frontend | `ui/index.html`, `ui/app.js`, `ui/styles.css`, theming, demo mode, screenshots |
| Extension runtime & server | Backend | `extension.mjs`, `lib/*.mjs`, `joinSession`/`createCanvas`, HTTP/SSE endpoints, stores, file parsing |
| Performance | Backend | Store/snapshot cost, SSE fan-out, `bench/` findings (Tester verifies) |
| Tests & quality | Tester | `test/*.test.mjs`, test helpers, flaky tests, perf regression checks |
| Security | Security | Loopback hardening, Host/Origin/CSP, path traversal, secrets/PII, `server-security` tests |
| Docs | Lead | Root README catalog, CONTRIBUTING; extension READMEs with the implementing agent |
| Session logging | Scribe | Automatic — never needs routing |

Preset installation adds concrete routes for the configured team. Specialist routes
must name a registered agent. Built-in support agents use their installed charters.
Human routes use the roster's normalized name: `carlos-sardo` is Carlos Sardo,
the **Human** member in `team.md`, not an AI agent. Pause for his explicit sign-off;
never spawn an agent or treat an implementation request as approval to merge or release.

## Issue Routing

| Label | Action | Who |
|-------|--------|-----|
| `squad` | Triage: analyze issue, assign `squad:{member}` label | Lead |
| `squad:{name}` | Pick up issue and complete the work | Named member |

### How Issue Assignment Works

1. When a GitHub issue gets the `squad` label, the **Lead** triages it — analyzing content, assigning the right `squad:{member}` label, and commenting with triage notes.
2. When a `squad:{member}` label is applied, that member picks up the issue in their next session.
3. Members can reassign by removing their label and adding another member's label.
4. The `squad` label is the "inbox" — untriaged issues waiting for Lead review.

## Rules

1. **Parallel when independent** — assign one accountable specialist per task; run independent tasks in parallel when requested, without speculative fan-out or duplicate ownership.
2. **Scribe owns explicit state updates** — log or merge decisions only when requested. Routine implementation must not automatically rewrite memories, histories or session logs.
3. **Quick facts → coordinator answers directly.** Don't spawn an agent for "what port does the server run on?"
4. **When two agents could handle it**, pick the one whose domain is the primary concern.
5. **"Team, ..." → bounded collaboration.** Identify independent work and give each specialist a concrete scope before running it in parallel.
6. **Testing follows task ownership.** The implementing specialist validates the change; add an independent Tester task when requested or required by the review gate.
7. **Issue-labeled work** — when a `squad:{member}` label is applied to an issue, route to that member. The Lead handles all `squad` (base label) triage.
