---
id: 1
status: todo
---
# Outcome

State one testable authorized outcome. Link the parent brief and any decisions
that constrain it; a material open decision cannot be assumed resolved.

## acceptance

Describe observable behavior, representative state and failure behavior. End
each bullet with `Check:` naming a concrete input or state and the expected
result. Each `Check:` names the spec's own test file or filter, never the project gate or full suite. A user-flow `Check:` names the real boundary it crosses (a process, file, network or browser) or lists the mocked boundary under "Not covered". Reference the source requirement instead
of copying open decisions here; quote settled rulings with their ID.

Give outcomes that can fail independently separate criterion IDs. For language,
keep an ordinary positive for the reviewer to phrase independently. For a
journey, specify a connected check through the relevant intermediate state,
persistence or recovery. If a fallback could pass with no live use, separate it
and set `minExecutions` on the required runtime criterion. Assert a positive
count on the real path and report `executions` in its own flow.

For a precise invariant, consider a counterexample search, property test or
bounded model first. Use a formal proof only when the stronger guarantee
matters. State the assumptions, connect the model to production code and
test that connection. Keep user journeys as separate evidence.
Declare `proof` (experimental: it catches honest mistakes, not a hostile model
file) only when the user asked for one and `lean --version`
works, per `node .joycraft/runtime/proof.mjs --help`.
Pin the proposition before implementation. Name a counterexample the real
application check should catch. Keep the model small and self-contained.

For a rule over open-ended input (names, documents, classifications), add an
**Open-input rule** line: the closed check set (path), which error costs more,
and the pass threshold.

## Test changes

One bullet per test file the spec changes: path, class and the requiring line.
Classes: 1 spec-mandated (the acceptance line states the new value); 2 same
claim, changed test (a fault proof per file); 3 deleted, skipped or out of the
gate (a ledger row and an owner yes per batch).

```
- `tests/a.test.ts` class 1: acceptance bullet 2 states the new value.
```

none

## Not covered

Accepted limits and cases this spec deliberately leaves out.

## Implementation and verification scope

List the relevant implementation, test/configuration and fixture paths and needed
evidence. For a change crossing a state, data, or responsibility boundary, name
the owning and coupled sources plus an observable scenario that distinguishes the
intended behavior from a stale or mismatched path. Omit that detail for a simple
local edit. Keep the queue's exact verification inputs current as work reveals
them.

## Deferred until deploy

List checks that only a deployed environment can show, such as a preview or
production URL, live webhooks, DNS, real email or payment delivery, or production
data. They are not verification criteria and do not block review; the owner
checks them after deploy. Omit this section when there are none.
