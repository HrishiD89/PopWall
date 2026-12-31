# PopWall

A Chrome and Edge extension that takes the videos playing in your tabs and shows them together in one popup window. Pick up to 8 videos, arrange them how you like, and control each one from the popup.

![Six YouTube tech videos playing in one popup, with the controls showing on the video under the mouse](images/popup.jpg)

## Features

- **Choose your videos.** The extension lists every tab that has a video. Nothing pops out until you tick it and press Play.
- **Automatic layout.** The grid fills the popup for any number of videos from 1 to 8, and adjusts when you add or remove one.
- **Resize and rearrange.** Drag a corner to resize a frame in proportion, drag a border to change one side, or drag a video onto another to swap them. The picture is never stretched.
- **Full playback controls.** Seek bar, back and forward 10 seconds, play/pause, speed, volume and fullscreen for each video.
- **Sound follows the mouse.** Hover over a video to hear it; the others go silent.
- **Download.** Save a video when its site serves it as a plain file.
- **Reconnects by itself.** If you reload a video's tab, the video comes back in the same place.
- **Keep on top.** Float the whole grid above your other apps, like picture-in-picture.

## Install

The extension isn't in the Chrome Web Store, so load it from this folder:

1. Download or clone this repository.
2. Open `chrome://extensions` (or `edge://extensions` in Edge).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the folder that contains `manifest.json`.
5. Refresh any video tabs that were already open.

It needs Chrome or Edge 116 or newer. There is nothing to build and there are no dependencies.

After changing or updating the files, click the reload icon on the extension's card and refresh your video tabs.

## Use

1. Open your videos in separate tabs and start them.
2. Click the extension icon, or press `Alt+Shift+V`.
3. Tick the videos you want, or click **Select all**, then press **Play**.

   <img src="images/list.png" width="320" alt="The list of video tabs, with four of six ticked and a Play 4 videos button">

While a video is in the popup, its tab is muted and its picture is blacked out. Keep the tab open, because the popup shows it live. When you remove a video or close the popup, the video pauses in its tab.

Drag a frame's corner to make one video bigger. The others adjust to fit:

![Four videos, with the first one enlarged](images/resized.jpg)

### Buttons at the top right of the popup

| Button | What it does |
|---|---|
| **+** | Opens the list to add or remove videos |
| Pause / play | Pauses or plays every video |
| Speaker | Silences everything, including sound on hover, until you turn it back on |
| Small window | Keeps the grid on top of your other apps |
| **⋯** | Fill frames (crops away black bars), Reset layout (even sizes, original order) and Remove all videos |

### Buttons on each video

Point at a video to see its seek bar, play, −10 and +10 seconds, sound and fullscreen buttons. Its **⋯** menu has the volume, the speed, a shortcut to its tab and, where possible, a download button. The **✕** at the top left takes it out of the popup.

### Mouse

| Action | Result |
|---|---|
| Hover over a video | Hear it and show its controls |
| Click a video | Play or pause |
| Double-click a video | Fullscreen (in the on-top window, it fills that window) |
| Drag a video onto another | Swap their places |
| Drag a frame's corner | Resize in proportion |
| Drag a border between frames | Change only the width or height |
| Double-click a border or corner | Make all frames even again |

### Keyboard

Shortcuts act on the video under the mouse, or on the one with sound if the mouse isn't over a video.

| Key | Action |
|---|---|
| `Space` or `K` | Play or pause |
| `←` / `→` | Back or forward 10 seconds |
| `M` | Sound on or off |
| `F` | Fullscreen |
| `1` to `8` | Listen to that video |

You can change `Alt+Shift+V` at `chrome://extensions/shortcuts`.

## How it works

1. **Finding videos.** `picker.js` runs `popout.js` in every frame of every tab. Each frame reports the size of its largest loaded video, and the tab's largest one is offered in the list. This also finds players embedded from other sites.
2. **Capturing.** When a video is chosen, `popout.js` captures it in its own page with `captureStream()`.
3. **Sending it to the popup.** A page can't hand its video stream to a page from another site, so the stream goes over a direct WebRTC connection between the tab and the popup. The two sides find each other through extension messages. No server is involved.
4. **Controlling it.** The popup's controls send commands back to the tab, where they act on the real video. That's why the seek bar covers the full length, even though the popup only receives a live stream.
5. **Cleaning up.** When the connection closes, the tab pauses its video and gets its picture and sound back. If the tab was only reloaded, the popup looks for its video for up to 20 seconds and connects again.

| File | Purpose |
|---|---|
| `manifest.json` | Extension settings, permissions and shortcut |
| `background.js` | Opens the popup, and mutes and unmutes tabs |
| `picker.html`, `picker.js` | The list for choosing videos |
| `find-video.js` | Finds the largest video in a tab |
| `popout.js` | Runs in the tabs: captures the video and carries out commands |
| `grid.html`, `grid.js` | The popup: layout, controls, sound and shortcuts |

## Test

With Node 22 or newer and Chrome installed, run:

```
node test/test.mjs
```

It opens sample videos in a hidden, temporary Chrome and checks removing, layout, sound, muting, reconnecting and error messages. To test another browser, add its path: `node test/test.mjs "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"`.

## Permissions and privacy

- **Access to all websites** is needed to find and capture videos in tabs you aren't currently looking at.
- **Scripting** is needed to run `popout.js` in those tabs.
- **Downloads** is needed to save a video when you click "Download video".

The extension has no server and collects no data. It stores two settings on your computer: whether you've used it before, and whether "Fill frames" is on.

## Limitations

- **Protected videos** (Netflix, Prime Video and similar) can't be captured. Some other sites block capturing too. Their frame shows "this site blocks capturing its video".
- **Blocked connections.** Some VPNs, privacy extensions and work computers block WebRTC, even inside one computer. The frame then says it couldn't connect.
- **Videos that haven't loaded** can't be played yet. YouTube, for example, waits until you open the tab. The list shows these tabs as "Not loaded yet", and a click opens them.
- **Picture quality** can be lower than in the tab, because the video is re-encoded on its way to the popup.
- **Many videos at once** is heavy work for a computer. If playback stutters, lower the quality in the tabs or show fewer videos.
- **Downloading** works only when a site serves the video as one plain file. Many big sites send it in pieces or protect it, so the menu says "Can't be downloaded". YouTube is left out because its terms don't allow downloading. Only download videos you have the right to keep.
- **Live streams** can't be moved with the seek bar.
- **Sound may need a click.** Browsers sometimes block sound until you click in the popup once.

## Picture credits

The screenshots show these YouTube videos, which their creators share under Creative Commons licences (CC BY, except the MIT video, which is CC BY-NC-SA):

- [How a Computer Works - from silicon to apps](https://www.youtube.com/watch?v=5f3NJnvnk7k) by Improbable Matter
- [How a CPU Works](https://www.youtube.com/watch?v=cNN_tTXABUA) by In One Lesson
- [How Computers Compute](https://www.youtube.com/watch?v=8cVsgFN3hSM) by MITK12Videos
- [A Curiously Minty Cyberdeck](https://www.youtube.com/watch?v=j262kCYZxZI) by Exercising Ingenuity
- [The Linux Kernel: What it is, and how it works!](https://www.youtube.com/watch?v=JDfo2Lc7iLU) by DenshiVideo
- [5 Ways Pi Pico 2 Takes Your Projects to the Next Level](https://www.youtube.com/watch?v=3_URFz4GSsU) by Hardware.ai
