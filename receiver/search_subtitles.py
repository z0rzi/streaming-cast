"""Find and download one subtitle. Reads a JSON request on stdin, prints a JSON result.

Request: {title, year?, season?, episode?, language, skip: [ids], directory, duration?, account?: {username, password}}
Result:  {ok, path, id, provider, rejected: [ids], warning?} or {ok: false, error, rejected, more}
`more`: other matches were left untried.
"""

import json
import logging
import re
import sys
from pathlib import Path

from babelfish import Language
from subliminal import AsyncProviderPool, Episode, Movie, compute_score, region

PROVIDERS = ["opensubtitles", "gestdown"]
# Lets anyone search, but only downloads for a logged-in user.
WITH_ACCOUNT = "opensubtitlescom"
MAX_DOWNLOADS = 4


def key(subtitle):
    return f"{subtitle.provider_name}:{subtitle.subtitle_id}"


def fits(text, duration):
    """Whether the last line comes near the end of the video. Same limits as subtitles.ts."""
    ends = re.findall(r"--> *(\d+):(\d+):(\d+)", text)
    if not duration or not ends:
        return True
    last = max(int(h) * 3600 + int(m) * 60 + int(s) for h, m, s in ends)
    return duration * 0.7 < last < duration + 90


def main(req):
    region.configure("dogpile.cache.memory")
    title, season, episode = req["title"], req.get("season"), req.get("episode")
    extra = {"year": req["year"]} if req.get("year") else {}
    if season is not None and episode is not None:
        video = Episode(f"{title} S{season:02}E{episode:02}.mkv", title, season, episode, **extra)
        required = {"series", "season", "episode"}
    else:
        video = Movie(f"{title}.mkv", title, **extra)
        required = {"title"} | set(extra)

    account = req.get("account")
    providers = [WITH_ACCOUNT, *PROVIDERS] if account else PROVIDERS
    configs = {WITH_ACCOUNT: account} if account else {}
    skip = set(req["skip"])
    with AsyncProviderPool(providers=providers, provider_configs=configs) as pool:
        found = pool.list_subtitles(video, {Language.fromietf(req["language"])})
        matching = [
            s
            for s in found
            if required <= s.get_matches(video)
            and not s.foreign_only
            and key(s) not in skip
        ]
        # Descriptions of sounds are only wanted when there is nothing else as good.
        matching.sort(key=lambda s: (-compute_score(s, video), bool(s.hearing_impaired)))
        rejected = []
        warning = {}
        for subtitle in matching:
            if subtitle.provider_name in pool.discarded_providers:
                continue
            if len(rejected) == MAX_DOWNLOADS:
                return {"ok": False, "error": "none that fits yet", "rejected": rejected, "more": True}
            downloaded = pool.download_subtitle(subtitle) and subtitle.is_valid()
            if WITH_ACCOUNT in pool.discarded_providers:
                warning = {"warning": "OpenSubtitles.com login or download failed"}
            if downloaded and fits(subtitle.text, req.get("duration")):
                name = "".join(c if c.isalnum() else "_" for c in key(subtitle))
                path = Path(req["directory"]) / f"{name}.srt"
                path.write_text(subtitle.text, encoding="utf-8")
                return {
                    "ok": True,
                    "path": str(path),
                    "id": key(subtitle),
                    "provider": subtitle.provider_name,
                    "rejected": rejected,
                    **warning,
                }
            rejected.append(key(subtitle))
    return {"ok": False, "error": "none that fits this video" if matching else "no match", "rejected": [], "more": False}


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
    print(json.dumps(main(json.load(sys.stdin))))
