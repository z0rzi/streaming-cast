---
category: bug
triage: needs-triage
priority:
origin: agent
filed: 2027-01-01
blocked_by: []
---
# T-rozu90: Returning to an episode without subtitles sometimes looks for none

Seen on 2027-01-01 when all the branches of a batch were tested together, then on the code they started from
(2c0067c): the test "an episode is told to look for subtitles when those showing before had been fetched"
(`receiver/carry.test.ts`) fails about 1 time in 50, 2 of 90 runs there, six at a time.

When it fails, the step back to the episode without subtitles gives `false` in place of `true`: the episode is told
not to look for any, though it has none. Whether only the test is at fault, or the player really answers wrong at
times (`Player.lacksSubtitles`, read too early or too late), is not known. In the second case the owner would at
times have no subtitles after going back.

To reproduce: run that test alone in a loop, several loops side by side.
