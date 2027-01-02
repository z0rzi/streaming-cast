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

2026-12-31: part of "next episode" is built. Casting an episode whose address holds its season and
number also lines up the next four, found by the extension in the owner's browser
(`queueEpisodes` in `extension/background.js`, `nextEpisodeUrls` in `receiver/identify.ts`), and
the next one starts by itself at the end. Not yet tried on a real site. What is left here is going
on with the computer off, from the library.

2027-01-01: T-afol39 is rejected, as the Pi gets no browser (T-zat33). With the computer off, the
next episode is then limited to the pages yt-dlp reads by itself. T-ipat60 is built:
the next episodes are in a list kept in the receiver, and hidden players load them ahead
(`receiver/players.ts`).

## Open decisions

- How items get in: every video cast, or only those the owner adds: *fine for grilling*
- What "next" does when the address does not hold the episode: *fine for grilling*
- Whether the next episode starts by itself at the end of one: *fine for grilling*
- Whether the owner's own video files belong in the same library: *fine for grilling*
