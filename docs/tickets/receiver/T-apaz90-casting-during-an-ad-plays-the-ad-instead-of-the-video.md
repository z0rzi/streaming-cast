---
category: bug
triage: needs-grilling
priority: later
origin: agent
filed: 2026-12-30
blocked_by: []
---
# T-apaz90: Casting during an ad plays the ad instead of the video

Found by review, on made-up streams, not on a real site: when the page is showing an ad before the
video, the extension reports the length of the ad (say 30 s). `pickBest` in `receiver/probe.ts`
looks for the stream that fits this length, so it picks the ad, even when the film is in the list.

Expected: the film plays, or the user is told to wait for the end of the ad.

The length on screen is trusted on purpose: on a page that switches videos without reloading, it is
what tells the current video from the previous one. Taking the longest stream whenever a short one is
on screen would bring that bug back for short videos.

Workaround: cast once the ad is over.

## Open decisions

- What to do when a short video is on screen and a much longer stream is in the list (play the long one, refuse with a message, or cast the ad and follow with the film): *fine for grilling*
