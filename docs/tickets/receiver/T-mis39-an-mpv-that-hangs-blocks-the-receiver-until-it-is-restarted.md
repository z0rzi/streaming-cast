---
category: bug
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-mis39: An mpv that hangs blocks the receiver until it is restarted

Found by the full review of 2027-01-01 (ERR-2, ERR-8), read in the code.

`Player.close` sends a polite stop signal and waits without limit for mpv to exit, and a command waits
without limit for its reply. `Players.play` and `Players.stop` wait for every closing player, so after one
hang each later cast and stop hangs too. The Pi will have no keyboard to get out of it.

Also, a swap that fails in an unforeseen way is logged but never ended: later moves wait for ever. No way to
trigger it was found.

## Brief

**Summary:** the receiver recovers by itself from an mpv that no longer answers.

**Current behaviour:** one hung mpv makes each later cast and stop wait for ever.

**Desired behaviour:** an mpv that has not exited about 3 seconds after being asked is killed by force; a command with no reply after about 15 seconds is refused with an error; a swap that fails unforeseen stops the list, if it is still the same one.

**Acceptance criteria:**
- [ ] A test freezes the mpv on screen with SIGSTOP: a stop then ends within about 5 seconds and no mpv is left
- [ ] After that, a new cast plays
- [ ] A cast sent to a frozen mpv without stopping first is answered with an error, not left waiting
- [ ] An unforeseen failure in a swap leaves no swap open

**Out of scope:**
- The limit of 45 seconds on loading a video
