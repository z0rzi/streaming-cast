---
status: open
blocked_by: []
---
# 01: One player among several, with the bigger buffer

**What to build:** a prefactor the owner already feels. A new module owns the players and is what
the cast, the routes and the subtitles talk to; for now it holds the single player on screen, and
mpv's playlist still carries the next episodes. Every player gets the bigger buffer, so pausing an
episode or a film lets the whole of it load, and the wait of 20 seconds after a stall. `Player` can
also be started hidden, take the screen and the sound later, give them back, hold and resume its
loading, and report how far it is buffered: nothing uses that yet, but the first tests with a real
mpv prove it.

- [ ] Casting a film, a YouTube page and an episode plays as before, and `/pause`, `/seek`, `/stop`, `/status`, the subtitle key and the quality key work as before, all through the new module
- [ ] A player started hidden has no picture and no sound, is paused, and fetches its video by itself, seen in the request log of a local test server
- [ ] A hidden player told to hold its loading stops fetching, and fetches again once told to resume
- [ ] A hidden player given the screen and the sound plays from its buffer: the test server is asked for nothing it already served
- [ ] A player reports the seconds buffered ahead, whether it is buffered to its end, and its length
- [ ] Pausing the player on screen lets a test episode load to its end, past mpv's former 150 MB limit when the episode is bigger; a seek back into what was played fetches nothing
- [ ] Every player is started with a cap of 3 GB, the buffers' folder when the setting gives one, and a wait of 20 seconds of video after a stall; on a healthy source an episode starts without waiting for its buffer
- [ ] The two new settings (what one player may hold, the buffers' folder) are read like the existing `CAST_*` ones
- [ ] The tests with a real mpv use null outputs, make their test episodes with ffmpeg, and leave no mpv running when they end
