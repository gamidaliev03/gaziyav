# Gaziyav

**Multitrack video editor for the browser and macOS.**

Gaziyav is a free, open-source video editor with a multitrack timeline, color grading, categorized effects, animated titles, WaveSpeed AI generation (image, video, voice, lipsync) and a built-in AI editing assistant — available both directly in your browser (Windows, Linux, Mac) and as a native Apple silicon Mac app.

**[Open in Browser](https://gamidaliev03.github.io/gaziyav/editor/) · [Download for Mac](https://github.com/gamidaliev03/gaziyav/releases/latest)**

[User guide](docs/guide.md) · [Русский](README.ru.md)

[![Gaziyav editor with media pool, preview, timeline and inspector](assets/screens/en/02-editor.jpg)](https://gamidaliev03.github.io/gaziyav/editor/)

## Edit anywhere — no account, no watermark

- **Full browser editor (Windows, Linux, Mac):** Open [gamidaliev03.github.io/gaziyav/editor/](https://gamidaliev03.github.io/gaziyav/editor/) directly in Chrome or Edge. Import your footage, edit across unlimited tracks, apply effects, transitions, keyframes and color grading, and export MP4, WebM, WAV, still PNG or SRT without watermarks. Projects save locally in your browser or as portable `.gaziyav` files.
- **WaveSpeed AI in the browser & on Mac:** Connect your own WaveSpeed API key in **Settings → Services** (stored locally and talking directly to `api.wavespeed.ai`). Generate images, videos, Qwen3 TTS voice-overs, cloned voices, lipsync, and Node Canvas chains right inside your project, and edit with the draggable floating **AI Editor** chat (`⌃⌘K`) powered by WaveSpeed LLM.
- **Native macOS app (Apple silicon, macOS 14+):** Download the latest `.dmg` from [Releases](https://github.com/gamidaliev03/gaziyav/releases/latest) for ProRes / FFmpeg export, local hardware-accelerated tools and Claude / Codex integration.

## Core capabilities

- **Timeline & editing:** Frame-accurate cutting, trimming, ripple/magnetic timeline (`P`), snapping (`N`), linked audio, speed curves, freeze frame (`⌥F`), reverse, compound clips, scenes and single-step undo (`⌘Z`).
- **Categorized Inspector & Effects:** Color adjustments, Auto Color, LUTs, scopes, masks, transitions, filters, keyframes with easing (`F9`), and per-effect bypass/removal without losing later edits.
- **Titles, Audio & Media:** Ready-made text styles and animations, built-in music and sound effects library, volume keyframes, fades and audio mixing.
- **WaveSpeed AI & Floating AI Editor:** Generate missing shots, voice-overs, lipsync, and Node Canvas flows with upfront cost estimates, or open the draggable **AI Editor** chat (`⌃⌘K`) to cut clips, add titles, adjust effects/color, write scripts, and run generations.

## Contributing

- [Build from source](BUILDING.md) · [Contribute](.github/CONTRIBUTING.md) · [MIT License](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md)
- [Report a bug](https://github.com/gamidaliev03/gaziyav/issues/new/choose)

Gaziyav builds on [OpenCut](https://github.com/opencut-app/opencut) and includes work adapted from [OpenFilm](https://github.com/openfilm/openfilm).
