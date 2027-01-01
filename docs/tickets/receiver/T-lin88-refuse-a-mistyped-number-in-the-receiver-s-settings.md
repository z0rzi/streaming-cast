---
category: enhancement
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-lin88: Refuse a mistyped number in the receiver's settings

Found by the full review of 2027-01-01 (ERR-5), read in the code.

`CAST_BUFFER_GB`, `CAST_LOAD_SPEED`, `CAST_COMFORTABLE_FROM`, `CAST_COMFORTABLE_UNDER` and the other numbers read in
`receiver/server.ts` go through `Number(...)` unchecked. `3GB` gives `NaN`: no episode loads ahead, or mpv gets a
size it cannot read. The container on the Pi is configured by these variables alone.

## Brief

**Summary:** a wrong number stops the receiver at its start, with the variable's name and value.

**Current behaviour:** it becomes `NaN` and things fail later, silently.

**Desired behaviour:** each number has a default and a minimum; a value missing or empty takes the default, any other that is not a number or is under its minimum stops the receiver. `CAST_COMFORTABLE_UNDER` above `CAST_COMFORTABLE_FROM` is refused too. Every value that works today still does.

**Acceptance criteria:**
- [ ] `CAST_BUFFER_GB=3GB` stops the receiver with a message that names the variable and the value
- [ ] Tests of the function cover a missing, an empty, a negative and a wrong value
- [ ] `CAST_COMFORTABLE_UNDER` above `CAST_COMFORTABLE_FROM` is refused
