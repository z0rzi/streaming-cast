# Plan: hidden players

| Task | Title | Blocked by |
| --- | --- | --- |
| 01 | One player among several, with the bigger buffer | - |
| 02 | The episode list in the receiver, and the swap to the next episode | 01 |
| 03 | Previous, and an episode that cannot be played | 02 |
| 04 | Hidden players load the next episodes ahead | 02 |
| 05 | What the owner set carries to the next episode | 02 |
| 06 | The episode's name in mpv, and next and previous outside mpv | 03 |
| 07 | The README and the glossary say how it works | 04, 05, 06 |

03, 04 and 05 can be built in any order once 02 is done.

## User checks

- On a streaming site, in the owner's browser with the extension reloaded: cast an episode of a series, watch a few minutes, press `>`. The next episode should start within about a second, and a seek inside its first half should be instant.
- Same evening: press `<` right after a swap. The episode before should be back at once, where it was left, with the same volume, audio language and subtitles.
- On the computer's screen: the picture should be smooth after a swap, as it was before it.
- In the extension's popup: Previous and Next should change episode, and the status line should show the episode's name and its place, such as "2 of 5".
- On a slow server, if one is met: pausing for a few minutes should let the whole episode load, and playing should then go on without stalling.

## Why this cut

- **01 is a prefactor.** The whole work rests on the receiver no longer assuming a single mpv. Doing
  that first, with behaviour unchanged, makes 02 to 05 small, and it already delivers the bigger
  buffer and the wait after a stall. It also sets up the tests with a real mpv, which every later
  Task adds to.
- **02 before 04.** The list and the swap work without loading ahead, and can be judged alone: an
  episode not loaded ahead just streams. 04 then only adds the hidden players and their rule.
- **04 carries the risk**: holding and resuming the loading of a paused mpv is the one part that
  depends on mpv's behaviour (a seek in place is needed to wake it). It was tried on mpv 0.40 and
  0.42 with test videos only.
- The names that disappear go in two steps: `append` with 02, `EPISODES_AHEAD` with 04, which is the
  last Task to touch either and carries the search for both.
- `GLOSSARY.md` sits uncommitted in the working tree since the grilling: 07 commits it, and any
  earlier Task may commit it with its own changes.
