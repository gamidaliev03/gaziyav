# Using Gaziyav

[Русский](guide.ru.md) · [Project overview](../README.md)

## Start editing in your browser

[Open the editor](https://gamidaliev03.github.io/gaziyav/editor/?start). Editing, saving projects and exporting on your device are free and require no account. Projects stay in this browser profile.

- **Narrated edit.** End your brief with “Voice-over:” followed by up to eight Russian sentences of up to 72 characters each. Select footage, generate the voice and listen before committing. Leave the duration out to fit the cut to the voice. For short footage, add material or shorten the script.
- **Cartoon → Preview scenes**. Edit a line and choose **Add to timeline** for a version without narration. For narration, write the lines in Russian and spell out numbers. Turn on **RU voice**, choose a speaker for each scene and select **Add voice**.
- **By speech → Choose a recording**. Set the language and choose **Recognize speech**. Audio stays on your device. The first model download is about 144 MB on a phone or 300 MB on a tablet or computer. To skip the download, choose **Open subtitles · SRT or VTT** (UTF-8, up to 2 MB). Mark a line to remove, choose **Review selected → Play join** and check the affected tracks before cutting.

In a project, open **AI** on a computer or **AI → Create** on a phone. Tools under **On this device** need no API key.

- **Russian voice-over**. Enter up to 1,200 characters in Russian and spell out numbers. Choose a voice and generate the narration. Download the WAV or add it to the timeline. The first download is up to 44 MB.
- **Remove photo background**. Choose up to eight photos (24 MB and 24 MP each, 64 MB total). Download transparent PNGs or add them in order. The first download is up to 27 MB.
- **Translate text** appears in browsers with built-in translation. Translating between English and Russian may require a language pack.

The [subtitle checker](https://gamidaliev03.github.io/gaziyav/subtitles/?lang=en) works without a project or video. Choose **Try a sample**. The copy fixes the overlap at 00:02. Review the repeated line at 00:05 manually.

Select up to 50 UTF-8 SRT or VTT files (2 MB each, 20 MB total). When **Save corrected copy** is available, only cue end times change, by up to 0.25 seconds. Check the wording against the audio yourself.

## Install and start a project

Install Gaziyav on an Apple silicon Mac running macOS 14 or later. The install guide explains the download checksum and the first-launch prompt. [Install on Mac](en/install.md#macos)

Choose a project format such as 9:16 for vertical video. Import with ⌘I or drop your clips into the editor. Find a take by name, type, captions or media details. Double-click an asset to add it to the timeline, or drag it to a specific position. In the Inspector, adjust framing, speed, sound and effects. The diamond next to a parameter adds a keyframe at the playhead.

Most imported media stay linked to their original files. Before moving those files, choose **Collect files into the project** in the project menu. If the files have already moved, use **Relink…** on the missing media and point Gaziyav to their new folder.

## Remove one effect from a stack

Select the clip and open **Inspector → Effects**. Click **×** on the row you want to remove. Two instances of the same effect have separate rows and keyframes. You can also remove the main effect on an adjustment layer while keeping the effects attached to it. Use **⌘Z** to restore the edit.

**Live effects** lists adjustments applied during playback. Filter and Color Correction have independent switches. Active masks, shadow and animation appear under **Clip settings in use**. With four or more live effects, older parameter groups start collapsed. Click a row to expand it. Gaziyav remembers your choice. Click a setting to open its controls. In **Processed on this Mac**, check the source name before changing a step. Switch the last step off to compare it, or use **×** to remove a step. Generating a new take is a separate action.

On Mac, Stabilize and Remove objects need processed frames. Gaziyav keeps these working files inside the project. Removing an earlier processing step can take a moment while later steps are recalculated. A CleanUp result created before 1.0.107 can remain a separate media item because those versions did not save the marked object or its source link.

Stabilize and Reverse preserve transparent areas. Stabilization shifts and crops the picture on each frame. Track the subject after choosing the stabilization level and re-track it if you change that level.

## Move an edit between Mac and browser

In Gaziyav 1.0.102 or later, choose **File → Save project file…** to keep an editable `.gaziyav` file with the project's media. On Mac, choose a destination folder. On the other editor, use **File → Open project file…**. Gaziyav creates a separate project in that editor's library. Keep the `.gaziyav` file for another copy or use **Export** to render a video for sharing.

To save a project with linked originals, keep those files accessible until saving finishes. You can also choose **Open .gaziyav** on the browser start page. Your browser must support the original media formats. If it lacks a video encoder, open the project in Chrome or Edge on a computer to export.

## Connect the editing assistant

In the browser, open **Change story or use a chat script → Script from ChatGPT or Claude** in the cartoon preview. Review the prompt before sending it to your chat. Paste the JSON reply and choose **Preview script**.

On Mac, open **Settings → Claude / Codex** and connect **Codex · ChatGPT** or **Claude**. The Codex connection uses sign-in through the ChatGPT Mac app. Select an assistant in Gaziyav's right panel to use it for editing, scripts, titles, caption translation and the other text tools. Enabled editing, motion and SMM skills are available in the same panel.

In a test project, try “Add a title that says ‘Morning Lake’ from 0 to 3 seconds.” Review the new title on the timeline. Use ⌘Z to undo the edit. To make an opening and a closing title from spoken material, add captions and choose **Text → Add text → Add AI titles from captions**. Both titles use the captions' language and undo together.

To caption a single shot, give the assistant the clip’s name and language. Try “Add English captions to Interview 01.” On Mac it can transcribe the clip on your machine and add editable cues. Moving the clip moves its captions with it.

## Connect cloud generation

In the browser, you choose which text and files to send to services under **In another app**. Sign-in and payment may be required.

To create an image or video through your Mac, enter a prompt and choose **Gaziyav for Mac → Download task**. Keep the browser tab open without reloading. On Mac, open the JSON file under **Task from browser**, put the prompt in the generator and check the price before starting. Choose the finished file and select **Download result**. In the original tab, select **Check result** and open the `.gzresult` file.

The settings below are for the Mac app.

| Action | Where to do it |
| --- | --- |
| Deploy to Modal | Under **Settings → Services**, enter your workspace credentials in **Modal token ID** and **Modal token secret** and click **Connect**. Gaziyav bundles Python and the Modal SDK. First deployment needs internet access, permission to create apps in the workspace and access to Modal GPUs. |
| Use WaveSpeed | Save your own API key under **Settings → Services → WaveSpeed**. On a fresh installation with WaveSpeed as the first connected service, saving the verified key selects it. Change providers under **AI generation**. |
| Review costs | The Modal section shows Gaziyav job spend, a daily limit and the workspace usage data the account can read. See the Modal dashboard for credits and invoices. WaveSpeed settings display available credit. The WaveSpeed dashboard lists payments and bills. |

On a second Mac, enter the workspace tokens in **Settings → Services → Modal**. Gaziyav pairs that editor with the existing deployment and keeps the other Mac connected. If setup stops midway, reopen Settings and choose **Finish setup**. When switching workspaces, the previous connection stays active until the new one passes its connection check.

Settings show four stages from starting the bundled runtime through checking the new deployment. When the indicator turns green, open **Available models** for the GPU and cache state of each model's default configuration. In the voice presets, bundled and previously saved samples play immediately.

Open **AI → AI image** or **AI → AI video** to see the estimate on the button. A new Modal generation asks you to approve a maximum in dollars. Cancelling leaves the job unsubmitted. If a previous request was accepted, Gaziyav can recover it after a restart.

The same price check runs for a new cloud voice-over in Audio, Inspector, Media and the clip tools. Choose **Don't spend** to keep your draft and close the quote. **New variant** gets a fresh quote for the selected account.

When a model runs for the first time, Modal prepares its files on CPU. The job card shows the download, the number of files ready when available, and when the graphics card starts. Later jobs reuse those files. Review the estimate and spending limit before generating. Model, resolution, duration and inputs affect the price. After Gaziyav confirms that it saved the result locally, its download link normally stays available for ten minutes. The server removes expired files in batches when the service is in use and resumes cleanup after a restart. Opening an expired link also triggers cleanup of that result. Your project keeps its local file.

### Choose a service for your first take

| What you need | What happened in a matched test |
| --- | --- |
| Spend less on a five-second MiniMax H3 video at 480p | With weights already downloaded, Modal delivered the file in 159 s and the job meter recorded $0.0463. WaveSpeed charged $0.10 and delivered its file in 41 s. |
| Get a short voice-over quickly | For the same 48-character English line read by Ryan, WaveSpeed charged $0.005 and delivered an MP3 in 15 s. With the weights already available, Gaziyav’s updated 1.0.97 Modal service recorded $0.0083 and delivered a fully validated WAV in 51 s. The generated performances were different. Both spoke the nine words of the input. |
| Compare lip-sync on the same 4.48-second clip and soundtrack | The first Modal TBDub Student run recorded $0.052 and confirmed delivery in 225 s. The WaveSpeed Sync Lipsync 2 API charged $0.25 and saved a fully decoded 720 × 1280 MP4 in 55 s after submission. The two services used different models. [WaveSpeed pricing](https://wavespeed.ai/docs/docs-api/sync/lipsync-2#pricing) |

Choose the provider before starting the job. These figures cover the example inputs. The Modal job meter accounts for the compute assigned to the job. Check workspace billing for additional charges.

In a spending dialog, choose **Allow up to … in total** to approve a series of priced tasks on the quoted account. The current task uses part of that amount. Each later approval reserves its quoted maximum. The remaining permission survives a restart. Review or revoke it under **Settings → Services**. The provider balance and Modal’s daily limit are separate. A one-time approval is still available.


If Gaziyav closes while a video is being generated, reopen the same project. In 1.0.99, pressing **Generate** with the same settings checks the accepted job. The recovered video appears on its original card, even if the cost estimate is temporarily unavailable. Generating a new variation can incur a new charge.

If a completed WaveSpeed download link expires, click **Retry** on the result card. In 1.0.97 Gaziyav uses the accepted job ID to request a fresh link, even while the balance service is unavailable. If WaveSpeed did not supply an ID, check your account’s job history before starting another generation.

To stop an active generation, use **Stop** beside its progress. Gaziyav 1.0.96 follows the job from CPU model preparation to its GPU call. The service can take a few seconds to confirm the stop. Work completed before cancellation can still appear in workspace billing.

### What one result cost on Modal

Each row is a completed request in Gaziyav 1.0.95. Time to file includes the GPU queue, processing and delivery. For jobs with reference files, timing starts after input upload. The job meter covers compute assigned to the request. Modal bills storage and other workspace charges separately.

| Model | What we made | Job meter, USD | Time to file, s |
| --- | --- | ---: | ---: |
| MiniMax H3 Image Quick | Text to image, two weight groups downloaded | 0.0421 | 213 |
| MiniMax H3 Image Edit Quick | Reference image edit, weights available | 0.0684 | 72 |
| Qwen Image 2.1 | Text to image, first download of all weights | 0.0584 | 390 |
| MiniMax H3 Quick | Text to video, first run, 5 s | 0.0557 | 363 |
| MiniMax H3 Reference Quick | Reference to video, first download of mode-specific weights | 0.0994 | 200 |
| MiniMax H3 Extend | Extend a Media Pool clip by 5 s, weights available | 0.1036 | 105 |
| Qwen3 TTS | Ryan voice-over, weights available | 0.0138 | 77 |
| TBDub Student | 4.48 s lip sync, first run | 0.0520 | 225 |
| TBDub Teacher | Same clip, reused the face analysis | 0.1619 | 693 |

## Reference media, voices and lip sync

- On Mac, open **AI → AI video** and choose a mode. In the attachment menu, choose **Media pool**, **Timeline** or **From computer…**. Set the playhead to the frame you want and check the thumbnail before generating.
- For cloud narration on Mac, open **Audio → Voice** and select a voice and language. Use Play to hear a sample. Creating speech from your own text uses the selected service.
- To sync a face, select a clip and provide speech or text. Open the tool from the clip menu or assemble a job on the node canvas. Check which audio the job will use.

**Replace a recorded voice.** Select an audio clip or a video with speech and open **Audio → Voice changer** in the Inspector. Under **My voices**, pick a saved reference, preview it and click **Change voice**. The first conversion downloads OpenVoice. The conversion runs locally with either cloud service selected. The processed clip retains its length, and ⌘Z restores the original. To use the chat, ask for the saved voice by name and specify the clip.

## Repeat a generation

Submit the same inputs to reopen the saved result. A different model, reference or setting can change the task. Use **New variant** when you want to pay for a fresh result. **Reset form** clears the inputs, and **Hide result** closes its card. Files saved in the Media Pool stay available for editing.

## Grade and export

On Mac, export a title, overlay, or keyed clip with its transparency intact. In **Export → More options**, choose **Apple ProRes 4444**, **Apple ProRes 4444XQ**, or **RLE** in SDR and enable **Transparent background**. Gaziyav saves a MOV file and includes any timeline audio as 24-bit PCM. Transparent export uses regular frame scaling and the selected frame rate.

Open color grading with a clip selected. Use **Color Mask** to pick a color and limit the area, then select **Track Color Mask**. Check the mask as the subject moves. Toggle the mask off briefly to compare the grade.

Open **Export**, pick a resolution and use the advanced controls for format and codec. Review the resulting file and check the sound. The browser editor depends on your browser's WebCodecs support. The cloud setup and editing assistant in this guide apply to the Mac app.

## Edit a voice without changing the music

In the right-hand chat, try “Lower the narration at 2 seconds by 6 dB.” If several clips fit, specify the clip or track. For a change across a whole track, name the track and ask for a mixer adjustment. Play the section, then use ⌘Z to compare. The Inspector lets you add volume keyframes to the selected clip.

To generate captions locally on Mac, open **Settings → Performance → Models** and download the speech recognition model. Once the download completes, captions can run offline. If the downloaded file is damaged, choose **Repair** in the same window.

## Links

- [Gaziyav releases](https://github.com/gamidaliev03/gaziyav/releases/latest)
- [Browser editor](https://gamidaliev03.github.io/gaziyav/editor/)
- [Modal rates](https://modal.com/pricing)
- [WaveSpeed dashboard](https://wavespeed.ai/top-up)
