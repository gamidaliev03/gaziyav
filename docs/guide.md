# Using Gaziyav

Gaziyav runs in your browser (Chrome / Edge on Windows, Linux, or macOS) and as a native Apple silicon macOS app.

## Browser & Mac workflow

- **Projects:** Create multiple projects, switch between them, duplicate or delete projects, and export/import portable `.gaziyav` project archives with media included.
- **Timeline:** Cut (`⌘B`), trim, magnet mode (`P`), snap (`N`), keyframes (`⌥⇧K`, `F9` smooth), speed ramps, freeze frame (`⌥F`), reverse, compound clips, and full undo (`⌘Z`).
- **Inspector & Effects:** Color adjustments, Auto Color, LUTs, scopes, masks, categorized effects and transitions. Toggle or remove any effect independently without losing later edits.
- **Export (`⌘E`):** Export MP4 (H.264), WebM (VP9), audio-only WAV, still frame PNG, or SRT/TXT captions without watermarks. On Mac, ProRes 4444 with transparent background and FFmpeg presets are also available.

## WaveSpeed AI (Browser & Mac)

1. Open **Settings → Services** (`⌘,`) and paste your WaveSpeed API key (`wavespeed.ai/accesskey`).
2. In the browser edition, your key stays strictly in local browser storage and talks directly to `https://api.wavespeed.ai/api/v3/`.
3. Once connected, you can use:
   - **AI Image** & **AI Video** — text, image, first/last frame, and reference workflows with upfront cost estimates.
   - **Voice-over & Cloning** — Qwen3 TTS preset voices, custom voice design, and voice cloning from samples.
   - **Lipsync** — Sync Lipsync 2 / 3 matched to your clip and audio track.
   - **Floating AI Editor Chat** — click the draggable **AI Editor** bubble (`⌃⌘K`) to ask WaveSpeed LLM to edit the timeline, add titles/animations, adjust color/effects, write scripts, or run generations. Drag the button or chat window anywhere on screen; every change is undoable with `⌘Z`.

## Links

- [Web Editor](https://gamidaliev03.github.io/gaziyav/editor/)
- [macOS Releases](https://github.com/gamidaliev03/gaziyav/releases/latest)
- [WaveSpeed Console](https://wavespeed.ai/top-up)
