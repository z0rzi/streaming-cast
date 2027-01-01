const $ = (id) => document.getElementById(id);
const say = (text) => { $("message").textContent = text; };
let tabId;
let guess = "";

const send = (action, extra = {}) => chrome.runtime.sendMessage({ action, tabId, ...extra });

async function refresh() {
  const { candidates, recording, status } = await send("info");
  $("count").textContent = candidates.length;
  $("streams").replaceChildren(
    ...candidates.map((url) => Object.assign(document.createElement("li"), { textContent: url })),
  );
  $("record").checked = Boolean(recording);
  // Keep a title being typed.
  const edited = $("title").value !== guess;
  guess = status.guess ?? "";
  if (!edited) $("title").value = guess;
  const place = status.place ? ` (${status.place} of ${status.episodes})` : "";
  say(status.ok ? (status.state === "idle" ? "Receiver ready" : `${status.state}: ${status.title}${place}`) : status.error);
}

$("cast").onclick = async () => {
  say("Casting...");
  const result = await send("cast");
  if (result.ok) await refresh();
  say(result.ok ? `Playing (${result.via})` : result.error);
};

// An edited title is searched online; otherwise the player tries the video's own subtitles first.
$("subtitles").onclick = async () => {
  const typed = $("title").value.trim();
  say("Looking for subtitles...");
  const result = await send("control", { path: "/subtitles", body: typed && typed !== guess ? { title: typed } : {} });
  if (typed) guess = $("title").value = typed;
  say(result.ok ? `Subtitles: ${result.source}` : result.error);
};

const control = (id, path, body, doing) => {
  $(id).onclick = async () => {
    if (doing) say(doing);
    const result = await send("control", { path, body });
    if (result.ok) refresh();
    else say(result.error);
  };
};
control("pause", "/pause");
control("stop", "/stop");
control("previous", "/previous", {}, "Going to the previous episode...");
control("next", "/next", {}, "Going to the next episode...");
control("back", "/seek", { seconds: -30 });
control("forward", "/seek", { seconds: 30 });

$("record").onchange = async (e) => {
  const result = await send("record", { on: e.target.checked });
  say(result.ok ? (e.target.checked ? "Recording: start the video, then cast" : "Recording stopped") : result.error);
};

for (const id of ["receiver", "token"]) {
  $(id).onchange = async (e) => {
    const value = e.target.value.trim();
    if (value) await chrome.storage.local.set({ [id]: value });
    else await chrome.storage.local.remove(id);
    refresh();
  };
}

(async () => {
  [{ id: tabId }] = await chrome.tabs.query({ active: true, currentWindow: true });
  const saved = await chrome.storage.local.get(["receiver", "token"]);
  $("receiver").value = saved.receiver ?? "";
  $("token").value = saved.token ?? "";
  $("settings").open = !saved.token;
  refresh();
})();
