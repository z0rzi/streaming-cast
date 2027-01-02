---
category: enhancement
triage: needs-grilling
priority: next
origin: owner
filed: 2026-12-30
blocked_by: []
---
# T-tari82: Control the player from a phone

Once the receiver plays on a projector, mpv's keyboard shortcuts are out of reach. The owner wants
a remote on their phone, usable from the sofa: a small web page to pause, seek, change the volume,
stop, and get subtitles.

What exists: `receiver/server.ts` already answers `/status`, `/pause`, `/seek`, `/next`,
`/previous`, `/stop` and `/subtitles` (with an optional typed title). The popup of the
extension uses them. Nothing changes the volume yet, and every request needs the token in an
`Authorization` header, which a page opened by its address cannot send by itself.

A phone can only reach the receiver once it listens on the home network, which is part of T-zat33.
The page itself can be built and tried before that, on the computer.

## Open decisions

Settled: a web page rather than an app, with pause, seek, volume, stop and subtitles.

- How the phone gets the token the first time (a QR code, a link, typing it): *fine for grilling*
- Whether the page also shows what is playing and a bar to seek in: *fine for grilling*
- Whether volume is the player's, or the projector's over HDMI: *fine for grilling*
