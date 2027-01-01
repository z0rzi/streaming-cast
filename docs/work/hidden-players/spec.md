---
date: 2027-01-01
closes: [T-ipat60]
---
# Hidden players load the next episodes ahead

## Problem Statement

When the owner casts an episode of a series, the receiver finds the next four and puts them in mpv's
playlist. Each of them starts cold when the owner reaches it. When one comes from a slow server, it
stalls every few seconds, and the owner has to pause by hand, again and again, to let it load.
Pausing does not help much either: mpv stops loading after about four minutes of video. And in mpv,
nothing says which episode is playing: the title is the browser tab's.

## Solution

The episodes that follow the one cast are loaded ahead while the owner watches. The receiver runs
one mpv per episode: the player on screen, and hidden players, with no picture and no sound, that
each hold one of the next episodes. Hidden players only load while the episode on screen is
comfortable, so they never take what it needs. When the owner goes to the next episode, or when an
episode ends, a swap happens: the player on screen closes, and the next episode's player takes the
screen in about half a second, playing from what it already holds.

The receiver keeps the episode list itself, so next and previous work from mpv's keys, from the
extension's popup, and later from the phone remote. Pausing any episode lets the whole of it load.
mpv shows the episode's name.

## User Stories

1. As the owner, I want the next episode to be loaded ahead while I watch the current one, so that it plays without stalling even from a slow server.
2. As the owner, I want loading ahead to stop as soon as the episode on screen is short of video, so that what I am watching is never slowed down by what comes next.
3. As the owner, I want loading ahead to start again by itself once the episode on screen is comfortable, so that I have nothing to manage.
4. As the owner, I want every episode found at the cast to get some of its video loaded ahead, so that jumping two or three episodes further still starts smoothly.
5. As the owner, I want the nearest episode to be served first, so that the one I will most likely watch next is ready first.
6. As the owner, I want each future episode loaded to a quarter, then each to a half, so that memory and bandwidth are shared between them.
7. As the owner, I want one hidden player to load at a time, so that a server which dislikes several connections is not upset.
8. As the owner, I want to press `>` and see the next episode within about a second, so that moving on feels instant.
9. As the owner, I want the next episode to start by itself when one ends, so that I can keep watching without touching anything.
10. As the owner, I want an episode that was not loaded ahead to simply stream when I reach it, so that going forward always works.
11. As the owner, I want the screen to go black for a moment between two episodes rather than see two windows fight, so that the swap is clean on the computer and on the Pi.
12. As the owner, I want to press `<` right after a swap and be back where I was in the episode before, so that pressing next by mistake costs nothing.
13. As the owner, I want `<` pressed further back to play the earlier episode from its beginning, so that previous always does something sensible.
14. As the owner, I want a message in mpv when there is no next or no previous episode, so that I know the key was heard.
15. As the owner, I want `>` pressed twice to take me two episodes further, so that skipping is predictable.
16. As the owner, I want pausing an episode to let the whole of it load, so that a slow episode can be watched after a short wait.
17. As the owner, I want to seek anywhere in an episode, loaded or not, so that loading ahead never limits where I can go.
18. As the owner, I want seeking back into what I already watched to be instant, so that replaying a scene fetches nothing.
19. As the owner, I want mpv to wait for 20 seconds of video after a stall before it resumes, so that a slow episode gives fewer, longer pauses instead of a stall every few seconds.
20. As the owner, I want an episode to start at once on a healthy server, so that the wait after a stall never delays a normal start.
21. As the owner, I want the volume, the mute state and the speed I set to stay the same in the next episode, so that I do not set them again each time.
22. As the owner, I want the audio language I chose to be chosen in the next episode too, so that a series does not flip from Japanese to French.
23. As the owner, I want subtitles to keep showing in the same language in the next episode, so that I do not press the subtitle key at every episode.
24. As the owner, I want the receiver to look for the next episode's subtitles by itself when it had fetched the current one's, so that fetched subtitles follow me as well.
25. As the owner, I want the subtitle timing shift to go back to zero at each episode, so that a correction made for one file does not break the next.
26. As the owner, I want the pause, seek and stop controls, the subtitle key and the quality key to act on the episode I am watching, so that nothing I do reaches a hidden player.
27. As the owner, I want mpv's title to be the episode's name, so that I can tell which episode is playing.
28. As the owner, I want the episode's name and its place in the list to show on the picture for a few seconds when it starts, so that each swap tells me where I am.
29. As the owner, I want Previous and Next buttons in the extension's popup, so that I can change episode from the browser.
30. As the owner, I want the popup to show the episode's name and place, so that I can check it without looking at the projector.
31. As the owner of the phone remote to come, I want next and previous to exist as controls of the receiver, so that the remote only has to call them.
32. As the owner, I want stopping, casting something else, or closing mpv to end every hidden player, so that nothing keeps loading or using memory behind my back.
33. As the owner, I want a hidden player that crashes to change nothing else, so that one bad episode does not spoil the evening.
34. As the owner, I want to be sent back to the episode I was watching, with a message, when the next one cannot be played, so that I am not left with a black screen.
35. As the owner, I want a message in mpv when an episode stops because its link expired, so that I know to cast again.
36. As the owner, I want a film or a YouTube video to play as today, so that loading ahead never gets in the way of a single video.
37. As the owner, I want a film to benefit from the bigger buffer and the wait after a stall too, so that pausing helps there as well.
38. As the owner, I want a setting for the number of episodes loaded ahead, so that I can lower it on a small machine or turn it off.
39. As the owner, I want settings for the two comfortable marks and for what one player may hold, so that I can tune them to my line and my memory.
40. As the owner, I want a setting for where the buffers are kept, so that on the Pi they live in memory and spare the SD card.
41. As the owner, I want the buffers to disappear when the players exit, so that no cleanup is ever needed.
42. As the owner, I want the README to say how next episodes work and which mpv is needed, so that I can set it up again later.
43. As a developer, I want the rules of loading ahead and of the episode list to be plain functions, so that they are tested without starting mpv.
44. As a developer, I want a few tests that run real mpv players with no picture and no sound, so that hiding, loading ahead and the swap are proven against the real player.

