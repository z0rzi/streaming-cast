---
category: enhancement
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-jat34: Show in the popup why a cast or a recording failed

Found by the full review of 2027-01-01 (DEAD-1, ERR-6), read in the code.

With the keyboard shortcut, a cast that fails shows "!" on the icon and the reason is nowhere: it is stored
in `lastResult`, which nothing reads. And a recording's entries leave the queue before `/capture` is called,
its answer ignored: with the receiver stopped, they are lost while the popup says "Recording".

## Brief

**Summary:** the popup shows the reason of the last failure, and a recording survives a receiver that is away.

**Current behaviour:** both failures are silent.

**Desired behaviour:** the popup shows the error of the tab's last cast until that tab's next cast. Entries that `/capture` did not take stay in the queue, up to a maximum, are sent again later, and the popup says they cannot be saved meanwhile.

**Acceptance criteria:**
- [ ] After a cast by the shortcut that failed, opening the popup on that tab shows the reason; another tab does not show it
- [ ] The next cast of that tab clears it
- [ ] With the receiver stopped during a recording the popup says so, and the entries are saved, in order, once it is back
- [ ] The queue has a maximum, named in the code
- [ ] **User:** check both by hand in the browser
