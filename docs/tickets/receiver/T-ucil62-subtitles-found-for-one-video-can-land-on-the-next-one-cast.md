---
category: bug
triage: needs-triage
priority:
origin: agent
filed: 2027-01-01
from: hidden-players
blocked_by: []
---
# T-ucil62: Subtitles found for one video can land on the next one cast

Read in the code while hidden-players was being built, not reproduced. It was there before that work,
which fixed the same mix-up between two episodes of a list.

`Subtitles.next` checks that the video it searched for is still the one playing, but that changes only
when the new video has loaded (`onShown`, which calls `Subtitles.reset`). A search that ends while the
new video loads adds its file to the new video.

To reproduce: press `Alt+j` on a video whose subtitles come from the online search, and cast another
video while the search runs.

Making the search wait for a cast as it waits for a swap (`Players.swapped`) would likely fix it, but
pause and seek wait on the same thing, and would then wait for the cast to load.
