---
category: bug
triage: needs-triage
priority:
origin: agent
filed: 2027-01-01
from: hidden-players
blocked_by: []
---
# T-hebu46: An episode whose page gives no stream makes the list jump to the next season

Read in the code while hidden-players was being built, not reproduced on a site. It was there before
that work.

`queueEpisodes` in `extension/background.js` tries two addresses for each next episode: the one after
in the season, then the first of the following season. When the page of the first gives no stream at
all within 40 seconds (it waits for a click, say), `openEpisode` returns null, nothing is sent to
`/queue`, and the second address is tried as if the episode did not exist. If that one plays, it
enters the list right after the gap, and `>` skips the rest of the season. In `addToQueue`
(`receiver/server.ts`), the comment says that skipping an episode is worse than stopping there.

To reproduce: cast episode 2 of a season where the page of episode 3 needs a click to play and the
page of the next season's first episode does not. The list then holds that one after episode 2.

2027-01-01, found by the full review (ERR-7), read in the code: a request to `/queue` that fails (receiver
stopped, wrong token, internal error) also counts as an episode that does not exist, in the same lines of
`queueEpisodes`, so the next season's first episode is tried. Proposed: the receiver says explicitly that an
episode is missing, and the extension moves on only then.
