---
category: bug
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-fafe65: The tab of a next episode is closed while it is being read

Found by the full review of 2027-01-01 (ERR-1), read in the code. How often it loses data is not known.

In `openEpisode`, `return describe(...)` has no `await` inside `try ... finally`, so the `finally` closes
the tab while the page is still being read. When the closing wins, the episode is sent without its headings,
markers, structured data and seasons: its name, its subtitles and the address of the next season rest on them.

## Brief

**Summary:** the episode's page is read in full before its tab is closed.

**Current behaviour:** the tab is closed while `describe` runs.

**Desired behaviour:** `describe` has ended, well or badly, before the tab is closed.

**Acceptance criteria:**
- [ ] In `openEpisode`, the `finally` that closes the tab runs only after `describe` has settled, with a comment that says why
- [ ] A throwaway script with a fake `chrome` shows the order: page read, then tab closed
- [ ] **User:** cast an episode on a real site: the next ones in the list have their proper names

**Out of scope:**
- What to do when a page gives no stream (T-hebu46)
