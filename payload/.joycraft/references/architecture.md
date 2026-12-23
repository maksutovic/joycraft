# Focused architecture discovery

Use this when the requested behavior crosses an unclear responsibility, state or
data boundary: save/retry/refresh interactions, several writers of one record, or
a representation produced and consumed in different languages. Otherwise skip it.

## Trace only the affected flow

Start with existing context pointers and the actual entry point. Follow callers,
state owners, services, persisted representations and affected consumers far
enough to explain the requested behavior. Search for counterpart definitions,
literals and shapes even when retrieval did not rank them. A TypeScript producer
and SQL validator, for example, may have different names for the same contract.
Find the currently defining source rather than assuming an old migration is
still authoritative; source inspection does not prove deployed database state.

For asynchronous editing, distinguish local working edits, the loaded or
acknowledged baseline, and the latest saved state. Inspect what is sent, retried,
replaced and adopted when a reply arrives. Do not conflate a successful save with
permission to replace later typing or another writer's untouched fields. The
owning product decision determines conflict behavior; it is not a universal merge
algorithm. Read existing decisions before asking for a missing choice.

Keep three things distinct: observed code behavior, intended behavior in the
owning brief, and proposed changes. Report a consequential mismatch; do not
silently turn a proposed refactor into current architecture. Resolve engineering
facts yourself. Ask the human only for missing behavior or a material tradeoff,
using one short example or an inspected UI view when it helps.

## Keep useful navigation in its existing home

Reuse a focused project reference or an existing architecture document. Add a
small context-map pointer only when there is reusable content; otherwise keep
task-local findings in the brief/spec. Do not create empty architecture files,
a second decision store, or an architecture-complete flag.

A compact reference names, for each concern: the owning sources and decision, the
observable check and its limits, and when to read or update it. Record the
inspected revision/date or other available source identity and unresolved
coverage. Link the actual check/receipt and what it established. A helper test
or source scan must not appear to prove an unobserved rendered or deployed flow.
Promote the result into accepted context at
session end, after the review.

## Deliver sources and discriminating checks

Before splitting affected work, identify the coupled owners and a scenario that
would distinguish the requested behavior from the prior behavior. Depending on
the change, exercise absent and existing parents, create/clear/reload, delayed
replies with later typing, two writers in both save orders, or a stored value
with a different display label. Select relevant cases, not this entire list.

Name the real sources, owning choices, fixtures and checks in each affected
spec and its exact verification inputs. Include the relevant context reference
as a task input when needed, not merely a link the worker may never follow.
Dispatch delivers declared sources; hashes cannot discover omitted dependencies.
If work reveals another coupled source, update affected inputs and prepare the
review from current sources through the existing helpers. Do not reuse a stale
subject or provide the reviewer with an intended verdict or implementer reasoning.
