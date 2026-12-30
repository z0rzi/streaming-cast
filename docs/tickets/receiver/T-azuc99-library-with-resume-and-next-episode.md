---
category: enhancement
triage: needs-grilling
priority:
origin: owner
filed: 2026-12-30
blocked_by: []
---
# T-azuc99: Library with resume and next episode

The owner wants to pick something to watch from the sofa, and go on to the next episode, with the
computer off.

- **Library**: a list kept by the receiver. An item is the page's address, title, season and episode,
  and where it was stopped. The stream's address is never kept, as it expires.
- **Resume**: playing an item starts where it was stopped.
- **Next episode**: found from the address when it holds the season and episode, such as
  `?season=1&episode=4` or `/season-1/episode-4`. When the next one does not exist, the first of the
  next season is tried. `episodeFromUrl` in `receiver/identify.ts` already reads these addresses.

It can start with the pages yt-dlp reads by itself. The others need T-afol39. The phone remote
(T-tari82) is where the list and the "next" button would be used.

## Open decisions

- How items get in: every video cast, or only those the owner adds: *fine for grilling*
- What "next" does when the address does not hold the episode: *fine for grilling*
- Whether the next episode starts by itself at the end of one: *fine for grilling*
- Whether the owner's own video files belong in the same library: *fine for grilling*
