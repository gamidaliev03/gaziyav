# The browser edition

[← Manual](README.md)

<img src="../../../assets/screens/en/t-web.jpg" width="100%" alt="Gaziyav in a browser tab: the sample project on the timeline, Media, the player and the inspector">

**What it is for.** Gaziyav on any computer that is not a Mac (Windows, Linux, a Chromebook), on a phone or a tablet, or on a Mac where you cannot install anything. There is no Windows build; this is the way to edit on Windows.

**How.** Open `https://gamidaliev03.github.io/gaziyav/editor/`. No install, no account. Your project is stored by your browser. You can return to editing offline after the editor has finished downloading its files. Features that download models or call an online service need internet access on first use or during the request. When a new version of the site is out, the page loads it by itself; if you are in the middle of editing, a small **A new version is ready — reload** button appears instead.

**What it has.**
- The timeline and its gestures, titles, effects, transitions, filters, [generators](generators.md), looks, import of your own files, and MP4 export in a browser with WebCodecs.
- **Music and sounds:** built-in tracks and sounds in the Audio tab, plus your own files.
- **Captions from speech** and **Remove pauses**. The open Whisper speech model runs in the page. It downloads once from Hugging Face: about 300 MB on a computer, about 140 MB on a phone.
- **A layout for phones and tablets:** the player, full-width tracks and a bottom bar with **Add · Edit · Text · Audio · Filters · Format**. Each button opens a panel. With a clip selected, **Edit** has quick actions: split, delete, duplicate, speed, reverse, freeze, mute. Undo, play and redo sit above the timeline; **Format** sets 9:16, 4:5, 1:1 or 16:9.
- Auto colour: in the clip's right-click menu, or **More tools** in the timeline toolbar.
- The inspector shows only what works in a browser ([The inspector](inspector.md)).

**In the Mac app.** Use the built-in Codex · ChatGPT or Claude chat to edit with skills. Connect your Modal or WaveSpeed account for cloud image, video, voice and lipsync. The Mac app also provides on-device tools such as background removal and voice clean-up, motion graphics, publishing and long, high-resolution exports.

**Good to know.** Projects are kept in this browser's storage, so clearing the site's data deletes them. Use **File → Save project file…** to keep an editable copy. Export MP4 when you want a finished video.

The tour as slides is on the same site: `https://gamidaliev03.github.io/gaziyav/tour/`.
