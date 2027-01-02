---
category: enhancement
triage: needs-grilling
priority: later
origin: owner
filed: 2026-12-30
blocked_by: []
---
# T-zat33: Run the receiver on the Raspberry Pi

The receiver is meant to run on a Raspberry Pi plugged into a video projector, in place of the Kodi
that was installed there. For now it runs on the same computer as the browser.

What is wanted: a Pi that boots straight to a black screen, starts the receiver, restarts it when it
crashes, keeps yt-dlp up to date, and takes casts from the home network. The extension then only
needs the Pi's address and token in its settings.

## The Pi, as found on 2027-01-01

- A **Raspberry Pi 5** with 8 GB, not a Pi 4 as written until then. It has no hardware decoder for
  H.264: it decodes in software.
- Named `greenhouse` on the home network, with SSH access for the owner's computer.
- Raspberry Pi OS (Debian 12), which boots to a text console, with no desktop. It also runs the
  owner's Docker apps, which must stay available; a short downtime is fine.
- Kodi and its media under `/mnt/data` were removed on the owner's word. The folders stay, as the
  `telegram` container mounts them. 89 GB are free.

## Decided by the owner on 2027-01-01

- The existing system is kept: no new SD card, no other system. (Replaces the proposal of Raspberry
  Pi OS Lite on a spare card.)
- mpv and the receiver run in a Docker container, as the system's own mpv is 0.35 and T-ipat60
  needs a recent one. Debian 13 in a container gives mpv 0.40.
- No desktop: mpv draws straight to the screen. The two browser Tickets, T-afol39 and T-cija25,
  which needed one, are rejected.
- The player's buffer is kept in memory.

## Tried on 2027-01-01, with no screen plugged in

A pretend 1080p screen is forced in `/boot/firmware/cmdline.txt`
(`video=HDMI-A-1:1920x1080M@60D vc4.force_hotplug=1`; the original is beside it as
`cmdline.txt.before-cast`). It must be removed before the projector is plugged in.

- mpv 0.40 in a Debian 13 container, given the screen device, shows a correct 1920x1080 picture
  0.56 s after the request.
- 1080p H.264 at 24 fps in software: 0 to 1 dropped frame per run, a third of one core. ffmpeg
  alone decodes such a file at 133 fps on one core. The test picture was synthetic, 5 Mbit/s.
- Sound over HDMI does not open with nothing plugged in.

Known before: the sites tried on the computer needed no relay, the receiver fetched the streams by
itself. yt-dlp is asked for H.264 up to 1080p (`--ytdl-format` in `receiver/player.ts`), which
the Pi 5 plays in software, as tried above.

Still needs the projector: sound over HDMI, matching the film's frame rate (the pretend screen runs
at 60 Hz), and how long the projector stays black when one player hands the screen to another.

2027-01-01, found by the full review (PERF-1): the buffers have no common limit. Six players can live at once,
each allowed 3 GB by default, on 8 GB shared with the other containers. Estimated, not measured: about 6.8 GB with
45-minute episodes at 5 Mbit/s.

## Open decisions

Settled: what is under "Decided by the owner on 2027-01-01".

- What the container holds and how it gets the screen, the sound and the network: *fine for grilling*
- How it starts at boot and restarts after a crash: *fine for grilling*
- How yt-dlp is kept up to date inside it: *fine for grilling*
- The receiver must listen on the network (`CAST_HOST`), where its traffic, token included, is plain HTTP: anyone able to listen on the home network could control the player: *fine for grilling*
- What changes in the code and the docs that assumed a Pi 4 (both now say Pi 5), such as the formats asked of yt-dlp: *fine for grilling*
- How the code gets onto the Pi and is updated there: *fine for grilling*
- How much memory the receiver may take beside the other containers, and whether by smaller settings for the Pi or one budget shared by the players: *fine for grilling*
