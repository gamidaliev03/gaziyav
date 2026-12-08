# Install

**English** · [Русский](../ru/install.md)

- [macOS](#macos): Apple silicon, macOS 14 Sonoma or later
- [Any other computer](#any-other-computer-the-browser-edition): the browser edition for Windows, Linux or a Chromebook, nothing to install

## macOS

1. Download the arm64 DMG and its SHA-256 checksum from [GitHub Releases](https://github.com/gamidaliev03/gaziyav/releases/latest). Run `shasum -a 256` followed by the path to that DMG and compare the result with the checksum for the same filename.
2. Open the DMG and drag **Gaziyav** into **Applications**.
3. Open Gaziyav from **Applications**. It requires an Apple silicon Mac (M1 or later) running macOS 14 Sonoma or later. Install on-device models as needed under **Settings → Performance → Models**.

### If macOS asks you to confirm the first launch

Current releases use an ad hoc signature. Apple has not notarised these builds. Once you have verified the download and trust its source, try opening Gaziyav. If macOS blocks the launch, open **System Settings → Privacy & Security**, choose **Open Anyway** for Gaziyav and confirm. On a managed Mac, your administrator may control that option. [Apple's first-launch guidance](https://support.apple.com/en-us/102445)

### If macOS reports a damaged app

Compare the DMG's checksum to the matching release asset first. If it differs, get a fresh copy from GitHub Releases. If it matches, check the installed copy with `codesign --verify --deep --strict /Applications/Gaziyav.app`. If the signature check fails, replace the app from the verified DMG. If the check passes and the error persists, include the exact alert and your macOS version in a [bug report](https://github.com/gamidaliev03/gaziyav/issues/new?template=bug.yml).

### Update and uninstall

To update, download the new `.dmg` and replace the app in Applications; your projects stay. To uninstall, move Gaziyav to the Bin. Its data lives in `~/Library/Application Support/Gaziyav`; delete that folder too if you want every project, model and setting gone.

## Any other computer: the browser edition

Open the editor in a recent browser with WebCodecs on Windows, Linux, a Chromebook or an Intel Mac. The sample project lets you try a cut, add a title and export MP4. Once the editor finishes saving its offline files, those actions are available offline. Speech recognition downloads its model separately the first time you use it. The browser's optional cloud tools use a fal.ai key. [Open the editor](https://gamidaliev03.github.io/gaziyav/editor/) · [Browser guide](manual/browser.md)

The Mac app adds ChatGPT and Claude, generation through Modal or WaveSpeed, more local models and longer high-resolution exports. [Mac guide](../guide.md)

Projects in the browser live in that browser's storage. Before clearing the site's data, use **File → Save project file…** to keep an editable copy. Export MP4 separately when you need a finished video. More: [the browser edition](manual/browser.md). The tour as slides: `https://gamidaliev03.github.io/gaziyav/tour/`.
