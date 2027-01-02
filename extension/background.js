const MANIFEST_URL = /\.(m3u8|mpd)(\?|#|$)/i;
const MANIFEST_TYPE = /mpegurl|dash\+xml/i;
const SUBTITLE_URL = /\.(vtt|srt)(\?|#|$)/i;
const SUBTITLE_TYPE = /text\/vtt|subrip/i;
const EPISODE_URL = /season.*episode|episode.*season/i;
const FILE_TYPE = /^video\/(mp4|webm|x-matroska)/i;
// Headers a site may check. Cookies stay in the browser: only their presence is recorded.
const FORWARDED = ["referer", "origin", "user-agent", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest"];
const MAX_CANDIDATES = 30;

// tabId -> { candidates: [{ url, headers }], subtitles: [{ url, headers }],
//   episodeUrls: [{ url, at }], recording: session name | null }
// Mirrored to session storage, as the browser stops an idle service worker.
let tabs = {};
const ready = chrome.storage.session.get("tabs").then((s) => { tabs = { ...s.tabs, ...tabs }; });
const persist = () => chrome.storage.session.set({ tabs });
const tabState = (id) => (tabs[id] ??= { candidates: [], subtitles: [], episodeUrls: [], recording: null });

const requests = new Map(); // requestId -> headers sent
let captureQueue = {}; // session -> entries
let captureTimer = null;

async function call(path, body = {}) {
  const { receiver = "http://127.0.0.1:8765", token = "" } = await chrome.storage.local.get(["receiver", "token"]);
  try {
    const post = async (path, body) => {
      const res = await fetch(receiver.replace(/\/$/, "") + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      return res.json();
    };
    let result = await post(path, body);
    // A slow answer comes in several calls, as the browser stops a worker that waits too long on one.
    while (result.pending) result = await post("/result", { id: result.pending });
    return result;
  } catch {
    return { ok: false, error: `No receiver at ${receiver}` };
  }
}

function record(session, entry) {
  (captureQueue[session] ??= []).push({ at: new Date().toISOString(), ...entry });
  captureTimer ??= setTimeout(async () => {
    const batch = captureQueue;
    captureQueue = {};
    captureTimer = null;
    for (const [name, entries] of Object.entries(batch)) await call("/capture", { session: name, entries });
  }, 1000);
}

chrome.webRequest.onSendHeaders.addListener(
  (d) => { if (d.tabId >= 0) requests.set(d.requestId, d.requestHeaders ?? []); },
  { urls: ["http://*/*", "https://*/*"] },
  ["requestHeaders", "extraHeaders"],
);

chrome.webRequest.onHeadersReceived.addListener(
  (d) => { if (d.tabId >= 0) onResponse(d); },
  { urls: ["http://*/*", "https://*/*"] },
  ["responseHeaders"],
);

const forget = (d) => requests.delete(d.requestId);
chrome.webRequest.onCompleted.addListener(forget, { urls: ["<all_urls>"] });
chrome.webRequest.onErrorOccurred.addListener(forget, { urls: ["<all_urls>"] });

async function onResponse(d) {
  const sent = requests.get(d.requestId) ?? [];
  await ready;
  const tab = tabState(d.tabId);
  const type = d.responseHeaders?.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";

  if (d.type === "main_frame") {
    tab.candidates = [];
    tab.subtitles = [];
    tab.episodeUrls = [];
    persist();
  }

  const isManifest = MANIFEST_URL.test(d.url) || MANIFEST_TYPE.test(type);
  const isFile = d.type === "media" && FILE_TYPE.test(type);
  const isCandidate = (isManifest || isFile) && d.statusCode < 300;
  const isSubtitle = !isCandidate && d.statusCode < 300 && (SUBTITLE_URL.test(d.url) || SUBTITLE_TYPE.test(type));
  const list = isCandidate ? "candidates" : isSubtitle ? "subtitles" : null;
  if (list && !tab[list].some((c) => c.url === d.url)) {
    const headers = {};
    for (const h of sent) {
      if (FORWARDED.includes(h.name.toLowerCase())) headers[h.name] = h.value;
    }
    tab[list] = [...tab[list], { url: d.url, headers }].slice(-MAX_CANDIDATES);
    persist();
    chrome.action.setBadgeText({ tabId: d.tabId, text: String(tab.candidates.length) }).catch(() => {});
  }

  if (d.type !== "main_frame" && EPISODE_URL.test(d.url) && d.url.length < 2000) {
    tab.episodeUrls = [...tab.episodeUrls.filter((r) => r.url !== d.url), { url: d.url, at: Date.now() }].slice(-10);
    persist();
  }

  if (tab.recording && !["image", "stylesheet", "font"].includes(d.type)) {
    record(tab.recording, {
      event: "request",
      candidate: isCandidate,
      type: d.type,
      method: d.method,
      status: d.statusCode,
      contentType: type,
      url: d.url,
      initiator: d.initiator,
      headers: Object.fromEntries(
        sent.map((h) => {
          const name = h.name.toLowerCase();
          const shown = FORWARDED.includes(name) || name.startsWith("sec-fetch") || name === "range";
          return [h.name, shown ? h.value : "[present]"];
        }),
      ),
    });
  }
}

// A page that switches videos without reloading: forget the episode of the previous one, but
// not the requests made for this one just before the address changed.
chrome.tabs.onUpdated.addListener(async (id, { url }) => {
  if (!url) return;
  await ready;
  if (!tabs[id]) return;
  tabs[id].episodeUrls = tabs[id].episodeUrls.filter((r) => r.at > Date.now() - 3000);
  persist();
});

chrome.tabs.onRemoved.addListener(async (id) => {
  await ready;
  delete tabs[id];
  persist();
});

/** Runs in every frame of the page: many sites put their player in an iframe. */
function inspectVideos(pause) {
  const area = (v) => v.clientWidth * v.clientHeight;
  const video = [...document.querySelectorAll("video")].sort((a, b) => area(b) - area(a))[0];
  if (!video) return null;
  if (pause) video.pause();
  return {
    frame: location.href,
    source: video.currentSrc.slice(0, 4000),
    position: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : null,
    encrypted: Boolean(video.mediaKeys),
    area: area(video),
  };
}

async function mainVideo(tabId, pause = false) {
  const frames = await chrome.scripting
    .executeScript({ target: { tabId, allFrames: true }, func: inspectVideos, args: [pause] })
    .catch(() => []);
  return frames.map((f) => f.result).filter(Boolean).sort((a, b) => b.area - a.area)[0] ?? null;
}

/** What the page says it is showing, to find subtitles for it. */
function describePage() {
  // Same patterns as EPISODE in receiver/identify.ts, but for "1x02", too common in free text.
  const marker = /\bS\d{1,2}\s*[:.,-]?\s*(?:E|EP)\s*\d{1,3}\b|\b(?:season|saison|series)\s*\d{1,2}\D{1,12}?(?:episode|épisode|ep\.?)\s*\d{1,3}\b/gi;
  const found = (document.body?.innerText ?? "").slice(0, 200_000).match(marker) ?? [];
  const seasons = [...document.querySelectorAll("a[href]")].flatMap((a) => {
    const season = a.textContent.trim().match(/^(?:season|saison)\s*(\d{1,2})$/i)?.[1];
    return season ? [{ season: Number(season), url: a.href }] : [];
  });
  const { title, artist, album } = navigator.mediaSession?.metadata ?? {};
  return {
    media: { title, artist, album },
    ogType: document.querySelector('meta[property="og:type"]')?.content,
    markers: [...new Set(found.map((m) => m.toUpperCase().replace(/\s+/g, " ")))].slice(0, 5),
    seasons: seasons.slice(0, 50),
    title: document.title,
    ogTitle: document.querySelector('meta[property="og:title"]')?.content,
    heading: document.querySelector("h1")?.textContent.trim().slice(0, 200),
    jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')]
      .map((s) => s.textContent)
      .filter((s) => s.length < 100_000)
      .slice(0, 10),
  };
}

/** What the receiver needs to play the video of a tab. */
async function describe(tab, state, video) {
  const described = await chrome.scripting
    .executeScript({ target: { tabId: tab.id }, func: describePage, world: "MAIN" })
    .then(([r]) => r.result, () => undefined);
  return {
    pageUrl: tab.url,
    title: tab.title,
    position: video?.position,
    duration: video?.duration,
    source: video?.source,
    encrypted: video?.encrypted,
    candidates: state.candidates,
    subtitles: state.subtitles,
    page: { ...described, requests: state.episodeUrls.map((r) => r.url) },
  };
}

async function cast(tab) {
  const current = ++run; // Ends the search for the episodes of the previous video.
  await ready;
  const state = tabState(tab.id);
  const badge = (text, color) => {
    chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color }).catch(() => {});
    chrome.action.setBadgeText({ tabId: tab.id, text }).catch(() => {});
  };
  badge("...", "#666666");
  const video = await mainVideo(tab.id);
  const request = await describe(tab, state, video);
  const result = await call("/cast", request);
  if (result.ok) await mainVideo(tab.id, true);
  if (state.recording) record(state.recording, { event: "cast", page: tab.url, video, about: request.page, result });
  badge(result.ok ? "ON" : "!", result.ok ? "#2e7d32" : "#c62828");
  chrome.storage.session.set({ lastResult: result });
  if (result.queue) queueEpisodes(tab, result.queue, current).catch(console.error);
  return result;
}

// The video cast loads first.
const START_AFTER = 10_000;
const LOOK_FOR = 40_000;
const READ_FOR = 5000;
let run = 0;

/** Opens the next episodes one by one, out of sight, and sends their streams to the receiver's list. */
async function queueEpisodes(tab, { id, minimum, next }, current) {
  await new Promise((resolve) => setTimeout(resolve, START_AFTER));
  while (next.length && current === run) {
    const [wanted, ...others] = next;
    const found = await openEpisode(tab, wanted, minimum, () => current === run);
    const result = found && (await call("/queue", { queue: id, wanted, ...found }));
    // Not there: the next address is the first episode of the following season.
    next = result?.next ?? others;
  }
}

/** What the page at `url` plays, once its video is long enough not to be an ad. */
async function openEpisode(from, url, minimum, wantedStill) {
  // Muted before the page loads, so that it makes no sound.
  const { id } = await chrome.tabs.create({ url: "about:blank", active: false, windowId: from.windowId });
  await chrome.storage.session.set({ episodeTab: id });
  try {
    await chrome.tabs.update(id, { muted: true });
    // The browser loads no video in a tab never shown, unless the tab is made to believe it is.
    await chrome.debugger.attach({ tabId: id }, "1.3");
    await chrome.debugger.sendCommand({ tabId: id }, "Emulation.setFocusEmulationEnabled", { enabled: true });
    await chrome.tabs.update(id, { url });
    const until = Date.now() + LOOK_FOR;
    let video = null;
    while (Date.now() < until && wantedStill()) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      video = await mainVideo(id);
      if (tabState(id).candidates.length && video?.duration >= minimum) break;
    }
    const state = tabState(id);
    if (!wantedStill() || !state.candidates.length) return null;
    // A short video is an ad: it says nothing of the episode, whose stream may be there already.
    const shown = video?.duration >= minimum ? video : null;
    const described = describe(await chrome.tabs.get(id), state, shown);
    // The tab closes on return, which ends the reading: wait for it, but not for a page that hangs.
    await Promise.race([described, new Promise((resolve) => setTimeout(resolve, READ_FOR))]);
    return described;
  } catch {
    return null; // The tab was closed.
  } finally {
    await chrome.tabs.remove(id).catch(() => {});
    await chrome.storage.session.remove("episodeTab");
  }
}

// The browser stopped the worker before it could close its tab.
chrome.storage.session.get("episodeTab").then(({ episodeTab }) => {
  if (episodeTab) chrome.tabs.remove(episodeTab).catch(() => {});
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "cast" && tab) cast(tab);
  if (command === "subtitles") call("/subtitles");
});

const actions = {
  async info({ tabId }) {
    const { candidates, recording } = tabState(tabId);
    return { candidates: candidates.map((c) => c.url), recording, status: await call("/status") };
  },
  cast: async ({ tabId }) => cast(await chrome.tabs.get(tabId)),
  /** Reloads the tab when starting, so the log holds the page's first requests. */
  async record({ tabId, on }) {
    const tab = await chrome.tabs.get(tabId);
    const state = tabState(tabId);
    if (!on) {
      if (state.recording) record(state.recording, { event: "stop", video: await mainVideo(tabId) });
      state.recording = null;
    } else {
      const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
      state.recording = `${stamp}_${new URL(tab.url).hostname}`;
      record(state.recording, { event: "start", page: tab.url, title: tab.title });
      await chrome.tabs.reload(tabId);
    }
    await persist();
    return { ok: true };
  },
  control: ({ path, body }) => call(path, body),
};

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  ready.then(() => actions[message.action](message)).then(reply, (e) => reply({ ok: false, error: String(e) }));
  return true;
});
