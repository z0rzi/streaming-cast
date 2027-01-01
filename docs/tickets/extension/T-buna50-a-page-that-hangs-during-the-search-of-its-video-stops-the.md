---
category: bug
triage: needs-triage
priority:
origin: agent
filed: 2027-01-01
from: T-fafe65
blocked_by: []
---
# T-buna50: A page that hangs during the search of its video stops the search for next episodes

Read in the code while T-fafe65 was being built, not reproduced.

In `openEpisode` (`extension/background.js`), the loop that looks for a stream waits for `mainVideo(id)` with no
time limit. When the page, or one of its frames, hangs there, the limit of 40 seconds (`LOOK_FOR`) is never looked at
again: the tab stays open and no other next episode is looked for. T-fafe65 limits the reading of the page that
comes after, not this step.

To reproduce: with a fake `chrome`, make the script that runs `inspectVideos` return a promise that never settles.
