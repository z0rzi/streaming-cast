# Streaming Cast

Send the video playing in your browser to another screen, with one keystroke.

- **`extension/`**: a Brave / Chromium extension. It notices the streams a tab loads and sends
  them, with the current position, to the receiver.
- **`receiver/`**: a small service (Bun) that plays them in mpv. YouTube pages go through yt-dlp;
  for other sites, it checks each stream and plays the one on screen.

Some sites (kinogo.no is one) play an ad in place of the video when their files are not asked for the
way their own player does. The receiver recognises their streams, and asks the same way.

DRM-protected videos (Netflix, Disney+...) cannot be cast.

The goal is to run the receiver on a Raspberry Pi 5 plugged into a projector. Until then, it runs
on the same computer as the browser.

## Setup

You need [Bun](https://bun.sh), mpv 0.40 or newer, yt-dlp, and Python 3 for the online subtitle search.

```sh
bun install
bun run setup   # the subtitle search, in .venv/
bun start       # the receiver, on http://127.0.0.1:8765
```

Then, in the browser:

1. Open `brave://extensions`, turn on **Developer mode**, and load `extension/` with **Load unpacked**.
2. Paste the token from `~/.config/streaming-cast/token` in the popup, under **Settings**.
3. Set the shortcuts in `brave://extensions/shortcuts`.

## Next episodes

When the page's address holds a season and an episode (`/tv/456/1/2`, `?season=1&episode=2`...),
casting it also finds the next four episodes. After the last episode of a season comes the first of
the following one. An address with the episode alone (`/watch/some-show-c6fbj/4`) works too, but the
following season is then found only if the page links to its seasons as "Season 1", "Season 2"...

Each of them gets a hidden player: an mpv with no picture and no sound, which loads the episode ahead
while you watch. Hidden players load one at a time, the nearest episode first: each to a quarter of
its episode, then each to half. They only load while the episode on screen is comfortable, that is
with five minutes fetched ahead, or all the rest, and they stop when it falls under two minutes.
Every player, hidden or not, loads its first minute at full speed, then two seconds of video per second,
as some sites block for an hour whoever asks too much at once. While a site blocks, what was fetched
still plays, and the rest is waited for; an episode not open yet is refused, with how long is left.
When an episode stalls, pause it for a while: it goes on loading, up to its end if the buffer can
hold it.

`>` in mpv, or **Next** in the popup, goes to the next episode, which also starts by itself at the
end of the one on screen. This is a swap: the player on screen is hidden, and kept until the next
swap, then the player of the next episode takes the screen. An episode not loaded ahead gets a new
player, and just streams. `<`, or **Previous**, goes back to the episode you just left, where you left
it; further back, episodes start from their beginning.

The volume, mute, speed, audio language and subtitles carry to the next episode. The subtitle timing
and the quality picked with `_` do not.

To find them, the extension opens each page in a muted background tab, for up to 40 seconds, then
closes it, starting ten seconds after the cast. The browser says that the extension is debugging it
meanwhile: it loads no video in a hidden tab otherwise. An episode is left out, and the list usually
ends there, when its page waits for a click, or shows only an ad, or when it plays from another source
than the video cast: another format, or no audio language in common. A site that lets you pick a
server may go back to its first one on each page; if it can remember a favourite, set it there.

The stream links expire after a while, often some hours, and loading ahead does not renew them. When
mpv says that the video stopped before its end, or could not play the next episode, cast again.

## Subtitles

`Alt+j` in the player shows English subtitles, and pressing it again tries the next ones: the
video's own track, then a file the page loaded, then OpenSubtitles. For the online search, the
title and episode are guessed from the page. When the guess is wrong, type `Name (1968)` or
`Name S01E02` in the popup. `z` and `Shift+z` shift the timing, `v` hides the subtitles.

An [opensubtitles.com](https://www.opensubtitles.com) account is optional. To use one, create
`~/.config/streaming-cast/opensubtitles.json`, readable by you alone (`chmod 600`):

```json
{ "username": "...", "password": "..." }
```

## Settings

Environment variables of the receiver. A number left empty takes its default. The receiver does not
start with one that is mistyped or negative, and says which.

| Variable | Default | |
| --- | --- | --- |
| `CAST_HOST`, `CAST_PORT` | `127.0.0.1`, `8765` | Where it listens. The traffic is not encrypted. |
| `CAST_SUB_LANG` | `en` | `en` or `fr` |
| `CAST_LOAD_AHEAD` | `4` | How many of the next episodes are loaded ahead. `0` turns it off: they stream when reached. Above `4`, more episodes are looked for. |
| `CAST_COMFORTABLE_FROM`, `CAST_COMFORTABLE_UNDER` | `300`, `120` | Seconds fetched ahead from which the episode on screen is comfortable, and under which it no longer is. The second cannot be above the first. |
| `CAST_LOAD_SPEED` | `2` | Seconds of video each player fetches per second, besides those played. Lower it if a site answers "HTTP error 429"; `0` removes the limit. |
| `CAST_BUFFER_GB` | `3` | What one player may hold, in GB, more than `0`. There is one player per episode loaded ahead, besides the one on screen and the one just left. |
| `CAST_BUFFER_DIR` | mpv's own | The folder of the buffers, which disappear with their players |
| `CAST_MPV_ARGS` | | Extra mpv options, separated by spaces |
| `CAST_CONFIG_DIR` | `~/.config/streaming-cast` | The token and the account |
| `CAST_CAPTURE_DIR` | `captures/` | See below |
| `CAST_PYTHON` | `.venv/bin/python` | The Python that runs the subtitle search |

## When a site does not work

Tick **Record this tab's network calls** in the popup, play the video and cast it. The log lands
in `captures/`. It leaves out cookies and passwords, but holds full addresses, which can contain
access tokens: do not share it as it is.

While the receiver cannot be reached, what is recorded waits in the browser, and is lost if you quit
it. When too much waits, the rest is left out, and a `full` line in the log marks the place.

## Development

```sh
bun run test    # needs mpv and ffmpeg: some tests run real players, with no window
bun run build   # type check
```

Tickets are in `docs/tickets/`.
