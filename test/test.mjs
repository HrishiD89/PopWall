// Runs the extension in a hidden browser with a temporary profile.
// Usage: node test/test.mjs [path to Chrome or Edge]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const browserPath = process.argv[2] ?? {
  win32: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
}[process.platform] ?? "google-chrome";
const extension = fileURLToPath(new URL("..", import.meta.url));
const clip = readFileSync(new URL("clip.webm", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = http.createServer(({ url }, res) => {
  if (url === "/clip.webm") return res.setHeader("content-type", "video/webm").end(clip);
  // /blocked plays from another origin without CORS, which can't be captured.
  const src = url === "/blocked" ? `http://localhost:${server.address().port}/clip.webm` : "/clip.webm";
  res.setHeader("content-type", "text/html");
  // /stream plays from memory, like sites that send a video in pieces.
  if (url === "/stream") {
    return res.setHeader("content-type", "text/html").end(`<title>${url}</title>
      <video loop autoplay muted style="width:640px;height:360px"></video><script>
      fetch("/clip.webm").then((r) => r.blob()).then((b) => { document.querySelector("video").src = URL.createObjectURL(b); });
      </script>`);
  }
  // /waiting has a video that hasn't loaded, like a YouTube tab nobody has opened yet.
  const start = url === "/waiting" ? 'preload="none"' : "autoplay";
  res.end(`<title>${url}</title><video src="${src}" loop ${start} muted style="width:640px;height:360px"></video>`);
}).listen(0);
await once(server, "listening");

async function withBrowser(flags, run) {
  const temp = mkdtempSync(join(tmpdir(), "popwall-"));
  const browser = spawn(browserPath, [
    "--headless=new", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", "--no-first-run",
    "--mute-audio", "--autoplay-policy=no-user-gesture-required", `--user-data-dir=${join(temp, "profile")}`,
    ...flags, "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const exited = once(browser, "exit");

  let lastId = 0;
  let buffer = "";
  const waiting = new Map();
  browser.stdio[4].setEncoding("utf8").on("data", (data) => {
    const messages = (buffer + data).split("\0");
    buffer = messages.pop();
    for (const { id, result, error } of messages.map((text) => JSON.parse(text))) {
      waiting.get(id)?.(error ? Promise.reject(new Error(error.message)) : result);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve) => {
    waiting.set(++lastId, resolve);
    browser.stdio[3].write(`${JSON.stringify({ id: lastId, method, params, sessionId })}\0`);
  });
  const attach = async (targetId) => {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    return async (expression) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (exceptionDetails) throw new Error(exceptionDetails.exception.description);
      return result.value;
    };
  };
  const open = async (url) => attach((await send("Target.createTarget", { url })).targetId);
  const load = async (path) => {
    const { id } = await send("Extensions.loadUnpacked", { path });
    for (;;) {
      const { targetInfos } = await send("Target.getTargets");
      const worker = targetInfos.find(({ type, url }) => type === "service_worker" && url.includes(id));
      if (worker) return { id, evaluate: await attach(worker.targetId) };
      await sleep(100);
    }
  };

  try {
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: temp });
    const { id, evaluate } = await load(extension);
    const openVideo = async (path) => {
      const page = await open(`http://127.0.0.1:${server.address().port}${path}`);
      await until(() => page("document.querySelector('video')?.readyState > 0"), `${path} loads`);
      const tab = await evaluate(`chrome.tabs.query({}).then((tabs) => tabs.find((t) => t.url?.endsWith("${path}")).id)`);
      return { page, tab };
    };
    const openGrid = (videos) => {
      const tabs = videos.map(({ tab }) => tab);
      return open(`chrome-extension://${id}/grid.html?tabs=${tabs}&active=${tabs[0]}`);
    };
    const muted = ({ tab }) => evaluate(`chrome.tabs.get(${tab}).then((t) => t.mutedInfo.muted)`);
    await run({ id, evaluate, temp, open, load, openVideo, openGrid, muted });
  } finally {
    await send("Browser.close");
    await exited;
    rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
}

async function until(check, what, timeout = 12_000) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (await check()) return;
  assert.fail(`Timed out: ${what}`);
}
const tiles = (grid) => grid(`[...document.querySelectorAll(".tile")].map((tile) => {
  const video = tile.querySelector("video");
  return { title: tile.querySelector(".title").textContent, left: tile.style.left, top: tile.style.top, width: tile.style.width,
    shows: video?.videoWidth > 0, sound: video?.muted === false, text: tile.querySelector(".message").textContent };
})`);
const allShow = (grid, count) => until(async () => {
  const all = await tiles(grid);
  return all.length === count && all.every(({ shows }) => shows);
}, `${count} videos show`);
const removeFirst = (grid) => grid("document.querySelector('.remove').click()");
const paused = ({ page }) => page("document.querySelector('video').paused");

const tests = {
  async "removing a video pauses it, passes the sound on and fills the row"({ openVideo, openGrid, muted }) {
    const videos = [await openVideo("/1"), await openVideo("/2"), await openVideo("/3")];
    const grid = await openGrid(videos);
    await allShow(grid, 3);
    assert.deepEqual((await tiles(grid)).map(({ left, top, width }) => [left, top, width]),
      [["0%", "0%", "50%"], ["50%", "0%", "50%"], ["0%", "50%", "100%"]]);
    assert.deepEqual((await tiles(grid)).map(({ sound }) => sound), [true, false, false]);
    assert.equal(await muted(videos[0]), true);

    await removeFirst(grid);
    assert.deepEqual((await tiles(grid)).map(({ title, width, sound }) => [title, width, sound]),
      [["/2", "50%", true], ["/3", "50%", false]]);
    await until(async () => await paused(videos[0]) && !await muted(videos[0]), "the removed video pauses");
    assert.equal(await paused(videos[1]), false);
  },

  async "the list keeps videos whose tab is slow to answer"({ id, open, openVideo, openGrid }) {
    const videos = [await openVideo("/1"), await openVideo("/2")];
    const grid = await openGrid(videos);
    await allShow(grid, 2);
    const busy = videos[1].page("for (const end = Date.now() + 4000; Date.now() < end;);");
    const picker = await open(`chrome-extension://${id}/picker.html`);
    await until(() => picker("document.querySelectorAll('label:not([hidden])').length > 0"), "the list fills");
    assert.equal(await picker("document.getElementById('play').textContent"), "Update popup (2)");
    picker("document.getElementById('play').click()");
    await busy;
    await sleep(500);
    assert.equal((await tiles(grid)).length, 2);
  },

  async "a video that hasn't loaded is offered for opening, not for playing"({ id, open, evaluate }) {
    const page = await open(`http://127.0.0.1:${server.address().port}/waiting`);
    await until(() => page("document.readyState === 'complete' && document.querySelector('video') !== null"), "the page loads");
    const picker = await open(`chrome-extension://${id}/picker.html`);
    await until(() => picker("document.querySelector('#list button')?.textContent.startsWith('/waiting')"), "the tab is listed");
    assert.equal(await picker("document.querySelectorAll('label:not([hidden])').length"), 0);
    await picker("document.querySelector('#list button').click()");
    await until(() => evaluate("chrome.tabs.query({ active: true }).then((tabs) => tabs.some((t) => t.url?.endsWith('/waiting')))"),
      "the tab opens");
  },

  async "a reloaded tab reconnects in place, a closed one leaves"({ evaluate, openVideo, openGrid }) {
    const videos = [await openVideo("/1"), await openVideo("/2")];
    const grid = await openGrid(videos);
    await allShow(grid, 2);
    await evaluate(`chrome.tabs.reload(${videos[0].tab})`);
    await until(async () => (await tiles(grid))[0].text.includes("reconnecting"), "the message shows");
    const position = "[...document.querySelectorAll('.tile')].find((t) => t.textContent.includes('/1')).style.left";
    await until(async () => (await tiles(grid)).every(({ shows, text }) => shows && !text), "both videos show again");
    assert.equal(await grid(position), "0%");
    assert.deepEqual((await tiles(grid)).filter(({ sound }) => sound).map(({ title }) => title), ["/1"]);

    await evaluate(`chrome.tabs.remove(${videos[0].tab})`);
    await until(async () => (await tiles(grid)).length === 1, "the closed tab's video leaves");
    assert.equal((await tiles(grid))[0].sound, true);
  },

  async "a plain video file can be downloaded, a stream can't"({ evaluate, openVideo, openGrid }) {
    const grid = await openGrid([await openVideo("/1"), await openVideo("/stream")]);
    await allShow(grid, 2);
    const buttons = "[...document.querySelectorAll('.download')]";
    assert.deepEqual(await grid(`${buttons}.map((b) => [b.textContent, b.disabled])`),
      [["Download video", false], ["Can't be downloaded", true]]);
    await grid(`${buttons}[0].click()`);
    await until(async () => {
      const [file] = await evaluate("chrome.downloads.search({})");
      return file?.state === "complete" && file.fileSize === clip.length;
    }, "the file downloads");
  },

  async "a replaced player is followed"({ openVideo, openGrid }) {
    const video = await openVideo("/1");
    const grid = await openGrid([video]);
    await allShow(grid, 1);
    await video.page(`{
      const next = document.createElement("video");
      Object.assign(next, { src: "/clip.webm", loop: true, muted: true });
      next.style = "width: 800px; height: 450px";
      document.querySelector("video").replaceWith(next);
    }`);
    await until(async () => !await paused(video), "the new player plays");
    await grid("document.querySelector('.play').click()");
    await until(() => paused(video), "the popup controls the new player");
    await grid("document.querySelector('.play').click()");
    const frames = "document.querySelector('.tile video').getVideoPlaybackQuality().totalVideoFrames";
    const before = await grid(frames);
    await until(async () => await grid(frames) > before + 10, "the popup shows the new player");
    await removeFirst(grid);
    await until(() => video.page("document.querySelector('video').style.filter === ''"), "the picture comes back");
  },

  async "a blocked video passes the sound on"({ openVideo, openGrid }) {
    const grid = await openGrid([await openVideo("/blocked"), await openVideo("/2")]);
    await until(async () => {
      const [blocked, other] = await tiles(grid);
      return blocked?.text.includes("blocks capturing") && other.shows && other.sound;
    }, "the second video has sound");
    for (const text of ["Play all", "Pause all"]) {
      await grid("document.getElementById('play-all').click()");
      await until(() => grid(`document.getElementById("play-all").title === "${text}"`), text);
    }
  },

  async "a tab muted by someone else stays muted"({ temp, load, openVideo, openGrid, muted }) {
    writeFileSync(join(temp, "manifest.json"), JSON.stringify({
      manifest_version: 3, name: "Muter", version: "1", background: { service_worker: "worker.js" },
    }));
    writeFileSync(join(temp, "worker.js"), "");
    const muter = await load(temp);
    const video = await openVideo("/1");
    await muter.evaluate(`chrome.tabs.update(${video.tab}, { muted: true }).then(() => {})`);
    const grid = await openGrid([video]);
    await allShow(grid, 1);
    await removeFirst(grid);
    await until(() => paused(video), "the removed video pauses");
    await sleep(500);
    assert.equal(await muted(video), true);
  },

  async "a blocked connection shows a message and frees the tab"({ openVideo, openGrid, muted }) {
    const video = await openVideo("/1");
    const grid = await openGrid([video]);
    await until(async () => (await tiles(grid))[0]?.text.includes("couldn't connect"), "the message shows", 30_000);
    await until(async () => !await muted(video), "the tab gets its sound back");
    assert.equal(await video.page("document.querySelector('video').style.filter"), "");
    await grid("document.querySelector('.remove').click()");
    assert.equal((await tiles(grid)).length, 0);
  },
};

const noWebRtc = ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp"];
for (const [name, test] of Object.entries(tests)) {
  try {
    await withBrowser(name.startsWith("a blocked connection") ? noWebRtc : [], test);
    console.log(`ok    ${name}`);
  } catch (error) {
    process.exitCode = 1;
    console.log(`FAIL  ${name}\n      ${error.message}`);
  }
}
server.close();
