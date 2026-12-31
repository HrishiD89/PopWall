chrome.runtime.onMessage.addListener(({ show, activeTab, muted }, sender, sendResponse) => {
  if (show) {
    openGrid(show, activeTab);
    sendResponse();
  } else if (muted !== undefined) {
    // popout.js mutes its tab while the grid shows it, so the sound doesn't double up.
    // A tab muted by the user or another extension stays muted.
    const { mutedInfo } = sender.tab;
    if (mutedInfo.muted && mutedInfo.extensionId !== chrome.runtime.id) return;
    chrome.tabs.update(sender.tab.id, { muted }).catch(() => {}); // tab already closed
  }
});

async function openGrid(tabIds, activeTab) {
  // An open grid hears the same message and updates itself.
  const [grid] = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
  if (grid || !tabIds.length) return;
  const url = `grid.html?tabs=${tabIds}&active=${activeTab}`;
  chrome.windows.create({ url, type: "popup", width: 1280, height: 720 });
}

// Reloading the extension closes the grid without unmuting the tabs it had muted.
chrome.runtime.onInstalled.addListener(async () => {
  for (const { id, mutedInfo } of await chrome.tabs.query({ muted: true })) {
    if (mutedInfo.extensionId === chrome.runtime.id) chrome.tabs.update(id, { muted: false });
  }
});
