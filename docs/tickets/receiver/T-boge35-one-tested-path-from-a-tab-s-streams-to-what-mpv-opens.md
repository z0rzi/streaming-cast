---
category: refactor
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-boge35: One tested path from a tab's streams to what mpv opens

Found by the full review of 2027-01-01 (DUP-1, and the part of TEST-1 on casting).

`cast` and `addToQueue` in `receiver/server.ts` each filter the addresses, probe them, pick the best, find its
headers and build the play request. Two recent commits had to change both copies, which caused a merge
conflict. The fallbacks of a cast around these steps have no test.

## Brief

**Summary:** the steps are written once, and the fallbacks of a cast are tested.

**Current behaviour:** two copies, and untested refusals.

**Desired behaviour:** one function returns the probes, the best one and the request to play; `cast` and `addToQueue` keep their own refusals. Nothing changes for the owner.

**Acceptance criteria:**
- [ ] `pickBest` and `addressToPlay` are each called in one place in `receiver/server.ts`
- [ ] The existing tests pass unchanged
- [ ] New tests show the DRM refusal, the "refused outside the browser" message and the "Only another video" one, with no network
