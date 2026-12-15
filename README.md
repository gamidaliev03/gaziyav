# Gaziyav

**Gaziyav 1.7.0 · Generation Studio**

[Create a video](https://gamidaliev03.github.io/gaziyav/editor/?start&lang=en) · [Get the Mac app](https://github.com/gamidaliev03/gaziyav/releases/latest) · [Русский](README.ru.md)

Start with an idea, a photo or a pair of frames. Pick a model, direct the camera and compare takes in your project. Use a take’s last frame to start the next shot.

[![Choosing the model, first frame and camera movement in Generation Studio](apps/web/scripts/web-demo/coast/studio-en.webp)](https://gamidaliev03.github.io/gaziyav/editor/?start&create=coast&lang=en)

- [Make a product film without a key](https://gamidaliev03.github.io/gaziyav/editor/?start&create=tape&lang=en). Change the photo, pick a background and select **Make film**. A local model isolates the subject and the editor renders lighting, a title and sound on your device.
- [Open Kitchen Circus](https://gamidaliev03.github.io/gaziyav/editor/?start&create=circus&lang=en). Rewrite a three-shot storyboard. For your own film, describe an idea and choose two to five shots. Write them yourself or use DeepSeek via WaveSpeed. Cloud writing and video generation have separate price previews and approvals.
- [Animate a photo](https://gamidaliev03.github.io/gaziyav/editor/?start&create=coast&lang=en). Set the first frame and optionally the last one. Camera and lens directions go into the prompt. Controls depend on the model.

The browser holds your WaveSpeed key in memory until you close Studio. Requesting a price sends the prompt and selected files to the provider. Prices are estimates. Confirming generation bills your account. Stopping a wait does not cancel an accepted job. Save a .gaziyav file to move your work between devices.

Want us to edit it for you? [Gaziyav Studio samples and pricing](https://gaziyav-studio.nicechaff9.chatgpt.site/?lang=en).

**Give your cartoon a voice**

[Open the editor](https://gamidaliev03.github.io/gaziyav/editor/?start&edit&lang=en) and choose **Cartoon → Preview scenes**. See what happened to the lights, or replace the example with your own dialogue. Give each character a line, change an action and recut the ending on the timeline. A single undo takes the whole edit back.

**Working with footage?** Try “Vertical reel with music. Voice-over: Иногда нужен один вечер. Чтобы снова заметить море. И никуда не спешить.” Choose clips and a music file, then generate the Russian voice and listen before applying the cut. Every sentence, caption and shot remains editable.

Four character families and Russian voices run on your device. On Mac, a connected Codex or Claude Code session can place scenes directly into a blank project. In the browser, exchange scripts with a chat by hand. External generators need a separate connection or a manual handoff. Provider fees may apply.

**Prepare your assets.** Use the AI tab to narrate Russian text or remove the background from up to eight photos at once. On first use, the browser downloads up to 44 MB for voice-over or 27 MB for photo cutouts, including the runtime. These two operations keep the text and photos on your device.

**[Check subtitles](https://gamidaliev03.github.io/gaziyav/subtitles/?lang=en).** Drop up to 50 SRT or VTT files to find overlapping cues and lines that go by too fast. Save a report or download a corrected copy. Your originals stay untouched.

**Edit by speech**

[Choose “By speech”](https://gamidaliev03.github.io/gaziyav/editor/?start) and open a video or audio file. Select a language and start transcription. Find a line, mark a take to remove and listen to the join. Check which tracks will move before you apply. One undo restores the full edit.

Browser transcription runs on your device after a model download of about 144 MB on a phone or 300 MB on a tablet or computer. Accuracy depends on the recording. You can copy selected lines into an external chat for suggestions. That service will receive the text you paste.

**One brief, multiple cuts.** Compare Original, Pulse and Story when the footage allows different edits. Select a shot to see its source range. Change the aspect ratio before applying to an empty timeline or replacing the current cut.

**Plan shots with chat.** Copy the numbered shot list into ChatGPT or Claude, add a direction such as “Start with the second video and finish with the first”, then paste the JSON reply into Gaziyav. The assistant sees only what you send. Review the new version and apply it in one undoable edit.

**[Review with a client](https://gamidaliev03.github.io/gaziyav/review/?lang=en).** Both sides open the same video locally. Your client sends a small notes file back. Gaziyav checks the version and jumps to the right moment. For publication, save the cover and caption from the export menu.

**[Start editing](https://gamidaliev03.github.io/gaziyav/editor/?start&edit&lang=en) · [Try the sample](https://gamidaliev03.github.io/gaziyav/editor/?sample) · [Download for Mac](https://github.com/gamidaliev03/gaziyav/releases/latest)**

[User guide](docs/guide.md) · [Visual tour](https://gamidaliev03.github.io/gaziyav/tour/en.html) · [Русский](README.ru.md)

## Make your first cut

- **In a desktop or mobile browser** try “Fast 15s reel, 9:16, with music, title "Weekend"”. Choose videos and a music file, check the plan and build your cut. Projects stay in your browser profile. Save a `.gaziyav` file to transfer the project with its media.
- **On your phone** reach media, cuts, text and export from the bottom bar. Share a rendered file where the browser supports it.
- **Auto edit** interprets commands using local rules. Shot sequencing can use colour and contrast, or a compatible installed browser model for local thumbnail analysis. Copy an anonymised brief into an external assistant to refine your instructions.
- **On an Apple silicon Mac** with macOS 14 or later. Download the arm64 DMG and drag Gaziyav into Applications. Connect your own AI service account in Settings when you need generation. [Install and first launch](docs/en/install.md#macos)

## See what you can make

### Generate the missing shot

Pick a frame under the playhead or grab a reference from your media pool. The fields follow the model you choose, including first and last frames, reference video or speaker audio where supported. Check the cost estimate and use the result in your edit. Build a repeatable chain on the node canvas. [Reference media and voices](docs/guide.md#reference-media-voices-and-lip-sync) · [See the node canvas](assets/screens/en/canvas.png)

[![A timeline frame selected as a start frame for MiniMax H3](assets/gaziyav-desktop-88.webp)](assets/showcase/minimax-h3-modal.mp4)

[Watch the MiniMax sample](assets/showcase/minimax-h3-modal.mp4)

### Ask ChatGPT to make an edit

Try “Add the title ‘Harbour morning’ at the start for three seconds.” In a live test, ChatGPT added the editable title below from **0:00 to 0:03**. Select it to change the style or press **⌘Z** to undo. ChatGPT and Claude can connect from Settings on Mac. [Connect the editing assistant](docs/guide.md#connect-the-editing-assistant)

![The Harbour morning title created by ChatGPT stretches from the start to the three-second mark](assets/showcase/chatgpt-title.jpg)

### Finish picture and sound

Trim to the frame, keyframe adjustments and stack effects on the same clip. Track a color mask on a moving subject, check the grade on scopes and mix dialogue against music. For a new line, bring your own recording into lip sync or pick a saved voice. [See the grading workspace](assets/screens/en/grading.png) · [Watch a timeline edit](assets/loops/edit-en.gif) · [Lip-sync walkthrough](https://gamidaliev03.github.io/gaziyav/tour/en.html)

Change your mind about the look of a shot? Open **Inspector → Effects**, switch off the LUT to compare, or remove Film Grain with **×**. The Sharpen you added afterward keeps its keyframes. [How to remove one effect](docs/guide.md#remove-one-effect-from-a-stack)

![A sunset clip with separate Color adjustment, Teal & Orange, Film Grain and Sharpen rows in the Gaziyav inspector](assets/showcase/inspector-effects.jpg)

## What cloud generation actually cost in our tests

Gaziyav is free to install and edit with. Cloud jobs use the Modal or WaveSpeed account you connect. The app shows an estimate before you submit, and supported jobs can use an allowance you set for that account. [Connect a provider and set an allowance](docs/guide.md#connect-cloud-generation)

| Measured job | Modal job meter | WaveSpeed debit |
| --- | ---: | ---: |
| MiniMax H3 · 5 seconds at 480p | **$0.0463** · 159 s | $0.10 · **41 s** |
| Qwen3 TTS · 48 characters | $0.0083 · 51 s | **$0.005 · 15 s** |
| Lip sync · same 4.48-second input | **$0.052** · 225 s · TBDub Student | $0.25 · **55 s** · Sync Lipsync 2 |

![Three frames from each measured MiniMax H3 run. Modal above, WaveSpeed below.](assets/h3-provider-comparison.jpg)

[Modal sample video](assets/showcase/minimax-h3-modal.mp4) · [WaveSpeed sample video](assets/showcase/minimax-h3-wavespeed.mp4) · [Inputs, timing and cost details](docs/guide.md#choose-a-service-for-your-first-take)

Times include delivery to the editor. The Modal video and speech tests used cached weights. The lip-sync runs used different models. Other workspace charges, such as storage, can affect the Modal bill.

## Join the project

If you'd like to follow Gaziyav, give the repo a **★ Star**. If you make a clip you want to share, post it in [Discussions](https://github.com/gamidaliev03/gaziyav/discussions). A clip or a few steps that reproduce a problem can help us improve the editor. [Report a bug](https://github.com/gamidaliev03/gaziyav/issues/new/choose)

[Build from source](BUILDING.md) · [Contribute](.github/CONTRIBUTING.md) · [MIT License](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md)

Gaziyav builds on [OpenCut](https://github.com/opencut-app/opencut) and includes work adapted from [OpenFilm](https://github.com/openfilm/openfilm). Models and bundled assets keep their own licences.
