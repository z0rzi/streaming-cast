---
category: bug
triage: needs-triage
priority:
origin: agent
filed: 2027-01-01
from: T-mis39
blocked_by: []
---
# T-etep82: A frozen mpv outlives the receiver when it exits

Read in the code while T-mis39 was being built, not reproduced.

When the receiver exits, it only asks its players politely to stop. An mpv that hangs does not hear it, so it
stays after the receiver has gone, and keeps the screen. T-mis39 kills such an mpv after 3 seconds, but only
while the receiver runs.

To reproduce: cast a video, `kill -STOP` its mpv, stop the receiver, and look for the mpv.
