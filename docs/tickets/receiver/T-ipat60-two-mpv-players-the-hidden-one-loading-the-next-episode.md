---
category: enhancement
triage: needs-grilling
priority: next
origin: owner
filed: 2027-01-01
from: docs/brainstorms/2027-01-01-two-players-preload.md
blocked_by: []
---
# T-ipat60: Two mpv players, the hidden one loading the next episode ahead

Casting an episode queues the next four in mpv's playlist (`queueEpisodes` in
`extension/background.js`, `addToQueue` in `receiver/server.ts`, `Player.append` in
`receiver/player.ts`). Each starts cold when reached. When one comes from a slow server, it stalls
every few seconds, and the owner has to pause by hand again and again.

What is wanted: the next episode is already loaded when the owner gets to it, without taking
bandwidth from the one playing; and pausing any episode lets the whole of it load.

## Landed in the brainstorm

- **Two players.** One mpv is on screen. A second one, hidden (no window, no sound, paused), loads
  the next episode into its buffer. Each is a normal streaming mpv: seeking, subtitles and lengths
  work as today. An episode that is not loaded ahead just streams.
- **Priority.** The hidden player loads while the episode on screen is "comfortable", and stops when
  it is not, with two marks so that it does not flicker on and off.
- **The swap.** At the next-episode key or at the end of an episode, the player on screen closes,
  then the hidden one gets the screen and the sound. A second of black is fine. The player that
  closed becomes the hidden one, for the episode after. The same order on the computer and on the Pi.
- **The episode list moves to the receiver.** Each mpv holds one episode, so next, previous and
  moving on at the end are the receiver's job, not mpv's playlist. The playlist code of d553ab1 and
  3db88a7 is replaced; how the extension finds the episodes stays.
- **Controls reach the player on screen**: pause, seek, stop, the subtitle key, the quality key.
- **Buffer.** Much bigger than mpv's 150 MB, so that pausing fills a whole episode; in memory on the
  Pi, which has 8 GB. mpv deletes it by itself when it exits.
- **After a stall**, mpv waits for 20 seconds of video before resuming (`cache-pause-wait`). No wait
  before an episode starts.
- **The episode cast** is streamed from the tab's position, as today.
- **The episode name** should be readable from mpv: today the title is the tab's ("Frieren: Beyond
  Journey's End | Movy"), while the receiver already works out "Frieren: Beyond Journey's End S01E02".
- The choice of a server stays the owner's. A slow server with nothing loaded ahead is accepted.

## Tried

On 2026-12-31 and 2027-01-01, with test videos served locally:

| Question | mpv 0.42, this computer | mpv 0.40, container on the Pi 5 |
| --- | --- | --- |
| A hidden, paused player buffers by itself | yes | yes |
| Its loading can be paused (`cache-secs` 1) and resumed (`cache-secs` back, then a seek in place) | yes | yes |
| It gets a picture and sound later without fetching again (`vo`, `ao` set at runtime) | yes | yes |
| Seeking inside the buffer fetches nothing | yes | yes |
| Buffer files left after exit | none | none |

On the Pi, on a pretend 1080p screen with no desktop: a swap took 0.5 to 0.6 s (screen released in
0.11 s, new picture moving 0.4 to 0.5 s later). 1080p H.264 played in software with 0 to 1 dropped
frame per run, a third of one core; the hidden player used 3 to 4% of a core and 130 to 260 MB. A
second player asking for the screen while the first holds it fails, and the first keeps playing.
mpv 0.35, the one of the Pi's own system, was not tested.

A slow server measured while playing: 1.1x to 1.8x playback speed, in bursts. One extra connection
beside mpv's got 4x; 4 and 8 at once got no answer at all.

## Dropped, with the reason

- Downloading the episodes to files: ffmpeg to merge separate audio tracks, no forward seek past
  what is downloaded, a restart when going back, a length that keeps changing.
- The receiver fetching the streams itself with several connections: refused by the server measured.
- Speed tests of the queued episodes, and pausing a download to see whether it helps: overengineering.
- Remembering or switching servers for the owner: they keep that choice.
- Joining the episodes into one long video: fragile.
- Loading ahead only once the current episode is complete: replaced by "comfortable".
- Buffering before an episode starts: it delays healthy servers too.

Reservation: nothing above was tried on a streaming site. Hardware decoding after a swap is not
tested on this computer. Some servers may refuse two fetches at once.

## Open decisions

Settled: what is under "Landed in the brainstorm".

- The two marks that say the episode on screen is comfortable (proposed: load above 5 minutes ahead, stop under 2): *fine for grilling*
- How much each player may buffer (proposed: 3 GB): *fine for grilling*
- How many episodes are loaded ahead, one hidden player or several (owner's question of 2027-01-01): *fine for grilling*
- The keys for next and previous, and what previous does: *fine for grilling*
- How the episode name shows in mpv, as the title and for a few seconds at the start, or on demand: *fine for grilling*
- What stop, a new cast, and closing mpv by hand do to the players: *fine for grilling*
- A try on real streaming sites on this computer's screen, hardware decoding after a swap included: *fine for grilling*
