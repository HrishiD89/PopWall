// Runs in every frame of every tab. Returns the area of the frame's largest video (0 if
// none, -1 if there is one that hasn't loaded yet), then streams that video to grid.js when it connects.
(() => {
  const videos = () => [...document.querySelectorAll("video")]
    .filter((v) => v.clientWidth > 100 && v.clientHeight > 60);
  const largestVideo = () => videos().filter((v) => v.readyState > 0)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];

  if (!globalThis.popWallReady) {
    globalThis.popWallReady = true;
    chrome.runtime.onConnect.addListener(send);
  }

  const video = largestVideo();
  if (video) return video.clientWidth * video.clientHeight;
  return videos().some((v) => v.currentSrc || v.src) ? -1 : 0;

  // The address of a video that the site serves as one plain file, else undefined. Streams
  // and protected videos have none, and YouTube's terms don't allow downloading.
  function fileOf(video) {
    if (!/^https?:/.test(video.currentSrc) || video.mediaKeys) return undefined;
    const { hostname, pathname } = new URL(video.currentSrc);
    const excluded = /(^|\.)(youtube|googlevideo)\.com$/.test(hostname) || /\.(m3u8|mpd)$/i.test(pathname);
    return excluded ? undefined : video.currentSrc;
  }

  async function send(port) {
    let video = largestVideo();
    let stream;
    try {
      stream = video.captureStream();
    } catch {
      port.postMessage({ blocked: true }); // DRM, or cross-origin media without CORS
      return;
    }

    // A page can't hand its stream to another site's page, so it goes over a local WebRTC link.
    const pc = new RTCPeerConnection();
    const senders = ["video", "audio"].map((kind) => [kind, pc.addTransceiver(kind, {
      direction: "sendonly",
      streams: [stream],
      sendEncodings: [kind === "video" ? { maxBitrate: 8_000_000 } : { maxBitrate: 128_000 }],
    }).sender]);
    const sendTracks = () => {
      for (const [kind, sender] of senders) {
        const track = stream.getTracks().find((t) => t.kind === kind && t.readyState === "live");
        sender.replaceTrack(track ?? null);
      }
    };
    sendTracks();
    // The old tracks end when the player loads another source (ads, next video).
    const recapture = () => {
      try {
        stream = video.captureStream();
        sendTracks();
      } catch {
        port.postMessage({ blocked: true });
        stop();
      }
    };
    const listeners = new AbortController();
    const { signal } = listeners;

    const sendState = (event) => {
      if (!chrome.runtime?.id) { // the extension was reloaded or removed
        stop();
        if (event.type === "play") video.play(); // someone just started it again
        return;
      }
      port.postMessage({
        state: {
          time: video.currentTime,
          duration: Number.isFinite(video.duration) ? video.duration : 0, // 0: live stream
          paused: video.paused,
          rate: video.playbackRate,
          file: fileOf(video),
        },
      });
    };
    const follow = () => {
      video.addEventListener("loadeddata", recapture, { signal });
      // The tracks also end with the video, so replaying it needs new ones.
      video.addEventListener("playing", () => {
        if (senders.some(([, sender]) => sender.track?.readyState === "ended")) recapture();
      }, { signal });
      for (const type of ["timeupdate", "seeked", "play", "pause", "ended", "durationchange", "ratechange"]) {
        video.addEventListener(type, sendState, { signal });
      }
      sendState();
      // The popup shows this video live, so it can't be paused here. Black it out instead,
      // the way picture-in-picture does; the captured picture isn't affected.
      video.style.setProperty("filter", "brightness(0)", "important");
      if (video.paused) video.play().catch(() => {}); // a paused video would show as black
    };
    // Some sites replace the whole player for the next video.
    const watch = setInterval(() => {
      const next = !video.isConnected && largestVideo();
      if (!next) return;
      video = next;
      follow();
      recapture();
    }, 1000);
    const stop = () => {
      clearInterval(watch);
      listeners.abort();
      pc.close();
      video.pause(); // before the tab gets its sound back
      video.style.removeProperty("filter");
      if (chrome.runtime?.id) chrome.runtime.sendMessage({ muted: false });
    };
    port.onDisconnect.addListener(stop);
    // A page kept for the Back button loses its port without being told.
    window.addEventListener("pagehide", stop, { signal });
    port.onMessage.addListener(({ answer, candidate, seek, skip, toggle, playing, rate }) => {
      if (seek !== undefined) video.currentTime = seek;
      else if (skip) video.currentTime += skip;
      else if (rate) video.playbackRate = rate;
      else if (toggle ? video.paused : playing) video.play().catch(() => {});
      else if (toggle || playing === false) video.pause();
      else if (answer) pc.setRemoteDescription(answer);
      else pc.addIceCandidate(candidate).catch(() => {}); // closed meanwhile
    });
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) port.postMessage({ candidate: candidate.toJSON() });
    };

    chrome.runtime.sendMessage({ muted: true });
    follow();
    await pc.setLocalDescription();
    if (!signal.aborted) port.postMessage({ offer: pc.localDescription.toJSON() });
  }
})();
