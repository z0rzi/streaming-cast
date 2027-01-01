---
category: refactor
triage: needs-human
priority: later
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-telo84: Type the extension and the Python helper's result

Found by the full review of 2027-01-01 (ARCH-3). What the extension sends to the receiver is typed on the
receiver's side only: a renamed field compiles and fails when used. The Python helper's result is `any`.

Proposed: `// @ts-check` in the extension with the receiver's types, and a type for the Python result, so that
`bun run build` fails when `describe()` stops sending a field the receiver requires.

## Waiting on

- The owner's word on a new development package, `@types/chrome`, which the check needs.
