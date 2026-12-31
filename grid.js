import { findVideo } from "./find-video.js";

const grid = document.getElementById("grid");
const app = document.getElementById("app");
const pin = document.getElementById("pin");
const params = new URLSearchParams(location.search);

const tiles = new Map(); // tab id -> { tile, video, port, remove }

// Sizes as fractions of the popup, one entry per row: { height, widths }.
let rows = [];
const MIN_SIZE = 0.15;
const CONNECT_TIMEOUT = 8000;
const RECONNECT_TIMEOUT = 20_000;

// Videos per row: 2, 2+1, 2+2, 3+2, 3+3, 3+2+2, 3+3+2. Every row fills the full width.
function evenRows(count) {
  const rowCount = Math.ceil(count / Math.ceil(Math.sqrt(count))) || 0;
  return Array.from({ length: rowCount }, (_, row) => {
    const inRow = Math.ceil((count - row) / rowCount);
    return { height: 1 / rowCount, widths: Array(inRow).fill(1 / inRow) };
  });
}

// Keeps the sizes the user dragged until a video is added or removed.
function layout() {
  if (rows.flatMap((row) => row.widths).length !== tiles.size) rows = evenRows(tiles.size);
  const ordered = inOrder();
  let top = 0;
  rows.forEach(({ height, widths }, row) => {
    let left = 0;
    widths.forEach((width, col) => {
      const { tile } = ordered.shift();
      Object.assign(tile.style, {
        left: `${left * 100}%`, top: `${top * 100}%`, width: `${width * 100}%`, height: `${height * 100}%`,
      });
      // The corner handle sits on the side that has a neighbour to give or take space.
      tile.dataset.side = widths.length === 1 ? "" : col < widths.length - 1 ? "right" : "left";
      tile.dataset.edge = rows.length === 1 ? "" : row < rows.length - 1 ? "bottom" : "top";
      left += width;
    });
    top += height;
  });
}

