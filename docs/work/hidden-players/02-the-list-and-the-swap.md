---
status: open
blocked_by: [01]
---
# 02: The episode list in the receiver, and the swap to the next episode

**What to build:** the owner casts an episode; the episodes the extension sends enter a list kept by
the receiver, not mpv's playlist. Pressing `>`, or reaching the end of an episode, is a swap: the
player on screen closes, then a new player takes the screen with the next episode, streaming from
its beginning. Nothing is loaded ahead yet. Stopping, casting something else or closing mpv ends
everything.

- [ ] An episode accepted by the `/queue` route is in the receiver's list, in order, and mpv's playlist holds one entry; the route's refusals (another source, too short, a stream already there) are unchanged
- [ ] At `>`, the player on screen has released the screen before the next one asks for it, and the next episode plays from its beginning
- [ ] An episode that ends is followed by the next one by the same swap
- [ ] After the last episode of the list ends, the screen closes and no mpv of the receiver is left
- [ ] `>` on the last episode shows a message in mpv and changes nothing
- [ ] `>` pressed twice quickly ends two episodes further, the second move taken after the first swap
- [ ] After two swaps, `/pause`, `/seek`, `/stop`, the subtitle key and the quality key act on the player on screen, and the subtitle search is the new episode's
- [ ] After `/stop`, after a new cast, and after mpv is closed by hand on screen, no other mpv of the receiver is running and the list is empty
- [ ] The moves in the list are a plain function with unit tests: next, the last episode, a move asked during a swap
- [ ] `grep -rnwE "append" --include="*.ts" --include="*.js" receiver extension` prints nothing
