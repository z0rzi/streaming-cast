---
category: bug
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-idop49: The wait a site asks for is lost on scrambled playlists

Found by the full review of 2027-01-01 (ERR-4), read in the code.

When a site answers 429 with a `Retry-After`, the player waits as long as asked and tells the owner. A
scrambled playlist goes through the receiver (`ScrambledPlaylists.answer`), which passes the refusal's
status to mpv but not that header. mpv then comes back by its own short delays, and each try asks the
site again.

## Brief

**Summary:** a refusal of a scrambled playlist keeps its `Retry-After`.

**Current behaviour:** only the status reaches mpv.

**Desired behaviour:** the refusal reaches mpv with the same status and the same `Retry-After`; with no such header, nothing is added.

**Acceptance criteria:**
- [ ] A test shows a 429 with `Retry-After` on a scrambled playlist answered with the same status and value
- [ ] A refusal without the header is answered without it
- [ ] The tests of `refusals.test.ts` and `scrambled.test.ts` pass