function makeResizable(tile) {
  for (const handle of tile.querySelectorAll(".resize")) {
    handle.addEventListener("dblclick", () => {
      rows = [];
      layout();
    });
    handle.addEventListener("pointerdown", (down) => {
      down.preventDefault();
      handle.setPointerCapture(down.pointerId);
      let col = inOrder().findIndex((other) => other.tile === tile);
      let row = 0;
      while (col >= rows[row].widths.length) col -= rows[row++].widths.length;
      const { widths } = rows[row];
      const box = tile.getBoundingClientRect();

      // Each axis: this frame's size, the neighbour it trades space with, and the drag direction.
      const axes = [];
      if (!handle.classList.contains("y") && widths.length > 1) {
        const other = col < widths.length - 1 ? col + 1 : col - 1;
        axes.push({
          pixels: box.width, size: widths[col], pair: widths[col] + widths[other],
          moved: (event) => (event.clientX - down.clientX) * Math.sign(other - col),
          set: (size, rest) => { widths[col] = size; widths[other] = rest; },
        });
      }
      if (!handle.classList.contains("x") && rows.length > 1) {
        const other = row < rows.length - 1 ? row + 1 : row - 1;
        axes.push({
          pixels: box.height, size: rows[row].height, pair: rows[row].height + rows[other].height,
          moved: (event) => (event.clientY - down.clientY) * Math.sign(other - row),
          set: (size, rest) => { rows[row].height = size; rows[other].height = rest; },
        });
      }

      // One scale for both axes keeps the frame's proportions when dragging the corner.
      const min = Math.max(...axes.map((axis) => MIN_SIZE / axis.size));
      const max = Math.min(...axes.map((axis) => (axis.pair - MIN_SIZE) / axis.size));
      const sum = (value) => axes.reduce((total, axis) => total + value(axis), 0);
      const onMove = (event) => {
        const scale = 1 + sum((axis) => axis.moved(event) * axis.pixels) / sum((axis) => axis.pixels ** 2);
        for (const axis of axes) {
          const size = axis.size * Math.min(max, Math.max(min, scale));
          axis.set(size, axis.pair - size);
        }
        layout();
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("lostpointercapture", () => {
        handle.removeEventListener("pointermove", onMove);
      }, { once: true });
    });
  }
}

function setButton(button, icon, label) {
  button.querySelector("use").setAttribute("href", `#icon-${icon}`);
  button.title = button.ariaLabel = label;
}

function giveSound(video) {
  setAllMuted(false);
  for (const other of grid.querySelectorAll("video")) {
    other.muted = other !== video;
  }
}

// Explicit play(): the autoplay attribute pauses muted videos when the window is covered.
function start(video) {
  if (!video.srcObject) return; // it starts when its stream arrives
  video.play().catch(() => { // the browser refuses sound before a click
    video.muted = true;
    video.play().catch(() => {}); // removed meanwhile
  });
}

// Gives the sound to the first working video, unless another one has it.
function passSound() {
  const first = inOrder().find(({ video }) => video.isConnected);
  if (!first || allMuted || anySound()) return;
  giveSound(first.video);
  start(first.video);
}
const anySound = () => [...grid.querySelectorAll("video")].some((video) => !video.muted);

function formatTime(seconds) {
  const s = Math.floor(seconds);
  const mmss = `${Math.floor(s / 60) % 60}:${String(s % 60).padStart(2, "0")}`;
  return s < 3600 ? mmss : `${Math.floor(s / 3600)}:${mmss.padStart(5, "0")}`;
}

// The controls drive the real video in its tab. Returns a function that shows its state.
function addControls(tile, video, port) {
  tile.append(document.getElementById("controls").content.cloneNode(true));
  const part = (name) => tile.querySelector(`.${name}`);
  const [seek, play, time, mute, volume, speed] =
    ["seek", "play", "time", "mute", "volume", "speed"].map(part);
  const download = part("download");
  let duration = 0;
  let file;
  let dragging = false;
  const showTime = (t) => {
    time.textContent = duration ? `${formatTime(t)} / ${formatTime(duration)}` : "Live";
  };

  part("back").addEventListener("click", () => port.postMessage({ skip: -10 }));
  part("forward").addEventListener("click", () => port.postMessage({ skip: 10 }));
  for (const target of [play, video]) {
    target.addEventListener("click", () => port.postMessage({ toggle: true }));
  }
  download.addEventListener("click", () => chrome.downloads.download({ url: file }));
  speed.addEventListener("change", () => {
    port.postMessage({ rate: Number(speed.value) });
    speed.blur();
  });
  // Give the keyboard back to the shortcuts after a slider is dragged.
  for (const slider of [seek, volume]) slider.addEventListener("pointerup", () => slider.blur());
  seek.addEventListener("input", () => {
    dragging = true;
    showTime(seek.valueAsNumber);
  });
  seek.addEventListener("change", () => {
    dragging = false;
    port.postMessage({ seek: seek.valueAsNumber });
  });

  mute.addEventListener("click", () => {
    if (video.muted) giveSound(video);
    else video.muted = true;
  });
  volume.addEventListener("input", () => {
    video.volume = volume.valueAsNumber;
    giveSound(video);
  });
  video.addEventListener("volumechange", () => {
    tile.classList.toggle("sound", !video.muted);
    showMuted();
  });
  const showMuted = () => setButton(mute, video.muted ? "muted" : "sound", video.muted ? "Sound on (M)" : "Sound off (M)");
  showMuted();

  const toggleFull = async () => {
    const doc = tile.ownerDocument;
    if (doc.fullscreenElement) return doc.exitFullscreen();
    if (tile.classList.contains("solo")) return tile.classList.remove("solo");
    // The on-top window can't go fullscreen, so the video fills that window instead.
    await tile.requestFullscreen().catch(() => tile.classList.add("solo"));
  };
  video.addEventListener("dblclick", toggleFull);
  part("full").addEventListener("click", toggleFull);

  return (state) => {
    duration = state.duration;
    file = state.file;
    download.disabled = !file;
    download.textContent = file ? "Download video" : "Can't be downloaded";
    download.title = file ? "" : "This site streams the video or protects it, so there is no file to download.";
    tile.dataset.paused = state.paused;
    updatePlayAll();
    speed.value = state.rate; // blank if the site uses a speed that isn't listed
    setButton(play, state.paused ? "play" : "pause", state.paused ? "Play (Space)" : "Pause (Space)");
    seek.disabled = !duration;
    seek.max = duration;
    if (dragging) return;
    seek.value = state.time;
    showTime(state.time);
  };
}

function addTile({ tab, frameId }, withSound) {
  const tile = document.createElement("div");
  tile.className = "tile";
  const video = document.createElement("video");
  video.playsInline = video.muted = true;
  tile.append(video);
  grid.append(tile);

  const pc = new RTCPeerConnection();
  const port = chrome.tabs.connect(tab.id, { frameId });
  const showState = addControls(tile, video, port);
  tile.querySelector(".title").textContent = tab.title;
  tile.querySelector(".go").addEventListener("click", async () => {
    const { windowId } = await chrome.tabs.update(tab.id, { active: true });
    chrome.windows.update(windowId, { focused: true });
  });
  makeSwappable(tile, video);
  makeResizable(tile);

  // Hovering takes the sound; the delay ignores videos the mouse only passes over.
  let hover;
  tile.addEventListener("mouseenter", () => {
    hover = setTimeout(() => {
      if (allMuted || !video.muted || !video.isConnected) return;
      giveSound(video);
      start(video);
    }, 150);
  });
  tile.addEventListener("mouseleave", () => clearTimeout(hover));
  pc.ontrack = ({ streams }) => {
    if (video.srcObject) return; // second track of the same stream
    video.srcObject = streams[0];
    if (withSound) giveSound(video);
    start(video);
  };
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) port.postMessage({ candidate: candidate.toJSON() });
  };
  const showMessage = (text) => {
    video.remove();
    tile.querySelector(".controls")?.remove();
    delete tile.dataset.paused;
    tile.querySelector(".message").textContent = `${tile.querySelector(".title").textContent}: ${text}`;
    updatePlayAll();
  };
  const showProblem = (text) => {
    showMessage(text);
    if (withSound || !video.muted) passSound();
  };
  port.onMessage.addListener(async ({ offer, candidate, blocked, state }) => {
    if (state) {
      showState(state);
    } else if (blocked) {
      showProblem("this site blocks capturing its video");
    } else if (offer) {
      setTimeout(() => {
        if (pc.connectionState === "connected" || !video.isConnected) return;
        port.disconnect(); // popout.js gives the tab its picture and sound back
        pc.close();
        showProblem("couldn't connect to this video. A VPN, privacy extension or browser policy may be blocking WebRTC.");
      }, CONNECT_TIMEOUT);
      try {
        await pc.setRemoteDescription(offer);
        await pc.setLocalDescription();
        port.postMessage({ answer: pc.localDescription.toJSON() });
      } catch (err) {
        if (pc.signalingState !== "closed") throw err; // else removed meanwhile
      }
    } else {
      pc.addIceCandidate(candidate).catch(() => {}); // removed meanwhile
    }
  });

  const remove = () => {
    port.disconnect(); // popout.js gives the tab its picture and sound back
    pc.close();
    tile.remove();
    tiles.delete(tab.id);
    layout();
    updatePlayAll();
    if (!video.muted) passSound();
  };
  // The tab was closed, reloaded or went to another page, which may have a video too.
  const reconnect = async () => {
    pc.close();
    showMessage("reconnecting…");
    const waiting = () => tiles.get(tab.id)?.tile === tile;
    for (const end = Date.now() + RECONNECT_TIMEOUT; waiting() && Date.now() < end;) {
      const current = await chrome.tabs.get(tab.id).catch(() => undefined);
      if (!current) break;
      const found = await findVideo(current);
      if (found && !found.waiting && waiting()) {
        const { order } = tile.style;
        tile.remove();
        addTile(found, !video.muted && !allMuted && !anySound());
        tiles.get(tab.id).tile.style.order = order;
        layout();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (waiting()) remove();
  };
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // reading it keeps Chrome from logging an expected disconnect
    reconnect();
  });
  // For example when the computer wakes up or changes network.
  let connected = false;
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "connected") connected = true;
    if (pc.connectionState !== "failed" || !connected) return;
    port.disconnect();
    reconnect();
  };
  tile.querySelector(".remove").addEventListener("click", remove);
  tiles.set(tab.id, { tile, video, port, remove });
}

