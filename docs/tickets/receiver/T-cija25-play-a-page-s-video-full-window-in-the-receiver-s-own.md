---
category: enhancement
triage: rejected
priority: later
origin: owner
filed: 2026-12-31
blocked_by: []
---
# T-cija25: Play a page's video full-window in the receiver's own browser

Some sites only play inside their own page: the receiver cannot hand their stream to mpv. For
those, the owner wants the receiver to open the page in a browser window of its own, full screen,
showing the video alone, so that it looks like mpv: one window, nothing of the site around it.

What is wanted:

- The receiver opens the page in its own browser, with no tabs or address bar.
- The page's main video fills the window, over everything else, on a black background. When the
  player is in an iframe, the iframe is stretched the same way.
- The video starts at the position it had when cast.
- Tabs and windows the page opens by itself (ads) are blocked.

Nothing is decoded and no code is written for one site: the site's own page plays the video.

## Seen on 2026-12-30 and 2026-12-31

From recordings in `captures/`, on pages that played fine in the owner's browser:

| Site | Cast result | What the page does |
| --- | --- | --- |
| flystream.net | "Streams found, but refused outside the browser (403)" | Playlist and pieces served as `image/png`, requests signed with an `X-FS-PL` header, a session kept alive by heartbeats after a Cloudflare Turnstile check |
| vivarium.st, sinya.st | "No stream seen in this tab, and yt-dlp could not read the page" | No playlist address: the stream comes from a signed `/api/es` call, the video pieces as `.jpg` files from three hosts |

All three feed their player through a `blob:` source. Reading these streams outside the page would
mean a decoder for each site: ruled out.

Seven other sites tried the same days serve ordinary HLS and play in mpv, so this is a second way
to play, not a replacement.

## Decided by the owner on 2026-12-31

- A click by hand to start the video or pass a bot check is fine: a mouse is at hand on the Pi.
- Controls or overlays the site still draws over the video are acceptable.
- Different controls from mpv's, and no subtitles from the receiver, are acceptable.
- Video in a browser on a Pi 4 may be too slow: worth a try all the same.

## Supposed, not checked

- `inspectVideos` in `extension/background.js` already finds the largest video in every frame, and
  could be the base of the step that makes it fill the window. It does not look in shadow roots
  (see T-afol39).
- The extension could pause and seek the page's video, so that `/pause`, `/seek` and `/stop` of
  `receiver/server.ts`, and the phone remote of T-tari82, keep working when the browser is the
  player. Today they only reach mpv (`receiver/player.ts`).
- A browser launched for this needs sound allowed without a click.
- A first step that costs little: a throwaway command in the extension that makes the video fill
  the window on the current tab, to judge the look on these sites before building the rest.

2026-12-31: T-afol39 also opens the page in a browser of the receiver, to find the stream and
hand it to mpv. The two share that part, whichever is built first provides it, and neither waits
for the other (owner's ruling). T-zat33 proposes a Pi with no desktop, for mpv alone: this Ticket
needs a browser there.

## Open decisions

Settled: the video plays in the receiver's own browser, filling the window; ad popups are blocked;
clicks by hand, leftovers over the video and the loss of mpv's controls and subtitles are accepted.

- When it is used: by itself when no stream can be handed to mpv, or only when the owner asks for it: *fine for grilling*
- Whether the extension itself runs in that browser, or the receiver drives the browser directly (the same decision as in T-afol39): *fine for grilling*
- How ad popups are blocked, and whether a tab the owner opens on purpose is let through: *fine for grilling*
- How the owner pauses, seeks and stops the video, and how the browser window is closed: *fine for grilling*
- What the Pi runs so that a browser and mpv can both show, and what to do if a Pi 4 plays it too slowly: *fine for grilling*

## Rejected

Rejected by the owner on 2027-01-01: it needs a browser on the Pi, which gets no desktop (T-zat33), and it was only an idea.
