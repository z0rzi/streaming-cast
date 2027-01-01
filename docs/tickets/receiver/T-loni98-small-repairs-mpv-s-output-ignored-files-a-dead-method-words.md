---
category: refactor
triage: ready-to-implement
priority: later
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-loni98: Small repairs: mpv's output, ignored files, a dead method, words

Found by the full review of 2027-01-01 (PERF-3, DEP-1, DEAD-2, DOC-1, DOC-2).

- mpv writes its status line in the receiver's output, about 2 MB an hour, on the Pi's SD card.
- `.gitignore` misses a linked `node_modules`, as in a worktree, and the `mpv-shot*` pictures of mpv's `s` key.
- `Player.stop` is called by nothing.
- `CAST_PYTHON` is missing from the README; a comment in `receiver/probe.ts` says "the Pi" for the receiver; the
  extension's manifest says "Send" and "projector" where the glossary says "cast" and "receiver".
- T-tari82 lists the routes without `/next` and `/previous`; T-azuc99 says that mpv's playlist holds the next episodes;
  T-zat33 says the formats asked of yt-dlp were chosen for a Pi 4.

## Brief

**Summary:** the five repairs above.

**Current behaviour:** as listed above.

**Desired behaviour:** mpv's status line is off by default (`--msg-level=statusline=no`, not `--quiet`, so that a test can turn it back on); the files are ignored; the method is gone; the words and the facts are right.

**Acceptance criteria:**
- [ ] A cast writes no line per frame in the receiver's output, and `server.test.ts` passes unchanged
- [ ] `git status` is clean in a worktree with a linked `node_modules` and an `mpv-shot0001.jpg` at its root
- [ ] Nothing defines or calls `Player.stop`
- [ ] README, comment and manifest are corrected
- [ ] The three Tickets have their facts corrected, and no decision of theirs changed