// Tiles are placed with CSS order: moving them in the page would interrupt playback.
const inOrder = () => [...tiles.values()].sort((a, b) => a.tile.style.order - b.tile.style.order);
let lastOrder = 0;
let dragged;

function makeSwappable(tile, video) {
  tile.style.order = ++lastOrder;
  video.draggable = true;
  video.addEventListener("dragstart", () => { dragged = tile; });
  video.addEventListener("dragend", () => { dragged = undefined; });
  tile.addEventListener("dragover", (event) => {
    if (!dragged || dragged === tile) return;
    event.preventDefault(); // allows the drop
    tile.classList.add("drop");
  });
  tile.addEventListener("dragleave", () => tile.classList.remove("drop"));
  tile.addEventListener("drop", (event) => {
    event.preventDefault();
    tile.classList.remove("drop");
    if (!dragged) return;
    [tile.style.order, dragged.style.order] = [dragged.style.order, tile.style.order];
    layout();
  });
}

const playAll = document.getElementById("play-all");
const anyPlaying = () => [...tiles.values()].some(({ tile }) => tile.dataset.paused === "false");

function updatePlayAll() {
  const playing = anyPlaying();
  setButton(playAll, playing ? "pause" : "play", playing ? "Pause all" : "Play all");
}

playAll.addEventListener("click", () => {
  const playing = !anyPlaying();
  for (const { port, video } of tiles.values()) if (video.isConnected) port.postMessage({ playing });
});

// While everything is muted, hovering stays silent until the user asks for sound again.
const muteAll = document.getElementById("mute-all");
let allMuted = false;

function setAllMuted(value) {
  allMuted = value;
  setButton(muteAll, value ? "muted" : "sound", value ? "Sound on" : "Mute all");
}
setAllMuted(false);

