---
category: enhancement
triage: rejected
priority:
origin: owner
filed: 2026-12-30
blocked_by: [T-apaz90]
---
# T-afol39: Open a page in the receiver's own browser

Stream links expire, page links mostly do not. So that a video can be started with the owner's
computer off, the receiver gets the address of the page alone, opens it in a browser of its own,
finds the stream as the extension does today, then closes the browser and starts mpv. Seeing a
browser on the projector for about ten seconds is fine.

Kept generic, for any page with a video: no way around captchas or bot checks, and no code for one
given site. A site that goes down or changes is an accepted limit.

## Tried on 2026-12-30

By driving the owner's desktop Brave with Playwright, not our extension, then handing the streams to
a receiver on the same computer. Not tried on a Raspberry Pi, nor from an empty browser profile.

| Page | Stream seen, nobody clicking | Stream in mpv | Page address alone, through yt-dlp |
| --- | --- | --- | --- |
| Arte | 2.5 s | plays | plays |
| TED | 1.7 s | plays | plays |
| Dailymotion | 1.6 s | the one address tried got a 403 | plays |
| Vimeo (one video) | 2.8 s | refused, DRM | fails |
| archive.org | never | - | fails |

- yt-dlp alone was enough for three of the five, so it should come first and the browser second.
- Vimeo gave a different, dated link on each visit.
- archive.org keeps its player in a shadow root. `inspectVideos` in `extension/background.js` uses
  `document.querySelectorAll`, which does not look there: the extension would miss that player's
  length and position, and could not pause it. The video had not loaded 5 s after a click on play.
- Why Dailymotion's stream got a 403 is not known.

T-afol39 waits for T-apaz90: with nobody there to wait for the end of an ad, the ad would be played.

2026-12-31: T-cija25 keeps the page playing in the receiver's browser, video full-window, for
sites whose stream cannot go to mpv. The two share the part that opens a browser, whichever is
built first provides it, and neither waits for the other (owner's ruling). It is one answer to the
decision below on what is shown when no stream is found.

## Open decisions

- Whether the extension itself runs in that browser, told what to open by the receiver, or the receiver drives the browser directly: *fine for grilling*
- How far to go to start a video that waits for a click: *fine for grilling*
- What the owner sees and can do when no stream is found, such as keeping the browser on screen: *fine for grilling*
- What the Pi runs so that a browser and mpv can both show, as T-zat33 only plans for mpv: *fine for grilling*

## Rejected

Rejected by the owner on 2027-01-01: it needs a browser on the Pi, which gets no desktop (T-zat33), and it was only an idea.
