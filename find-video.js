// Resolves to the frame holding the tab's largest video, or undefined. Doesn't touch playback.
export async function findVideo(tab) {
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      files: ["popout.js"],
    });
    const best = frames.reduce((a, b) => ((b.result || 0) > (a.result || 0) ? b : a));
    return best.result ? { tab, frameId: best.frameId } : undefined;
  } catch {
    return undefined; // a page extensions may not touch (chrome://, the web store)
  }
}