muteAll.addEventListener("click", () => {
  if (allMuted) {
    const first = inOrder().find(({ video }) => video.isConnected);
    if (first) giveSound(first.video);
    return;
  }
  setAllMuted(true);
  for (const { video } of tiles.values()) video.muted = true;
});
document.getElementById("remove-all").addEventListener("click", () => {
  for (const { video } of tiles.values()) video.muted = true; // or each would pass the sound on
  for (const { remove } of tiles.values()) remove();
});
document.getElementById("reset").addEventListener("click", () => {
  // The map keeps the order in which the videos were added.
  [...tiles.values()].forEach(({ tile }, i) => { tile.style.order = i + 1; });
  lastOrder = tiles.size;
  rows = [];
  layout();
});
const fit = document.getElementById("fit");
function setFill(value) {
  app.classList.toggle("fill", value);
  fit.textContent = value ? "Show whole videos" : "Fill frames";
  localStorage.fill = value;
}
setFill(localStorage.fill === "true");
fit.addEventListener("click", () => setFill(!app.classList.contains("fill")));

// Menus close on a choice or a click elsewhere, but stay open while volume or speed is changed.
app.addEventListener("click", (event) => {
  const { target } = event;
  for (const menu of app.querySelectorAll("details[open]")) {
    if (menu.contains(target) && !target.closest(".menu button")) continue;
    menu.open = false;
    if (target.matches("video")) event.stopPropagation(); // don't pause it as well
  }
}, { capture: true });
chrome.tabs.onUpdated.addListener((id, { title }) => {
  if (title && tiles.has(id)) tiles.get(id).tile.querySelector(".title").textContent = title;
});

// Shortcuts act on the video under the mouse, else on the one with sound. 1-8 pick the sound.
function onKey(event) {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.target.closest("input, select") || (event.key === " " && event.target.closest("button, summary"))) return;
  const all = inOrder().filter(({ video }) => video.isConnected);
  const current = all.find(({ tile }) => tile.matches(":hover")) ?? all.find(({ video }) => !video.muted) ?? all[0];
  if (!current) return;
  const button = {
    " ": "play", k: "play", ArrowLeft: "back", ArrowRight: "forward", m: "mute", f: "full",
  }[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (button) current.tile.querySelector(`.${button}`).click();
  else if (all[event.key - 1]) giveSound(all[event.key - 1].video);
  else return;
  event.preventDefault();
}
document.addEventListener("keydown", onKey);

// Shows exactly these tabs; videos that stay keep playing undisturbed.
async function show(tabIds, soundTab) {
  for (const [id, { remove }] of tiles) if (!tabIds.includes(id)) remove();
  const tabs = (await chrome.tabs.query({})).filter((tab) => tabIds.includes(tab.id) && !tiles.has(tab.id));
  for (const found of await Promise.all(tabs.map(findVideo))) {
    if (found && !found.waiting && !tiles.has(found.tab.id)) addTile(found, found.tab.id === soundTab);
  }
  layout();
}

function closePanel() {
  app.querySelector("#panel")?.remove();
}

document.getElementById("choose").addEventListener("click", () => {
  if (app.querySelector("#panel")) return closePanel();
  const panel = app.ownerDocument.createElement("iframe");
  panel.id = "panel";
  panel.title = "Choose videos";
  panel.src = chrome.runtime.getURL("picker.html");
  app.append(panel);
});
grid.addEventListener("click", closePanel);

// From picker.js, in the toolbar popup or in the panel above.
chrome.runtime.onMessage.addListener(({ list, show: tabIds }, sender, sendResponse) => {
  if (list) {
    sendResponse([...tiles.keys()]);
  } else if (tabIds) {
    closePanel();
    show(tabIds, tiles.size ? undefined : tabIds[0]);
    if (!documentPictureInPicture.window) focusWindow();
  }
});

async function focusWindow() {
  const { id } = await chrome.windows.getCurrent();
  chrome.windows.update(id, { focused: true });
}

// Only a picture-in-picture window can float above other apps, and it needs a click here.
pin.addEventListener("click", async () => {
  const pip = await documentPictureInPicture.requestWindow({ width: innerWidth, height: innerHeight });
  pip.document.head.append(document.querySelector("style").cloneNode(true));
  pip.document.body.append(app);
  pip.document.addEventListener("keydown", onKey);
  pin.remove();
  for (const video of grid.querySelectorAll("video")) start(video);
  pip.addEventListener("pagehide", () => window.close());
  const { id } = await chrome.windows.getCurrent();
  chrome.windows.update(id, { state: "minimized" });
});

const chosen = params.get("tabs").split(",").map(Number);
const activeTab = Number(params.get("active"));
show(chosen, chosen.includes(activeTab) ? activeTab : chosen[0]);
