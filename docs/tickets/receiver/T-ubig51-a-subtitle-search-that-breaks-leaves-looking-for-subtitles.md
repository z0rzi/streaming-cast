---
category: bug
triage: ready-to-implement
priority: next
origin: agent
filed: 2027-01-01
from: docs/reviews/2027-01-01-full-review.md
blocked_by: []
---
# T-ubig51: A subtitle search that breaks leaves "Looking for subtitles..." on screen

Found by the full review of 2027-01-01 (ERR-3), read in the code.

`Subtitles.next` has no `catch`. When `opensubtitles.json` holds a mistake, when the Python helper prints
something other than JSON, or when mpv refuses the file, the message stays for 60 seconds and the reason
goes to the console alone. T-ucil62 touches the same function for another problem.

## Brief

**Summary:** a subtitle search that breaks says so at once, and why.

**Current behaviour:** the searching message stays for a minute and the reason is not shown.

**Desired behaviour:** the error is logged, replaces the message on the picture, and is returned by `/subtitles`. When the account file is the cause, the message names it.

**Acceptance criteria:**
- [ ] With a broken `opensubtitles.json`, `/subtitles` answers an error that names the file, and the picture no longer says it is looking
- [ ] The same, without the file's name, when the helper prints something other than JSON
- [ ] No password or key of the account file appears in the message or the log

**Out of scope:**
- Subtitles that land on the next video (T-ucil62)
