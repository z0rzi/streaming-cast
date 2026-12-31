# Streaming Cast

Send the video playing in your browser to another screen, with one keystroke.

- **`extension/`**: a Brave / Chromium extension. It notices the streams a tab loads and sends
  them, with the current position, to the receiver.
- **`receiver/`**: a small service (Bun) that plays them in mpv. YouTube pages go through yt-dlp;
  for other sites, it checks each stream and plays the one on screen.

DRM-protected videos (Netflix, Disney+...) cannot be cast.

The goal is to run the receiver on a Raspberry Pi 4 plugged into a projector. Until then, it runs
on the same computer as the browser.

## Setup

You need [Bun](https://bun.sh), mpv, yt-dlp, and Python 3 for the online subtitle search.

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
casting it also adds the next four episodes to mpv's playlist: `>` goes to the next one, `<` to the
previous one, and the next one starts by itself at the end. After the last episode of a season
comes the first of the following one.

To find them, the extension opens each page in a muted background tab, for up to 40 seconds, then
closes it, starting ten seconds after the cast. The browser says that the extension is debugging it meanwhile: it loads no video in a
hidden tab otherwise. An episode is left out when its page waits for a click, or shows only an ad,
or when it plays from another source than the video cast: another format, or no audio language in
common. A site that lets you pick a server may go back to its first one on each page; if it can
remember a favourite, set it there.
The stream links expire after a while, often some hours: cast again when one no longer plays.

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

Environment variables of the receiver:

| Variable | Default | |
| --- | --- | --- |
| `CAST_HOST`, `CAST_PORT` | `127.0.0.1`, `8765` | Where it listens. The traffic is not encrypted. |
| `CAST_SUB_LANG` | `en` | `en` or `fr` |
| `CAST_MPV_ARGS` | | Extra mpv options, separated by spaces |
| `CAST_CONFIG_DIR` | `~/.config/streaming-cast` | The token and the account |
| `CAST_CAPTURE_DIR` | `captures/` | See below |

## When a site does not work

Tick **Record this tab's network calls** in the popup, play the video and cast it. The log lands
in `captures/`. It leaves out cookies and passwords, but holds full addresses, which can contain
access tokens: do not share it as it is.

## Development

```sh
bun run test    # unit tests
bun run build   # type check
```

Tickets are in `docs/tickets/`.
