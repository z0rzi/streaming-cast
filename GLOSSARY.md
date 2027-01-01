# Streaming Cast

Sending the video playing in a browser tab to another screen, and watching a series there episode
after episode.

## Language

**Cast**:
Sending the video of a browser tab to the receiver, to be played from the position it had in the tab.
_Avoid_: Send, stream to

**Receiver**:
The service that takes a cast and plays it on the screen it is plugged into.
_Avoid_: Server, backend

**Player on screen**:
The one player whose picture and sound the owner gets.
_Avoid_: Front player, main player, current player

**Hidden player**:
A player with no picture and no sound, holding one episode: one the owner has not reached
yet, or the one left at the last swap, paused where it was.
_Avoid_: Back player, second player, preloader

**Swap**:
The moment the player on screen is hidden, and kept until the next swap, and another player, a
hidden one or a new one, takes the screen in its place.
_Avoid_: Switch, handover

**Loaded ahead**:
Said of an episode a hidden player has already fetched part of, before the owner reaches it.
_Avoid_: Preloaded, prefetched, downloaded, queued

**Comfortable**:
Said of the episode on screen when enough of it is fetched ahead that hidden players may load.
_Avoid_: Healthy, safe
