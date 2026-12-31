import { findVideo } from "./find-video.js";

const MAX_VIDEOS = 8;
const list = document.getElementById("list");
const status = document.getElementById("status");
const play = document.getElementById("play");
const help = document.getElementById("help");
const boxes = () => [...list.querySelectorAll("label:not([hidden]) input")];
const chosen = () => boxes().filter((box) => box.checked);
const selectAll = document.getElementById("all");
const clearAll = document.getElementById("none");

function updateButton() {
  const count = chosen().length;
  play.disabled = !count && !shown?.length;
  selectAll.disabled = count >= Math.min(MAX_VIDEOS, boxes().length);
  clearAll.disabled = !count;
  if (shown?.length && !count) play.textContent = "Remove all from popup";
  else if (shown) play.textContent = `Update popup (${count})`;
  else play.textContent = count ? `Play ${count} video${count > 1 ? "s" : ""}` : "Play";
  for (const box of list.querySelectorAll("input:not(:checked)")) box.disabled = count >= MAX_VIDEOS;
}

// The open grid answers with its tabs; without a grid nobody does.
const shown = await chrome.runtime.sendMessage({ list: true }).catch(() => undefined);
const tabs = await chrome.tabs.query({ windowType: "normal" });
const [active] = await chrome.tabs.query({ active: true, currentWindow: true });

help.open = !localStorage.used; // shown until the first Play

list.addEventListener("change", updateButton);
selectAll.addEventListener("click", () => {
  const free = boxes().filter((box) => !box.checked);
  for (const box of free.slice(0, MAX_VIDEOS - chosen().length)) box.checked = true;
  updateButton();
});
clearAll.addEventListener("click", () => {
  for (const box of chosen()) box.checked = false;
  updateButton();
});
updateButton();
document.querySelector("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  localStorage.used = true;
  await chrome.runtime.sendMessage({
    show: chosen().map((box) => Number(box.value)),
    activeTab: active?.id,
  });
  window.close();
});

// Rows appear as each tab answers, so one stuck tab doesn't hold up the others.
await Promise.all(tabs.map(async (tab) => {
  const row = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.value = tab.id;
  box.checked = Boolean(shown?.includes(tab.id));
  row.hidden = !box.checked; // videos already in the popup must count before their tab answers
  const icon = document.createElement("img");
  icon.alt = "";
  if (tab.favIconUrl) icon.src = tab.favIconUrl;
  const title = document.createElement("span");
  title.textContent = row.title = tab.title;
  row.append(box, icon, title);
  list.append(row);

  if (row.hidden) {
    const found = await findVideo(tab);
    if (!found) return;
    if (found.waiting) row.replaceWith(waitingRow(tab, icon));
  }
  row.hidden = false;
  status.hidden = true;
  updateButton();
}));
if (!list.querySelector("label:not([hidden]), button")) {
  status.textContent = "No videos found. Open a video in a tab and start it.";
  help.open = true;
}

// Some sites, such as YouTube, load a video only once its tab has been in front.
function waitingRow(tab, icon) {
  const row = document.createElement("button");
  row.type = "button";
  const title = document.createElement("span");
  title.textContent = row.title = tab.title;
  const hint = document.createElement("small");
  hint.textContent = "Not loaded yet. Click to open this tab.";
  title.append(hint);
  row.append(icon, title);
  row.addEventListener("click", async () => {
    const { windowId } = await chrome.tabs.update(tab.id, { active: true });
    chrome.windows.update(windowId, { focused: true });
  });
  return row;
}
