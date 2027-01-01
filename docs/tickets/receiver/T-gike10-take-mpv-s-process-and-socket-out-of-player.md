---
category: refactor
triage: ready-to-implement
priority: later
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: [T-mis39, T-loni98, T-piki42]
---
# T-gike10: Take mpv's process and socket out of Player

Found by the full review of 2027-01-01 (ARCH-2). `Player` holds the process, the socket and its replies, the
loading limits, the texts on the picture, the choice of tracks and the detection of stalls. Not urgent.

## Brief

**Summary:** the process, the socket and the replies have a module of their own.

**Current behaviour:** one class holds them with everything else.

**Desired behaviour:** `Player` asks that module to send commands and is told of events. The rest stays. Nothing changes for the owner.

**Acceptance criteria:**
- [ ] `Player` no longer knows of sockets or request numbers
- [ ] The tests pass unchanged
