# Gaziyav

**An open-source video editor for footage you shot and shots you still need.**

Cut your footage, pick a frame from the timeline and turn it into the next shot. On an Apple silicon Mac, generate video and voice with your own Modal or WaveSpeed account, or ask ChatGPT or Claude to edit the open project. Try a local cut and export in the browser without signing up.

[Download the Mac app](https://github.com/gamidaliev03/gaziyav/releases/latest) · [Try the browser editor](https://gamidaliev03.github.io/gaziyav/editor/) · [User guide](docs/guide.md) · [Русский](README.ru.md)

![Gaziyav with a MiniMax H3 clip and a reference from the timeline](assets/gaziyav-desktop-88.webp)

## A creator's workflow

1. **Find and cut.** Import clips, find a take by name, type or metadata, trim it and arrange it on the timeline. Adjust transform, speed, sound and effects in the Inspector.
2. **Fill a gap.** Use an image, video or a frame under the playhead as a reference. Pick it from the Media Pool, Timeline or a file. Generate a shot, extend a clip, add a voice or sync the lips.
3. **Finish.** Track a color mask on a moving subject, refine the grade, check the sound, and export without a watermark.

See a [timeline edit](assets/loops/edit-en.gif), [lip-sync](assets/loops/lipsync-en.gif) or [an assistant edit](assets/loops/claude-en.gif). [Explore the editor tour](https://gamidaliev03.github.io/gaziyav/tour/en.html).

Start a rough cut in the browser and pick it up on Mac. In 1.0.102 and later, **Save project file…** carries the editable timeline and its media in a `.gaziyav` file. [Move an edit between Mac and browser](docs/guide.md#move-an-edit-between-mac-and-browser)

## Editing through chat

On Mac, open **Editing assistant** in the top right. In **Settings → Claude / Codex**, choose **Codex · ChatGPT** or **Claude** and connect your account. Both use Gaziyav's local editing tools and the enabled editing, motion design and SMM skills. A chat edit appears on your timeline, where it can be reviewed and undone.

Try a specific edit on a test project: “Add the title ‘Harbour morning’ at 0:00 for three seconds.” Play the opening, select the title to adjust it, or press ⌘Z to undo.

## Cloud generation

Choose your service under **Settings → Services → AI generation**.

| Service | How it works |
| --- | --- |
| **Modal** | Enter a token ID and secret. Gaziyav includes Python and the Modal SDK. Settings show the deployment stages, available models and cached weights. The first approved run prepares the files it needs on CPU, and Gaziyav selects a GPU using cost and measured runtime. |
| **WaveSpeed** | Enter your own API key. Gaziyav shows available credit and prices jobs before submission. Billing and payment records live in your WaveSpeed account. |

### What did a five-second shot cost?

We generated a sunrise over a lake twice with MiniMax H3 using the same prompt, seed and 480p setting. Both delivered 124 frames with stereo audio. The Modal clip was 864 × 480 and the WaveSpeed clip was 832 × 480.

| Service | Cost for this run | Click to local file |
| --- | ---: | ---: |
| Modal · L40S | $0.0463 estimated GPU compute | 159 s |
| WaveSpeed | $0.10 deducted from the account | 41 s |

Modal used 83.7 GPU seconds. Its figure excludes storage and other account charges. Input, startup time and provider pricing affect the result. [Modal rates](https://modal.com/pricing) · [WaveSpeed MiniMax H3](https://wavespeed.ai/docs/docs-api/wavespeed-ai/minimax-h3/text-to-video)

![Three frames from each provider's output, Modal above and WaveSpeed below](assets/h3-provider-comparison.jpg)

### How much did a short voice-over cost?

We used Qwen3 TTS to read the same 48-character English line in Ryan’s voice. With the weights already downloaded, our updated Modal service saved a 24 kHz WAV in **51.10 s** and its job meter recorded **$0.0083**. WaveSpeed delivered a 24 kHz MP3 in **15.00 s** and charged **$0.005**. Both recordings contain all nine words. Timing and cost can change with the text and the state of the worker. [WaveSpeed Qwen3 TTS pricing](https://wavespeed.ai/docs/docs-api/wavespeed-ai/qwen3-tts/text-to-speech)

The editor is free. Before a new cloud voice-over, Gaziyav shows the quote for the current account. Saved takes can be reopened without a second order. Outputs appear in the project. Modal results are eligible for cloud cleanup after the local receipt grace period.

## Install and build

The desktop release requires **Apple silicon and macOS 14 or later**. Verify the downloaded DMG against the release checksum, then drag Gaziyav into Applications. The install guide covers the first-launch prompt. [Install on Mac](docs/en/install.md#macos) · [FAQ](docs/en/faq.md)

For source builds, see [BUILDING.md](BUILDING.md). Report reproducible issues with the Gaziyav version, project action and expected result. [Open an issue](https://github.com/gamidaliev03/gaziyav/issues/new/choose)

## Licence

Gaziyav builds on [OpenCut](https://github.com/opencut-app/opencut) and includes work adapted from [OpenFilm](https://github.com/openfilm/openfilm). See [MIT licence](LICENSE) and [third-party notices](THIRD-PARTY-NOTICES.md). Models and bundled assets keep their respective licences.
