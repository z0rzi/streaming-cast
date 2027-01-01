---
category: bug
triage: needs-triage
priority:
origin: agent
filed: 2027-01-01
from: hidden-players
blocked_by: []
---
# T-mege62: A new cast keeps the audio and quality track numbers of the video before

Seen with a script during the review of hidden-players: after choosing the second quality and the
second audio track of a video, casting another one in the same window starts it on its own second
quality and second audio track. `Player.play` resets neither `vid` nor `aid`, and did not before that
work either. Between two episodes of a list this is handled: the quality goes back to the default, and
the audio is matched by language.

To reproduce: cast a video with two qualities and two audio languages, press `_` and `#`, then cast
another such video without stopping.
