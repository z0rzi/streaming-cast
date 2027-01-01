---
status: open
blocked_by: [02]
---
# 03: Previous, and an episode that cannot be played

**What to build:** after a swap, the player that left the screen stays hidden with its episode,
paused where it was. Pressing `<` brings it back at once, at that position. Further back, the
earlier episode streams from its beginning. When the episode the owner moves to cannot be played,
they are sent back to the one they came from, with a message.

- [ ] `<` right after a swap returns to the episode before at the position it was left, and the test server is asked for nothing it already served
- [ ] The player kept for previous exits at the next swap: never more than one is kept
- [ ] Two `<` in a row play the earlier episode from its beginning, in a new player
- [ ] `<` on the episode cast shows a message in mpv and changes nothing
- [ ] An episode whose stream answers 403 when reached by `>` brings the episode before back on screen, with a message in mpv naming the failure
- [ ] The same episode reached by the end of the one before closes the screen, as at the end of the list
- [ ] The unit tests of the list cover previous with and without a kept player, and a move that fails
