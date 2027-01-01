---
status: open
blocked_by: [04, 05, 06]
---
# 07: The README and the glossary say how it works

**What to build:** someone who opens the README learns how the next episodes are loaded ahead, which
keys and buttons move between them, what the settings are, and what is needed to run and to test
the receiver.

- [ ] The README's "Next episodes" section describes hidden players, loading ahead to a quarter then a half, the swap, `>` and `<`, what carries to the next episode, and that a link which expired means casting again; nothing in it describes mpv's playlist
- [ ] The settings table lists the number of episodes loaded ahead, the two comfortable marks, what one player may hold and the buffers' folder, each with its default
- [ ] The README asks for mpv 0.40 or newer, and says that mpv and ffmpeg are needed to run the tests
- [ ] The README says a Raspberry Pi 5, not a Pi 4, and the code holds no comment about a Pi 4's hardware decoder
- [ ] `GLOSSARY.md` is committed, and the README, the messages shown in mpv and the popup use its words: player on screen, hidden player, swap, loaded ahead, comfortable
