---
status: open
blocked_by: [03]
---
# 06: The episode's name in mpv, and next and previous outside mpv

**What to build:** mpv's title is the episode's name, and the picture shows it for a few seconds at
each start, with its place in the list. The extension's popup shows the same, and has Previous and
Next buttons. The same two controls exist as routes, for the phone remote to come.

- [ ] mpv's title is the name the receiver works out for the episode, such as "Metropolis S01E03"; when it finds none, the tab's title
- [ ] At each start on screen, the picture shows that name for 4 seconds, followed by the place in the list, such as "(2 of 5)", the episode cast being 1; a video with no list shows the name alone
- [ ] `/next` and `/previous` do what `>` and `<` do, and answer with an error message when there is no such episode
- [ ] `/status` also gives the episode's name and its place in the list
- [ ] The popup has Previous and Next buttons that call these routes, and its status line shows the name and the place
