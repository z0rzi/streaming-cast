---
category: enhancement
triage: needs-human
priority: later
origin: owner
filed: 2026-12-30
blocked_by: []
---
# T-zat33: Run the receiver on the Raspberry Pi

The receiver is meant to run on a Raspberry Pi 4 plugged into a video projector, and to replace the
Kodi installed there. For now it runs on the same computer as the browser.

What is wanted: a Pi that boots straight to a black screen, starts the receiver, restarts it when it
crashes, keeps yt-dlp up to date, and takes casts from the home network. The extension then only
needs the Pi's address and token in its settings.

Proposed, not confirmed by the owner: Raspberry Pi OS Lite (64-bit) on a spare SD card, keeping the
Kodi card as it is.

Known so far:

- The sites tried on the computer needed no relay: the receiver fetched the streams by itself.
- yt-dlp is asked for H.264 up to 1080p, which the Pi 4 decodes in hardware.

Not tested: smooth 1080p in mpv without a desktop, sound over HDMI, matching the film's frame rate.

To decide during the install: the receiver must listen on the network (`CAST_HOST`), where its
traffic, token included, is plain HTTP. Anyone able to listen on the home network could then control
the player.

## Waiting on

- The projector, which the owner does not have at hand (2026-12-30).
- The Pi on the network, with SSH access, and a spare SD card if the Kodi card is to be kept.
