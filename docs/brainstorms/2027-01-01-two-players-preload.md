# Loading the next episodes ahead, and the receiver on the Pi

Brainstorm of 2026-12-31 and 2027-01-01. It started from: the episode cast plays fine, the queued
ones sometimes come from a slow server and stall every few seconds.

## Landed

- Two mpv players: one on screen, one hidden that loads the next episode ahead. Each is a normal
  streaming mpv, so seeking, subtitles and lengths work as today.
- The hidden player loads while the current episode is "comfortable", with two marks so that it
  does not flicker on and off.
- The episode list moves from mpv's playlist to the receiver: next, previous and moving on at the
  end become its job. An episode that is not loaded ahead just streams.
- The swap: the old player closes, then the new one opens, everywhere. A second of black is fine.
- The episode cast is streamed from the tab's position, with a much bigger buffer, so that pausing
  fills the whole episode.
- After a stall, mpv waits for 20 seconds of video before it resumes. No wait before an episode starts.
- The choice of a server stays the owner's, through the site's own favourite.
- A slow server with nothing loaded ahead is accepted as it is.
- The Pi is a Raspberry Pi 5 with 8 GB, named `greenhouse`. Kodi and its media are removed. mpv and
  the receiver run there in a Docker container, with no desktop, the buffer kept in memory.

## Dropped

- Downloading the episodes to files: needs ffmpeg to merge separate audio tracks, stops forward
  seeks past what is downloaded, restarts when going back, and the file's length keeps changing.
- The receiver fetching everything itself, several connections at once: the server measured answered
  none of 16 requests sent 4 and 8 at a time, while one extra connection got 4x playback speed.
- Speed-testing the queued episodes, or pausing a download to see whether it helps: overengineering.
- Remembering the servers tried, or switching servers for the owner: they want that control, a
  faster server may be in the wrong language or show an ad, and it depends on each site.
- Joining the episodes into one long video: one seek bar for all, subtitles to shift, audio tracks
  in a different order from one episode to the next.
- Loading the next episode only once the current one is complete: replaced by "comfortable".
- Buffering before an episode starts: it delays healthy servers too.
- mpv's own `--prefetch-playlist`: it only opens the next link, and does nothing for HLS.
- NixOS on the Pi, Debian "unstable" packages on Raspbian, or another system: not needed with the
  container. NixOS may come later; the Pi 5 is the board it supports least well.

## Still open

- The two "comfortable" marks: *fine for grilling*
- The buffer cap per player: *fine for grilling*
- How many episodes are loaded ahead, one or several: *fine for grilling*
- The keys for next and previous, and what previous does: *fine for grilling*
- How the episode name shows in mpv: *fine for grilling*
- What stop, a new cast, or closing mpv by hand does to the players: *fine for grilling*
- A try on real streaming sites, on the computer's screen: *fine for grilling*
- The container on the Pi: start at boot, sound, keeping yt-dlp fresh: *fine for grilling*
- The code and the Tickets that assume a Pi 4: *fine for grilling*
- Whether to reject the two browser Tickets, T-afol39 and T-cija25: *fine for grilling*

## Reservation

The two players were only tried on test videos, not on a streaming site. Two fetches from one server
at once were fine on the one server measured; others may be stricter. Sound over HDMI and the
projector's blanking at a swap are untested.