## Implementation Decisions

**The players**

- `Player` stays "one mpv driven over its socket", and is no longer the only one. It can start hidden
  (no picture, no sound, paused) or as the player on screen; it can take the screen and the sound
  later, and give them back; it can hold and resume its own loading; and it reports how far its
  episode is buffered ahead, whether it is buffered to its end, and its length.
- Hiding is done with mpv's null picture and sound outputs, set while mpv runs. Tried on mpv 0.40
  and 0.42: the buffer survives the change and nothing is fetched again. Holding the loading is done
  by lowering mpv's read-ahead to one second; resuming needs the read-ahead restored and a seek to
  the player's own position, without which a paused mpv does not start reading again.
- Every player gets a buffer of up to 3 GB, kept in a folder given by a setting (mpv's own temporary
  folder by default), and keeps what it has played within that cap. mpv unlinks these files itself.
  Every player waits for 20 seconds of video after a stall. No player waits before it starts.
- A new module owns the players and the episode list. The rest of the receiver (the cast, the
  routes, the subtitles) talks to it as it talked to the single player, and it passes each call to
  the player on screen. Keys pressed in a player's window come back tagged with their player, and
  only the player on screen is listened to.
- mpv's playlist is no longer used: each mpv holds one episode. `Player.append` disappears, and so
  does the constant `EPISODES_AHEAD`, replaced by a setting.

**The episode list**

- The list holds the episode cast, then each episode the extension sends through the `/queue` route,
  in order. The checks of that route stay as they are (same source as the cast, long enough not to be
  an ad, not a stream already in the list). The extension's search for episodes is unchanged.
- Each episode sent gets a hidden player at once, up to the number of episodes loaded ahead. With
  that number at 0, episodes enter the list and get a player only when reached.
- Next (the `>` key, the `/next` route, the end of an episode) and previous (the `<` key, the
  `/previous` route) are moves in the list, taken one after the other: a move asked during a swap
  waits for it.
- A swap, in this order: the player on screen stops and gives up the screen; only then the target
  episode's player takes the screen and the sound and plays. The order is the same on every machine,
  as a screen with no desktop accepts one player at a time.
- The player that left the screen stays hidden, paused where it was, until the next swap. Previous
  returns to it. At the next swap it exits. An episode further back has no player: it gets a new one
  and streams from its beginning.
