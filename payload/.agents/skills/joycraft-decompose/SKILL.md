---
name: joycraft-decompose
description: Convert understood, authorized goals in a feature brief into small implementation specs and a verification-scoped queue while preserving unresolved decisions.
---

Read the brief, context and decisions. Keep repairs and new behavior. Check
facts in code first. Silence and examples never grant consent.

Follow `.joycraft/references/workflow.md#commitment-and-queue`. Queue only
authorized work. Missing, malformed or open decisions block dependent specs.
Continue independent work. Assigned decisions need an answer or explicit
permission to proceed around uncertainty. Exclude backlogged/discarded work.
Never add statuses or request existing approval.

Split outcomes that fail independently. Choose a case where a plausible shortcut
gives the wrong answer. For language, reserve an ordinary positive phrased by
the reviewer. For journeys, require a connected check through the critical
intermediate state and any promised persistence or recovery. When a fallback
can hide zero use of a required capability, separate the two criteria.
Give the live criterion `minExecutions: 1` or the agreed higher minimum.
For requested proofs or consequential universal rules, isolate the invariant.
Declare an experimental `proof` (it catches honest mistakes, not a hostile model file; see `node .joycraft/runtime/proof.mjs --help`)
only when the user asked for one and `lean --version` works; otherwise tell the
user Lean is missing and offer a property or bounded test.
Surface unsupported requests.

Use `.joycraft/templates/spec.md` and `queue.json` as small starting
points. Keep each spec independently testable and put requirement text in stable
brief/spec anchors. Each queued criterion points to its source and declares the
needed runtime, visual or structural evidence. Write each criterion so the
package's recorded review tools (the `Review loop` section of `AGENTS.md`) can
check it within their `canShow`. A main claim those tools cannot show at all
goes back to the brief as a tooling-change question, asked once in the
interview and recorded; it does not enter the queue. A check that only a deployed
environment can show is not a criterion; list it under the spec's "Deferred until
deploy" section instead. Include the brief, spec and exact
relevant code, test/configuration and fixture paths as verification inputs,
updated as implementation reveals more. Each `Check:` names the spec's own test
file or filter, never the project gate or full suite. Each input `kind` is one
of four words: `requirement` (brief, spec), `code`, `check` (test,
configuration) or `fixture`. The focused runner receives all present `check`
paths. Use `check` (runnable test files) for arguments it accepts and
`fixture` for passive configuration. Write each spec's
`## Test changes` section ([test changes](../../../.joycraft/references/testing-review.md#test-changes));
when a brief's "no weakened tests" contradicts the feature, ask once.
Mark deletions as explicit non-requirement inputs with `state: 'absent'`. Include
both old absent and new present paths for renames. For optional
`verification.changeScope`, record the full base SHA before implementation.
Exclude unrelated changes only by exact path and reason.
Reserve shared names (e.g. numbered migrations) through the project's allocator
before dispatch. Include reservations, coupled inputs and shared invariants in
ownership planning.

For concurrent edits, define ownership and integration boundaries across worker
trees. Set `execution: { "parallel": true }` on independent specs only. Omit for
serial work. See [worker isolation](../../../.joycraft/references/worktrees.md).

For a change that crosses an unclear state, data, or responsibility seam, name
the owning source and actual counterpart sources in the spec and reviewer
inputs. Add one discriminating observable scenario that would expose a mismatch
between the intended behavior and the coupled path. Use
`.joycraft/references/architecture.md` for the conditional discovery
check; omit this detail for a simple local edit. It does not replace the brief as
the authority for product behavior.

Before handing the queue on, run
`node .joycraft/runtime/queue-check.mjs --queue <queue>` and act on each gap it
names. With `council:` in `joycraft.yaml`, run `node .joycraft/runtime/council.mjs check --stage spec --queue <queue>` and follow its `then`. Then check what it cannot; a failing spec goes back to the brief as an
open decision: open-input rules name their check set, costlier error and
threshold; no criterion depends on an unbuilt spec; runtime and visual criteria
carry their environment recipe or are deferred; settled rulings are quoted with
their ID. Check coverage against the original request and
resolved answers, not just the spec list. Retain visible pending choices and dependencies. Pass the ready queue
to `joycraft-implement`, which continues authorized work without per-spec approval.
For native execution, hand the raw sources and selected queue/spec to the
host. Its child bootstraps, then starts its own implementer dispatch with its
native identity before any edit; the coordinator pre-binds none.
Worker finish is `in-review`; only independent current evidence through the
completion helper can make it `done`. Decomposition cannot certify completion.
Dependent waves wait for `done`, including any explicit owner-acceptance limits;
an implementation merge is not the dependency boundary.
