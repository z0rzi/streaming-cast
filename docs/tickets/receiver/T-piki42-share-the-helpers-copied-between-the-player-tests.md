---
category: tests
triage: ready-to-implement
priority: later
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: [T-mis39, T-afov9, T-boge35, T-ubig51]
---
# T-piki42: Share the helpers copied between the player tests

Found by the full review of 2027-01-01 (DUP-2). The options of the players, `playing` and `ask` are copied in
five or six test files, so each new required option is added to each.

Waits for the Tickets that change the same tests.

## Brief

**Summary:** the helpers are defined once, in `receiver/episodes.fixture.ts`.

**Current behaviour:** copies in each file.

**Desired behaviour:** the tests check exactly what they did, with shared helpers.

**Acceptance criteria:**
- [ ] The players' options, `playing` and `ask` are each defined once
- [ ] The same number of tests passes, with no assertion changed