- After the last episode of the list ends, every player exits and the screen closes.
- When the target of a swap cannot play (its stream is refused, or its player does not get the
  screen): after a move asked by the owner, the receiver swaps back to the episode it came from and
  says so in mpv; after an episode's end, it closes as at the end of the list.
- Stop, a new cast, and the player on screen being closed by hand end every hidden player and empty
  the list. A new cast never reuses a hidden player.

**Loading ahead**

- One rule, a plain function of the players' states, says which hidden player may load. The episode
  on screen becomes comfortable at 300 seconds buffered ahead, or when buffered to its end, and
  stops being comfortable under 120 seconds: two settings, with the gap between them keeping the
  rule from flickering.
- While it is comfortable, one hidden player loads: the nearest future episode that has not reached
  25% of its length; when all have, the nearest that has not reached 50%; then none. The player kept
  for previous never loads.
- A hidden player that exits or cannot open its episode is left out of the rule. Its episode keeps
  its place in the list.

**What carries across a swap**

- The volume, the mute state, the speed, the audio language, and whether subtitles show and in which
  language, are read from the player that leaves the screen and applied to the one that takes it.
  Languages are matched by language, not by track number, and left at the stream's default when the
  new episode lacks them.
- The subtitle timing shift and the quality chosen with the quality key are not carried.
- The subtitle search belongs to the episode on screen: it is reset at each swap with that episode's
  page and files. When the subtitles showing before the swap had been fetched by the receiver (a file
  of the page, or the online search), one search runs by itself for the new episode.

**The name, the routes, the popup**

- Each player's title is the name the receiver works out for its episode (the same as for the
  subtitle search), or the tab's title when it finds none. At each start on screen, the picture
  shows it for 4 seconds, followed by the episode's place in the list, the episode cast being 1.
- New routes `/next` and `/previous`. `/status` also returns the episode's name and its place.
- The popup gets Previous and Next buttons, and shows the name and the place in its status line.

**Settings**, all of the receiver, named like the existing ones: the number of episodes loaded ahead
(4), the two comfortable marks (300 and 120 seconds), what one player may hold (3 GB), the folder of
the buffers (none: mpv's own).

**Names that disappear:** `append` (the method of `Player`), `EPISODES_AHEAD`.

## Testing Decisions

A good test here says what the owner would see or what the server would be asked, never which mpv
command was sent.

- **The rules, as plain functions.** Which hidden player loads next (the two marks and their gap,
  the order of the two passes, the stop at 50%, a player that exited, the number at 0), and the
  moves in the list (next, previous with and without a kept player, both ends, a move that fails).
  Prior art: `nextVideoTrack`, `pickBest`, `nextEpisodeUrls`, tested the same way.
- **The players, with real mpv.** A few tests start the module that owns the players, with mpv's
  null outputs standing for the screen, against a small local server that serves test episodes
  slowly and logs what it is asked. They show: a hidden player fetches by itself and stops when held;
  a swap releases the screen before the next player asks for it; an episode loaded ahead is not
  fetched again; previous resumes; stop leaves no mpv running. The test episodes are made by the
  tests with ffmpeg. mpv and ffmpeg are needed to run the suite, and the README says so. This seam is
  new: the existing tests start no process.
- The extension has no tests, and gets none: the popup's buttons are a user check.
- **Only the owner can check:** on a streaming site, that the next episode starts within about a
  second after a few minutes of watching, and that a seek inside its first half is instant; on the
  computer's screen, that the picture is smooth after a swap; in the popup, that Previous and Next
  work and the name shows.

## Out of Scope

- A link that expired for the part of an episode not loaded yet, beyond the message in mpv.
- Giving up loading ahead from a server that refuses two fetches at once.
- Finding more episodes after the four found at the cast.
- Carrying the quality chosen with the quality key.
- The install on the Pi and its container (T-zat33), the library and resume (T-azuc99), the phone
  remote's page (T-tari82).

## Further Notes

- The Ticket's Brief holds the Big picture the owner approved by eye, and the measurements: a swap
  took 0.5 to 0.6 s on the Pi 5, a hidden player costs 3 to 4% of a core and 130 to 260 MB.
- Nothing here was tried on a streaming site, and hardware decoding after a swap is untested on the
  computer: both are user checks.
- `GLOSSARY.md` was written during the grilling and is not committed yet: this work commits it.
