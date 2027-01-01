---
status: open
blocked_by: [02]
---
# 04: Hidden players load the next episodes ahead

**What to build:** each episode the extension sends gets a hidden player straight away. While the
episode on screen is comfortable, one hidden player loads at a time, nearest episode first: each to
a quarter of its length, then each to a half. When the owner reaches an episode loaded ahead, the
swap puts its own player on screen and it plays from what it holds.

- [ ] Casting an episode, then sending four through `/queue`, gives one player on screen and four hidden players: no picture, no sound, paused at the beginning
- [ ] No hidden player fetches while the episode on screen has under 300 seconds buffered ahead and is not buffered to its end; once loading ahead has started, it stops only under 120 seconds
- [ ] At most one hidden player fetches at a time; the nearest episode reaches 25% of its length first, then the others in order, then each reaches 50% in the same order, and none fetches further
- [ ] An episode loaded ahead plays after a swap without the test server being asked again for what it served
- [ ] An episode reached before its hidden player fetched anything plays from its beginning all the same
- [ ] A hidden player killed from outside leaves the others loading; its episode still plays when reached
- [ ] The player kept for previous never loads
- [ ] With the number of episodes loaded ahead at 0, no hidden player is started, and `>`, `<` and the end of an episode still swap
- [ ] The number of episodes loaded ahead and the two comfortable marks are settings, read like the existing `CAST_*` ones
- [ ] The rule is a plain function with unit tests: the two marks and the gap between them, the order of the two passes, the stop at 50%, a player that exited, the number at 0
- [ ] `grep -rnwE "append|EPISODES_AHEAD" --include="*.ts" --include="*.js" receiver extension` prints nothing
