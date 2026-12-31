// Resolves to the frame holding the tab's largest video, or undefined. Doesn't touch playback.
// `waiting` means the tab has a video that won't load until someone opens the tab.
export async function findVideo(tab) {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      files: ["popout.js"],
    });
    const best = frames.reduce((a, b) => ((b.result || 0) > (a.result || 0) ? b : a));
    if (best.result > 0) return { tab, frameId: best.frameId };
    return frames.some(({ result }) => result === -1) ? { tab, waiting: true } : undefined;
  } catch {
    return undefined; // a page extensions may not touch (chrome://, the web store)
  }
}
