<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/banner-en-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/brand/banner-en-light.png">
  <img alt="Gaziyav — the video editor, reinvented with AI. Free, open source, AI for cents on a rented card. A bubble says «remove the pauses» and the timeline closes up." src="assets/brand/banner-en-dark.png" width="100%">
</picture>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a></p>

<p align="center">
<b>Gaziyav</b> is a free, open-source video editor for the Mac and the browser. Edit on a real timeline with a mixer and color grading, chain AI steps on a node canvas, let Claude edit for you from a chat, and make video, pictures and voices with open AI models on a graphics card you rent by the minute.
</p>

<p align="center">
<a href="https://github.com/gamidaliev03/gaziyav/releases/latest"><b>Download for macOS</b></a> ·
<a href="https://gamidaliev03.github.io/gaziyav/editor/"><b>Open in your browser</b></a> ·
<a href="docs/en/manual/own-card.md">AI on your own card</a> ·
<a href="docs/en/manual/README.md">Manual</a>
</p>

<p align="center">
<a href="https://github.com/gamidaliev03/gaziyav/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/gamidaliev03/gaziyav?style=flat-square&color=E8A33D&label=release"></a>
<a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-2BB3A6?style=flat-square"></a>
<img alt="macOS · browser" src="https://img.shields.io/badge/macOS%20%C2%B7%20browser-0E1116?style=flat-square">
<a href="https://github.com/gamidaliev03/gaziyav/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/gamidaliev03/gaziyav?style=flat-square&color=0E1116"></a>
</p>

<br>

<h1 align="center">HOW MUCH DOES IT COST TO GENERATE A VIDEO?<br>CENTS.</h1>

<p align="center"><b>Pay only for your graphics card — by the minute. No subscription, no credits, no price per generation.</b></p>

<p align="center">Gaziyav rents a graphics card for you on <a href="https://vast.ai">Vast.ai</a> and runs open AI models on it. A 5-second clip takes an RTX 5090 from 45 seconds to about two minutes; at about $0.6 an hour that is <b>1–2 cents a clip</b>. Switch the card off and the meter stops.</p>

<img src="assets/screens/en/own-models.png" width="100%" alt="AI video in Gaziyav on the own card: the model list shows Wan 2.2, LTX-2.5, MiniMax H3 and HunyuanVideo 1.5, each with the card it runs on and its time, and no price">

# FREE AI ON A RENTED CARD

The AI models are open and free. The card is yours while it is on, at Vast.ai's price for it. Gaziyav takes nothing.

<table>
<tr>
<td width="48%"><img src="assets/screens/en/own-card.png" width="100%" alt="Settings → Services → Vast.ai: the On / Off switch, the balance, and the list of cards, each with its price per hour and how fast it makes a picture and a 5-second video"></td>
<td valign="top">

**Four steps**

