---
status: open
blocked_by: [02]
---
# 05: What the owner set carries to the next episode

**What to build:** the owner turns the volume down, picks Japanese audio, shows subtitles and speeds
playback up. At the next swap, the new player on screen has the same settings. Subtitles the
receiver had fetched for one episode are looked for again, by itself, for the next.

- [ ] The volume, the mute state and the speed set before a swap are the same after it
- [ ] The audio language chosen before a swap is chosen after it when the new episode has it, whatever its track number; when it has not, the stream's default plays
- [ ] Subtitles showing from the stream's own track before a swap show in the same language after it; hidden subtitles stay hidden
- [ ] Subtitles the receiver had fetched (a file of the page, or the online search) trigger one search for the new episode after the swap, with the usual message in mpv
- [ ] The subtitle timing shift is zero after a swap, and the quality is the stream's default
- [ ] The same holds after `<`, towards the player kept for previous when Task 03 is built
