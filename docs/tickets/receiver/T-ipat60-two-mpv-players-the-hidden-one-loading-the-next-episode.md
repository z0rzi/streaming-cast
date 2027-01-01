---
category: enhancement
triage: ready-to-spec
priority: next
origin: owner
filed: 2027-01-01
from: docs/brainstorms/2027-01-01-two-players-preload.md
blocked_by: []
---
# T-ipat60: Hidden mpv players loading the next episodes ahead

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

## Decided in the grilling of 2027-01-01

The owner answered the first rounds, then left the rest to the agent: those lines end on
(agent's call).

- One hidden player per episode found at the cast, so up to five mpv at once. Only one hidden player
  loads at a time, nearest episode first: each to 25% of its length, then each to 50%, and they stay
  there. (owner)
- The episode on screen is comfortable from 5 minutes buffered ahead, or once buffered to its end,
  and stops being so under 2 minutes. Both are settings. (owner)
- A player may hold 3 GB, a setting. An episode fits whole; a long film only loads part of itself on
  pause. (owner)
- What the owner set in one player carries to the next. Previous and next are also in the popup,
  and offered to the phone remote. A link that expired halfway only gets a message. The receiver
  does not give up on a server that refuses two fetches at once. (owner)
- Previous: the player that just closed keeps its episode, hidden, until the next swap. `<` goes
  back to it at once, where it was left. (owner)
- The keys stay `>` and `<`. After the last episode found, the player closes. The list is not
  refilled. (owner)
- The episode name is mpv's title, and shows on the picture for 4 seconds when an episode starts,
  followed by its place in the list: "Frieren: Beyond Journey's End S01E03 (2 of 5)". (owner)
- The words of `GLOSSARY.md` are used everywhere: player on screen, hidden player, swap, loaded
  ahead, comfortable. (owner)
- Carried across a swap: volume, mute, speed, the audio language, whether subtitles show and their
  language. Not carried: the quality chosen with the quality key, and the subtitle timing shift,
  which returns to zero. (agent's call)
- When the subtitles on screen were fetched by the receiver (a file of the page, or the online
  search), it looks for the new episode's by itself after the swap, once, as the subtitle key does.
  (agent's call)
- Stop, a new cast, or mpv closed by hand on the player on screen: every hidden player exits and
  the list is emptied. A new cast never reuses a hidden player. (agent's call)
- A hidden player that dies, or whose episode cannot be loaded: the others go on, and that episode
  is tried on screen when reached. (agent's call)
- An episode that cannot be played when reached: after `>`, the receiver goes back to the episode
  before, with a message in mpv; at the end of an episode, the player closes as after the last one.
  The same when the new player does not get the screen. (agent's call)
- `<` further back than the one episode kept streams that episode from its beginning. `<` on the
  episode cast and `>` on the last one say so in mpv. `>` pressed twice goes two episodes further;
  presses during a swap are taken one after the other. (agent's call)
- Hidden players load each episode from its beginning. Each player keeps what it has played, within
  its cap, so that seeking back fetches nothing. (agent's call)
- The playlist code goes in one step, with no switch between the old and the new way. A setting
  gives the number of episodes loaded ahead; at 0 nothing is loaded ahead, and the list, the keys
  and the swap still work. (agent's call)
- A video with no episode in its address, and a page read by yt-dlp, play in one player as today,
  with the bigger buffer and the wait after a stall. (agent's call)
- The README asks for mpv 0.40 or newer, the oldest version tried. (agent's call)
- The flash counts the episode cast as 1. (agent's call)

## Map

1. Two players and the order of a swap: decided
2. When the hidden players load, the comfortable marks: decided
3. How many episodes are loaded ahead, and how far: decided
4. How much a player may hold, and where: decided
5. The episode list in the receiver, next, previous, the end, the keys: decided
6. Controls reach the player on screen: decided
7. Stop, a new cast, mpv closed by hand, a hidden player that dies: decided
8. How the episode name shows in mpv: decided
9. The episode cast, and the wait after a stall: decided
10. mpv's own playlist view and keys: decided
11. An episode that cannot be played, a swap that fails: decided
12. Subtitles when the player on screen changes: decided
13. How the extension finds the episodes: decided
14. Tests, and a try on real streaming sites: decided
15. The README and the glossary: decided
16. The Pi's install and container: moved to T-zat33
17. Existing data to migrate: not applicable, because nothing is stored
18. The buffers' life: decided
19. What carries across a swap: decided
20. A link that expired halfway, beyond a message in mpv: out of scope
21. Next and previous in the popup and for the phone remote: decided
22. Giving up on a server that refuses two fetches at once: out of scope
23. Refilling the list after the four episodes found: out of scope

## Brief

**Summary:** the episodes that follow the one cast are loaded ahead by hidden mpv players, and a
swap puts the next one on screen in about half a second.

**Current behaviour:** casting an episode appends the next four to the playlist of the one mpv
(`Player.append`, fed by `addToQueue`). Each starts cold when reached, so one from a slow server
stalls every few seconds. mpv's buffer stops at 150 MB, about four minutes, so pausing does not load
an episode. After a stall mpv resumes on one second of video. The title in mpv is the tab's.

**Desired behaviour:**

- The episode cast plays in the player on screen, from the tab's position, as today. Each episode
  the extension then sends gets a hidden player: its own mpv, with no window and no sound, paused at
  the beginning.
- Hidden players load only while the episode on screen is comfortable: from 5 minutes buffered
  ahead, or buffered to its end, until it falls under 2 minutes. One loads at a time, nearest episode
  first: each to 25% of its length, then each to 50%, and no further until it is on screen.
- `>`, `/next`, or the end of an episode is a swap: the player on screen closes its window, then the
  next episode's player gets the screen and the sound and plays from its beginning, loaded ahead or
  not. The player that closed stays hidden with its episode until the next swap, then exits.
- `<` or `/previous` goes back to that episode, where it was left, with nothing fetched again. An
  episode further back streams from its beginning.
- Pause, seek, stop, the subtitle key and the quality key act on the player on screen, whichever
  mpv that is. Volume, mute, speed, the audio language, and whether subtitles show and in which
  language, carry to the next player on screen. Subtitles the receiver had fetched are looked for
  again, once, for the new episode.
- mpv's title is the name the receiver works out ("Frieren: Beyond Journey's End S01E03"), else the
  tab's title. It shows on the picture for 4 seconds when an episode starts, with its place in the
  list: "(2 of 5)".
- Every player may hold 3 GB and keeps what it has played. After a stall it resumes once 20 seconds
  of video are buffered. Nothing waits before an episode starts.
- Stop, a new cast, mpv closed by hand, or the receiver exiting, leaves no hidden player running.
- Errors: a hidden player that dies or cannot load its episode does not stop the others. An episode
  that cannot be played after `>` sends the owner back to the episode before, with a message in mpv;
  at the end of an episode, the player closes. `<` on the first episode and `>` on the last say so.

**Key interfaces:**
- `Player`: one mpv, on screen or hidden; gains what it takes to hide, to take the screen and the
  sound, to pause and resume its loading, and to report how far ahead it is buffered. `Player.append`
  and its playlist go.
- A new owner of the players and of the episode list, which the rest of the receiver talks to as
  "the player": `cast()`, the routes and `Subtitles` reach the player on screen through it.
- `addToQueue()` / the `/queue` route: the checks stay (same source, long enough, not the same
  stream twice); the episode goes to the list and to a hidden player, not to mpv's playlist.
- New routes `/next` and `/previous`. `/status` also gives the episode's name and its place in the
  list. The popup gets Previous and Next buttons.
- Settings of the receiver, beside the `CAST_*` ones: the number of episodes loaded ahead (4), the
  two comfortable marks (300 and 120 seconds), the cap per player (3 GB), the folder of the buffers.
- `queueEpisodes()` in the extension: unchanged.

**Acceptance criteria:**
- [ ] Casting an episode whose address holds its season and number gives one player on screen, and one hidden player per episode the extension sends: no window, no sound, paused
- [ ] No hidden player fetches while the episode on screen has under 5 minutes buffered ahead and is not buffered to its end; once loading ahead has started, it only stops under 2 minutes
- [ ] At most one hidden player fetches at a time; the nearest episode reaches 25% of its length first, then the others in order, then each reaches 50% in the same order, and none fetches further
- [ ] At `>`, the player on screen has released the screen before the next one asks for it, and the next episode plays from its beginning
- [ ] An episode loaded ahead plays after a swap without fetching again what it held, seen in the request log of a test server
- [ ] An episode that ends is followed by the next one by the same swap; after the last episode found, the screen closes and no mpv of the receiver is left
- [ ] `<` right after a swap returns to the episode before at the position it was left, with no new fetch; two `<` in a row stream the earlier episode from its beginning
- [ ] `<` on the episode cast and `>` on the last episode show a message in mpv and change nothing; `>` pressed twice quickly ends two episodes further
- [ ] After two swaps, `/pause`, `/seek`, `/stop`, the subtitle key and the quality key act on the player on screen, and on no other
- [ ] Volume, mute, speed and the audio language set before a swap are the same after it; the subtitle timing shift is zero; the quality is the stream's default
- [ ] Subtitles shown from the stream's own track before a swap show in the same language after it; subtitles the receiver had fetched trigger one search for the new episode
- [ ] mpv's title is the worked-out name when there is one, and the picture shows it for 4 seconds at each episode's start, followed by its place such as "(2 of 5)"
- [ ] `/next` and `/previous` do what the keys do, the popup has both buttons, and `/status` gives the episode's name and place
- [ ] After `/stop`, after a new cast, and after mpv is closed by hand on screen, no hidden player is running and the list is empty
- [ ] A hidden player killed from outside leaves the others loading; its episode still plays when reached
- [ ] An episode whose stream answers 403 when reached by `>` brings the episode before back on screen with a message in mpv; at the end of an episode, the screen closes
- [ ] Pausing the episode on screen lets it load to its end when it is under 3 GB; a seek back into what was played fetches nothing
- [ ] After a stall mpv resumes once 20 seconds of video are buffered; on a healthy source an episode starts without waiting for its buffer
- [ ] With the number of episodes loaded ahead at 0, no hidden player fetches, and `>`, `<` and the end of an episode still swap
- [ ] A film, and a YouTube page, play in one player as today, with the bigger buffer
- [ ] `Player.append` is gone, and unit tests cover the order of loading, the two marks and the moves in the list
- [ ] The README's "Next episodes" section and its settings table describe this and ask for mpv 0.40 or newer, in the words of `GLOSSARY.md`
- [ ] **User:** on a streaming site, cast an episode, wait a few minutes, press `>`: the next one starts within about a second, and a seek inside its first half is instant
- [ ] **User:** on this computer's screen, the picture is smooth after a swap

**Out of scope:**
- A link that expired for the part of an episode not loaded yet, beyond the message in mpv
- Giving up loading ahead from a server that refuses two fetches at once
- Finding more episodes after the four found at the cast
- Carrying the quality chosen with the quality key
- The install on the Pi and its container (T-zat33), the library and resume (T-azuc99), the phone remote's page (T-tari82)

### Big picture

What the owner saw drawn during the grilling, with the last decisions put in.

**The players**
- One mpv is on screen, hidden ones load the next episodes ahead
- At a swap the old player closes, then the new one opens: about a second of black
- An episode that is not loaded ahead just streams

```
on_screen.stop()                 # the screen goes black: 0.11 s on the Pi
next = hidden_player_of(next_episode)
next.gets(screen, sound)         # picture moving 0.4 to 0.5 s later
next.unpause()                   # plays from its buffer, nothing fetched again
if next.loaded_ahead == nothing:
  next.streams()                 # as an episode does today
old = on_screen
old.hides()                      # no window, no sound, paused
old.keeps(its episode, where it was left)   # for previous, until the next swap
```

- The episode cast streams from the tab's position, as today
- After a stall, mpv waits for 20 seconds of video, and never before an episode starts

**Loading ahead**
- All the future episodes load to 25% first, then all to 50%, and stay there
- Loading ahead starts when the episode on screen is 5 minutes ahead, and stops under 2 minutes
- Five mpv run at once: one on screen, and one hidden per episode found
- Only one hidden player loads at a time, nearest episode first

```
ahead = on_screen.buffered_ahead
if ahead >= 5 min or on_screen.buffered_to_its_end:    # a setting
  loading_ahead = on
if ahead < 2 min:                                      # a setting
  loading_ahead = off              # the episode on screen takes everything
# all the future episodes to 25% first, then all to 50%, and they stay there
for share in 25%, 50%:
  for episode in future_episodes:  # nearest first, one at a time
    hidden_player_of(episode).load_until(share)
```

| Player | Episode | Loads | Its turn |
| --- | --- | --- | --- |
| On screen | S01E02, cast, 24 minutes | all of it, whenever it can | always first |
| Hidden 1 | S01E03 | 6 min, later 12 min | 1st, then 5th |
| Hidden 2 | S01E04 | 6 min, later 12 min | 2nd, then 6th |
| Hidden 3 | S01E05 | 6 min, later 12 min | 3rd, then 7th |
| Hidden 4 | S01E06 | 6 min, later 12 min | 4th, then 8th |

Loading ahead starts about 30 seconds after the cast on a server at 10x playback speed, about
5 minutes after on one at 2x, and near the end of the episode on one at 1.1x.

- One player may hold 3 GB: an episode of about 1 GB fits whole, a film of 6 GB loads half on pause.
  Five players on the Pi hold one episode whole and four halves: about 3 GB, plus 1 GB for the players.

**The list and the controls**
- The episode list lives in the receiver: next, previous and the end of an episode are its job
- Previous: you watch S01E03 and press `<`. The player of S01E02 is still hidden with its episode
  in memory, so S01E02 is back at once, where you left it. It costs about 1 GB until the next swap.
- The keys stay `>` for next and `<` for previous; the popup and the phone remote get the same two
- After the last episode found, the player closes; nothing more is found: cast again
- What you set in one player carries to the next one:

| What you set | In the next player |
| --- | --- |
| Volume, mute | the same |
| Audio language, such as Japanese | the same language |
| Subtitles on, and their language | the same |
| Speed | the same |
| Quality | the stream's default |
| Subtitle timing shift | back to zero |

- The episode name is mpv's title, and shows on the picture for 4 seconds when an episode starts:
  `Frieren: Beyond Journey's End S01E03 (2 of 5)`. mpv's own playlist view lists one entry only.
