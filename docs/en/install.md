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

Open the full multitrack editor in Chrome or Edge with WebCodecs on Windows, Linux, a Chromebook, or any Mac — nothing to install. It includes unlimited tracks, categorized effects, color grading, Auto Color, LUTs, titles, captions, watermark-free MP4/WebM/WAV/PNG export, and portable `.gaziyav` project files. Local editing also works offline once loaded. Connect your own **WaveSpeed** API key in **Settings → Services** to unlock AI Image, AI Video, Qwen3 TTS voice-over & cloning, Lipsync, Node Canvas, and the draggable floating **AI Editor** chat (`⌃⌘K`) directly in your browser. [Open the editor](https://gamidaliev03.github.io/gaziyav/editor/) · [Browser guide](manual/browser.md)

The native Apple silicon Mac app adds FFmpeg/ProRes/HEVC/AV1 export, on-device Apple silicon AI models (voice clean-up, pause/object removal, MetalFX upscale, tracking, 9:16 reframe), Remotion motion graphics, and local Claude / Codex integration. [User guide](../guide.md)

Projects in the browser live in that browser's storage. Before clearing the site's data, use **File → Save project file…** to keep an editable copy. Export MP4 separately when you need a finished video. More: [the browser edition](manual/browser.md). The tour as slides: `https://gamidaliev03.github.io/gaziyav/tour/`.
