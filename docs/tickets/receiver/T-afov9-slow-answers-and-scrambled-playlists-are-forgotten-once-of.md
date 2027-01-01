---
category: refactor
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-afov9: Slow answers and scrambled playlists are forgotten once of no use

Found by the full review of 2027-01-01 (PERF-2, and the rest of TEST-1).

Two lists of the receiver only grow: `slow`, the answers over 20 seconds waiting for a `/result`, when nobody
comes back for them, and the streams of `ScrambledPlaylists`, one per cast and per episode. The entries are small,
but the receiver is to run for months. `/result` and the choice of a video's own subtitles
(`fromStream` in `receiver/subtitles.ts`) have no test.

## Brief

**Summary:** both lists are emptied, and the code around them is tested.

**Current behaviour:** entries stay until the receiver stops.

**Desired behaviour:** an answer is forgotten a minute after it is ready. The playlists of a list of episodes are forgotten when another cast replaces it, never while a player, on screen, kept or hidden, still needs them. The slow answers live in a module that takes its delays as options.

**Acceptance criteria:**
- [ ] Tests show an answer fetched in two calls, one that fails after the first call, and one never fetched then forgotten
- [ ] A test shows the former playlists forgotten after a new cast, and those of the current list still answered
- [ ] A test shows a video's own subtitles chosen in the language set