1. Sign up at [vast.ai](https://vast.ai), add a few dollars and copy your API key.
2. In Gaziyav: **Settings → Services → Vast.ai**, paste the key.
3. Switch the card **On** and pick one. Every card in the list shows its price per hour and how fast it makes a picture and a 5-second video.
4. Pick a model marked **Own card** in AI video, AI picture, Voice or Lipsync, or on the node canvas, and press **Generate**.

Done? Switch the card **Off**, or just quit Gaziyav. The card goes back to Vast.ai, nothing is kept on it, nothing more is billed.

</td>
</tr>
</table>

### What you pay

| | |
|---|---|
| **The card** | Vast.ai's price for it, by the minute while it is on. Seen in November 2026: RTX 3090 ≈ $0.2 an hour · RTX 5090 ≈ $0.6–0.7 · RTX PRO 6000 ≈ $1.3. Gaziyav shows the live price before you switch on. |
| **Internet traffic** | $0. Gaziyav lists only cards whose traffic is free, on verified hosts. |
| **The models** | $0. Open models, downloaded from Hugging Face straight to the card. |
| **Gaziyav** | $0. |

What a job costs on an RTX 5090 at $0.66 an hour (the time is Gaziyav's estimate for that card):

| Job | Time on the card | Cost |
|---|---|---|
| A picture, Z-Image Turbo | ≈ 4 s | under 0.1 ¢ |
| A 5-second clip, Wan 2.2 quick | ≈ 45 s | ≈ 1 ¢ |
| A 5-second clip with its own sound, MiniMax H3 quick | ≈ 100 s | ≈ 2 ¢ |
| A talking photo, InfiniteTalk | ≈ 15 s per second of speech | ≈ 0.3 ¢ per second |
| A voice-over of 1,000 characters, Qwen3 TTS | ≈ 20 s | ≈ 0.4 ¢ |

On a fresh card a model downloads once, before its first run: one to five minutes of card time, a few cents. Then it stays on the card until you switch the card off; if the card's disk fills up, the model used longest ago makes room. A card that is on costs the same per minute whether it works or waits, so switch it off when you are done.

### 24 open models

| | |
|---|---|
| **Video** from text, a picture, or a first and a last frame | **MiniMax H3** (with its own sound, also from up to three reference pictures) · **Wan 2.2 A14B** · **HunyuanVideo 1.5** · **LTX-2.5** (with sound and speech) |
| **Talking video and lipsync** | **InfiniteTalk** (a photo or a clip speaks your sound) · **LatentSync 1.6** (only the mouth changes) · **HuMo 17B** · **Wan 2.2 S2V** |
| **Pictures** | **Z-Image Turbo** · **Qwen Image 2.1** (long text right in the picture) · **FLUX.2 [dev]** · **FLUX 3 Klein** · **HiDream-O1** · **MiniMax H3 Image** |
| **Picture editing** | **Qwen Image Edit 2511** · **Qwen Image 2.1 edit** · **FLUX 3 Klein edit** · **MiniMax H3 Image edit** |
| **Voice** | **Qwen3 TTS** (ready voices, a voice from a sample, a voice from a description) · **Chatterbox Multilingual** (23 languages, a voice from a sample, a voice changer) · **CosyVoice 3** |
| **Tools** | **Wan Animate 2** (a photo moves like the person in a clip) · **Wan VACE** restyle · extend a clip · **SeedVR2** restore and upscale · **Real-ESRGAN** ×4 · **BiRefNet** background removal for pictures and clips · **Gemma 4** translation for dubbing and captions |

**Which card?**

- **24 GB (RTX 3090, RTX 4090):** voices, LatentSync lipsync, Z-Image and Qwen Image 2.1 pictures, upscale, background removal. A model that needs more is greyed out there with one line: take a stronger card.
- **32 GB (RTX 5090):** video and talking video too. The full-quality video builds take a few minutes a clip.
- **96 GB (RTX PRO 6000):** every model at full speed.

One card runs one job at a time; the next waits in the queue. **FLUX 3 Klein** and **LTX-2.5** also need your free Hugging Face key (Settings → Services) with the model's licence accepted on its Hugging Face page. Each model keeps its makers' licence: most are Apache 2.0 or MIT, some have their own community or non-commercial terms (FLUX.2 [dev] is non-commercial). Read it before commercial use.

[AI on your own card, step by step →](docs/en/manual/own-card.md)

# EDITING

<table>
<tr>
<td width="50%"><img src="assets/screens/en/mixer.png" width="100%" alt="The Mixer: a strip per track with effects, Reverb and Delay buses, faders, and the loudness panel with a button that brings the timeline to −14 LUFS"><br><b>Mixer</b>: a strip per track, effects, buses, loudness</td>
<td width="50%"><img src="assets/screens/en/grading.png" width="100%" alt="Color grading: the picture, the clips, a node, Lift / Gamma / Gain / Offset wheels and four scopes"><br><b>Color grading</b>: nodes, wheels, curves, scopes</td>
</tr>
</table>

- **One timeline, one set of rules.** Video, titles, audio, captions, shapes and compound clips move, trim and copy the same way: drag the body to move, an edge to trim, <kbd>⌥</kbd> copies, <kbd>Esc</kbd> cancels. Every edit is one undo step. Magnetic main track, snapping, linked audio, roll, ripple and slip trims, compound clips. Two keymaps, CapCut's and Final Cut Pro's, every key rebindable; <kbd>⌘K</kbd> finds any command.
- **Keyframes on the timeline.** A lane under the clip: <kbd>⌥</kbd>-click adds a key, Bezier curves shape the move, and the inspector shows the same keys.
- **Mixer.** A strip per track with fader, pan, mute and solo. Insert effects: noise reduction, gate, equalizer, de-esser, compressor, reverb, loudness, limiter. Reverb and Delay buses with a send on every strip. Presets for voice, podcast and music. Loudness targets for web, podcast and broadcast, and one button brings the whole timeline to −14 LUFS, on your Mac, free.
- **Color grading.** Nodes; Lift, Gamma, Gain and Offset wheels; curves and hue curves; a qualifier and windows to grade one part of the picture; LUTs and looks; waveform, RGB parade, vectorscope and histogram; graded, original, side by side or wipe; copy a grade to other clips; grab stills; adjustment layers.
- **Two screens.** Put the player, the whole timeline, a clean full-screen picture, the scopes, the mixer, the AI tools or the node canvas on a second display.
- **Everything for short videos.** Captions from speech timed to the word, titles and text designs, effects, transitions, filters, generators, speed curves, freeze frame, reverse, markers, guides for TikTok, Reels and Shorts in the player. 1,515 music tracks and 7,765 sound effects in the Mac app.
- **Export.** H.264, HEVC, AV1, Apple ProRes and VP9; MP4, MOV, WebM and GIF; up to 8K and 60 fps. Free, never a watermark.

[The manual, area by area →](docs/en/manual/README.md)

# NODE CANVAS

<img src="assets/screens/en/canvas.png" width="100%" alt="The node canvas with the «Talking video» chain: a Picture node and a Video node, a Voice node, all wired into a Lipsync node">

Chain AI steps on a board: a picture becomes a clip, the clip gets a voice, the voice drives the lips. Wires connect only what fits and say why when they refuse. One **Run** makes the whole chain and shows the price first, or the time when the nodes run on your own card. Each node can run on your card or on a paid service, and its result drags straight onto the timeline.

Start from a ready chain: **Picture from an idea**, **Talking video**, **Dub a clip**, **Clip from a picture**. Open the canvas from any AI panel (**Node canvas**).

# CLAUDE EDITS FOR YOU

<p align="center">
<img src="assets/loops/claude-en.gif" width="100%" alt="The request «remove the pauses» appears over the editor; the two silent pieces are cut out of the clip and the rest closes up on the timeline (12 s → 8.8 s); one ⌘Z would bring them back">
</p>

A chat with Claude at the right of the editor: the button at the top right, or <kbd>⌃⌘K</kbd>. Write what you want, and Claude does it in your open project with the editor's own tools. Each step lands on your timeline, you can change it by hand, and <kbd>⌘Z</kbd> undoes it. It runs through Claude Code on your Mac, on your own Claude subscription: no API key, and Gaziyav sells no credits.

- «Remove the pauses and the ums in the first clip.»
- «Captions in a bold style, and a title "Day one" at 0:02.»
- «Make it vertical for Reels and keep it under 30 seconds.»
- «Cut a 30-second Reel from this video, export it and post it to TikTok and Shorts.»

**Skills** teach Claude editing, scripts, motion design and packaging for social media, each with an on/off switch; add your own from a GitHub link or a folder. One message can edit, export and post to YouTube Shorts, TikTok and Reels, with a title, description and hashtags for each site. It posts only when you ask.

[How to connect Claude →](#connect-claude) · [Claude inside Gaziyav →](docs/en/manual/claude.md)

# MADE IN GAZIYAV BY AI

Three music videos for LINDA 4EVER, a band that does not exist, and two AI cartoons made from a single prompt in about 10 minutes for about $0.65. An AI made them in Gaziyav from start to finish: the characters, the lipsync, the cuts to the beat. Nobody touched the timeline by hand. Click a frame to watch the whole clip.

<table>
<tr>
<td width="33%"><a href="https://gamidaliev03.github.io/portfolio/linda-mama-full.mp4"><img src="https://gamidaliev03.github.io/portfolio/linda-mama-play.jpg" width="100%" alt="LINDA 4EVER — «Mama», a music video the AI made in Gaziyav"></a><br><b>«Mama»</b> · 3:10</td>
<td width="33%"><a href="https://gamidaliev03.github.io/portfolio/linda-nas-ne-bylo-full.mp4"><img src="https://gamidaliev03.github.io/portfolio/linda-nas-ne-bylo-play.jpg" width="100%" alt="LINDA 4EVER — «We Weren't There», a music video the AI made in Gaziyav"></a><br><b>«We Weren't There»</b> · 2:25</td>
<td width="33%"><a href="https://gamidaliev03.github.io/portfolio/linda-dnevnik-full.mp4"><img src="https://gamidaliev03.github.io/portfolio/linda-dnevnik-play.jpg" width="100%" alt="LINDA 4EVER — «Diary» (live), a music video the AI made in Gaziyav"></a><br><b>«Diary» (live)</b> · 1:48</td>
</tr>
<tr>
<td width="33%"><a href="https://gamidaliev03.github.io/portfolio/karlson-dark-full.mp4"><img src="https://gamidaliev03.github.io/portfolio/karlson-dark-play.jpg" width="100%" alt="Karlsson: the dark side — an AI cartoon made in Gaziyav from one prompt"></a><br><b>«Karlsson: the dark side»</b> · 1:01</td>
<td width="33%"><a href="https://gamidaliev03.github.io/portfolio/prostokvashino-trio-full.mp4"><img src="https://gamidaliev03.github.io/portfolio/prostokvashino-trio-play.jpg" width="100%" alt="Three from Prostokvashino — an AI cartoon made in Gaziyav from one prompt"></a><br><b>«Three from Prostokvashino»</b> · 1:07</td>
<td width="33%" valign="middle"><b>One prompt.<br>~10 minutes.<br>~$0.65 of AI.</b><br>Both cartoons were made in Gaziyav, start to finish.</td>
</tr>
</table>

# WHAT'S NEW IN 1.0.75

- **Free AI on a rented card.** 24 open models for video, pictures, voices and lipsync on a Vast.ai card: switch it **On**, pick the card, generate. You pay only the card's minutes; there is no price per generation anywhere. Off, or quitting Gaziyav, gives the card back.
- **Paid AI moved to WaveSpeed**, with kie.ai as a second provider: Seedance, Kling, Veo, Wan, MiniMax and more on your own key, with the price on the button.
- **Mixer**: strips, insert effects, Reverb and Delay buses, presets, loudness to −14 LUFS in one click.
- **Color grading**: nodes, wheels, curves, hue curves, qualifier, windows, LUTs, four scopes, side by side and wipe, copy grade.
- **Node canvas**: AI chains on a board, four ready chains, one Run for all.
- **Keyframes on the timeline**, with Bezier curves.
- **A second display** in seven modes: Editing, Timeline, Monitor, Color, Sound, AI, Node canvas.
- **Voices**: every voice's sample plays at once; voices and clones belong to their model; **My voices (clones)** comes first, with **＋ Clone a voice**.
- **Post sheet**: **Optimize (Claude)** writes the title, description and hashtags for each platform; with your Zernio account it also suggests the best time to post.
- **AI tools open in their own windows**; a clip's menu has **Lipsync…**, **Translate…**, **Clone voice…** and **Extend**.
- **Two looks**: Minimal, the default, and Liquid glass.

[All releases →](https://github.com/gamidaliev03/gaziyav/releases)

## More

### Free AI on your Mac

These run on your Mac (Apple silicon) and need no key, no account and no payment. Each model downloads once, the first time you use it.

- **Captions** from speech, timed to the word and editable. **Remove pauses and filler words**: the cuts land inside the silence, and captions and titles move with them.
- **Enhance voice** (noise, hum, room echo), **separate voice and music**, **voice changer**.
- **Remove an object or a caption** from a shot, **retouch**, **remove or blur the background**, **upscale** 2× / 4×, **deflicker**.
- **Auto colour**, **split into scenes**, **make vertical** (keeps the face in frame), **beat markers**, **tracking** (blur or pixelate a moving face).

[Free on-device AI →](docs/en/manual/ondevice-ai.md)

### Paid AI on your own key

You never need it to edit, and with the own card you may not need it at all. **Settings → Services → WaveSpeed**: one key for video, pictures, voices and lipsync from ByteDance, Kuaishou, Google, Alibaba, MiniMax and others; **kie.ai** with its own key is a second provider. Each service bills you at its own list price, Gaziyav adds nothing, and the price is on the button before you press it.

**Lipsync.** Select the clip, press <kbd>⌥L</kbd>, type the new words, press <kbd>⌘</kbd><kbd>↵</kbd>: the same face says the new line. Run it on your own card (InfiniteTalk, LatentSync 1.6) or on a paid model.

[Paid AI on your own key →](docs/en/manual/extras.md)

### Gaziyav in your browser

<img src="assets/screens/en/t-web.jpg" width="100%" alt="Gaziyav in a browser tab: the sample project on the timeline, Media, the player and the inspector">

On Windows, Linux, a Chromebook, a phone or a tablet, use the browser edition: [open the editor](https://gamidaliev03.github.io/gaziyav/editor/). Nothing to install, no account. After the first open it also works offline, and it picks up new versions by itself.

- The timeline, titles, effects, transitions, filters, generators, the music and sound library, looks, import and export, and **captions from speech with pause removal** (the speech model runs inside the page and downloads once).
- **Lipsync (beta), AI image and AI video** on your own fal.ai key, with the price shown before anything runs.
- **On a phone or a tablet** the layout is made for a finger: the player, full-width tracks, a bottom bar and quick actions for the selected clip.
- **Only in the Mac app:** AI on your own card, the mixer, color grading, the node canvas, the Claude chat and its skills, the other on-device AI tools, a clip by link and posting. [What the browser edition has →](docs/en/manual/browser.md)

### Gaziyav vs CapCut

CapCut's column is taken from CapCut's own pages.

| | Gaziyav | CapCut |
|---|---|---|
| Price | Free; the editor's own code is MIT | Free plan; paid Pro and Ultra subscriptions[^1] |
| 4K and 60 fps export (desktop) | Free, up to 8K and 60 fps | Requires Pro[^2] |
| Watermark | None | Exporting without a watermark requires Pro when Pro materials or settings are used[^2][^3] |
| AI pricing | Open AI models on a card you rent by the minute (cents a clip); editing AI on your Mac for free; Claude on your own Claude subscription; paid models on your own key at the provider's list price | AI features with Pro; a monthly allowance of AI credits (650 on Pro)[^1] |
| Where projects live | On your disk | Pro includes 1 TB of cloud storage[^1] |

[^1]: [capcut.com/pricing](https://www.capcut.com/pricing), checked 14 Nov 2026. Prices are shown per region; the page also offers a 7-day Pro trial.
[^2]: [Why am I prompted to join CapCut Pro when exporting?](https://www.capcut.com/help/join-capcut-pro-for-exporting), CapCut Help Center, checked 14 Nov 2026. On desktop, a Pro-tagged resource or a 4K / 60 fps export brings the Pro prompt; «4K», «60fps» and «No Watermark» are locked for non-Pro users.
[^3]: [Why am I prompted to purchase CapCut Pro?](https://www.capcut.com/help/why-prompted-to-purchase-capcut-pro), CapCut Help Center, checked 14 Nov 2026.

## Install

**Mac (Apple silicon, macOS 14 or later).** Download the `.dmg` from [Releases](https://github.com/gamidaliev03/gaziyav/releases/latest) and drag Gaziyav to Applications. Apple has not notarised the app yet, so macOS blocks the first open: open **System Settings → Privacy & Security**, scroll to Security, click **Open Anyway**, then **Open**. You do this once.

**Windows, Linux, a Chromebook:** [open the editor in your browser](https://gamidaliev03.github.io/gaziyav/editor/). There is no Windows or Linux app.

[The full install guide, every warning explained →](docs/en/install.md)

## Connect Claude

The chat uses your own Claude subscription through Claude Code on your Mac. Gaziyav asks for no API key.

1. Install Claude Code from [claude.com/download](https://claude.com/download) and sign in to your Claude account there.
2. Open Gaziyav and press the chat button at the top right (<kbd>⌃⌘K</kbd>).
3. Press **Connect** in the chat. Then open a project and write what you want.

Until Claude is connected, the editor, export and posting work as before. Prefer the Claude app? The connector for Claude for Mac and Claude Code is in **Settings → Services → Claude → Connect Claude**.

## What leaves your computer

Nothing leaves your computer unless you use one of these:

| When | What is sent | Where |
|---|---|---|
| You write in the Claude chat, or use a Gaziyav AI button | Your messages, your attachments and what Claude reads from the project | Anthropic, through Claude Code on your Mac, under your own Claude account |
| You switch the own card on | Your Vast.ai key's requests to rent and return the card | Vast.ai |
| You run a model on the own card | The prompt and the pictures, clips or sound that job needs; the result comes back | the card you rented, on a Vast.ai host; the model itself downloads there from Hugging Face |
| You run a paid AI feature | Only the piece it needs; for lipsync, the speech parts of the trimmed clip and the sound | WaveSpeed, or kie.ai if you use its key; or the service you picked in Settings → Services |
| You search for pictures or video | Your search words | the service picked in Settings → Services (with no key: Openverse, NASA, Wikimedia Commons, Internet Archive) |
| You import by link | The link | the site itself, through yt-dlp |
| You first use a library track or sound, or an on-device AI feature | A download request | the file's host (see [Licence](#licence)) |
| You post | Your video and its title, description and hashtags | Zernio with your key, or the platform's own page, signed in by you |

No account, no analytics, no crash reports. [The full privacy note →](docs/en/privacy.md)

## Build from source

The Mac app (full steps in [BUILDING.md](BUILDING.md)):

```sh
git clone https://github.com/gamidaliev03/gaziyav.git gaziyav && cd gaziyav
bun install                      # the editor's dependencies (workspace root)
cd desktop
npm install                      # Electron for the shell
ARCHES=arm64 ./fetch-vendor.sh   # pinned third-party tools into desktop/vendor/, each checked by sha256
./build.sh                       # → desktop/dist/Gaziyav.app
./make-dmg.sh                    # optional: → a DMG next to it
```

The editor alone, in a browser: `cd apps/web && bun run dev` (http://localhost:3000). Tests and code style: [CONTRIBUTING.md](.github/CONTRIBUTING.md).

## Built on OpenCut

Gaziyav grew from **[OpenCut](https://github.com/opencut-app/opencut)**, «the open-source CapCut alternative», and specifically from its earlier codebase, now kept at **[opencut-app/opencut-classic](https://github.com/opencut-app/opencut-classic)** while OpenCut is rewritten from scratch. Thanks to the OpenCut team and contributors: Gaziyav stands on their editor core, timeline model, renderer and Next.js app.

Gaziyav added the Mac app and its native helpers, the timeline rules and their automated checks, AI on a rented card, the mixer, color grading, the node canvas, the Claude chat and connector, the skills, the on-device AI, frame-exact export, paid AI on your own key, and the Russian interface.

## Roadmap

- **macOS:** notarisation.
- **The browser edition:** the mixer, color grading and the node canvas.
- **The own card:** Fish Audio voices (not ready on rented cards yet), more models.

## Contribute

Report bugs and ideas in [issues](https://github.com/gamidaliev03/gaziyav/issues/new/choose). Before sending code, read [CONTRIBUTING.md](.github/CONTRIBUTING.md). Please be kind: [Code of Conduct](.github/CODE_OF_CONDUCT.md). Security issues: [SECURITY.md](.github/SECURITY.md).

## Support the project

Gaziyav is free and will stay free. To help: star the repository, show it to someone who edits video, or report what broke. [More ways →](docs/en/support.md)

## Licence

The editor's own code: [MIT](LICENSE), © the OpenCut contributors and the Gaziyav contributors. OpenCut's licence and copyright notice are kept in [LICENSE](LICENSE). Bundled third-party parts keep their own licences: see [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES.md).

- The AI models on the own card are not part of Gaziyav: each downloads from Hugging Face to the rented card under its makers' licence.
- The Claude chat, its connection to Claude Code, the skills screen and the service providers' code are adapted from [OpenFilm](https://github.com/openfilm/openfilm) (MIT); its licence and notices are kept in THIRD-PARTY-NOTICES.
- The extra 1,204 music tracks and 5,251 sound effects are CC0. They are not inside the download: each one downloads the first time you use it, from the original author's asset host. The other library files download from their authors' Hugging Face, and Mixkit items from mixkit.co.
- Motion-graphics layers are rendered with [Remotion](https://www.remotion.dev/license), which has its own licence: free for individuals, organisations of up to three people and non-profits; larger companies need Remotion's company licence.
