# The browser edition

[← Manual](README.md)

<img src="../../../assets/screens/en/t-web.jpg" width="100%" alt="Gaziyav in a browser tab: the sample project on the timeline, Media, the player and the inspector">

[**Open the editor**](https://gamidaliev03.github.io/gaziyav/editor/?start) · [**Try the sample**](https://gamidaliev03.github.io/gaziyav/editor/?sample)

## Make your first cut

1. Type ‘Fast 15s 9:16 reel with music, title “One day”’. Change the title and select your clips and an audio file. Leave the field empty to edit by hand.
2. Check the duration, shot order and music. With limited footage the plan shows how much video the editor can make. You can change the order before applying the plan.
3. Apply the edit. The clips appear on the timeline and one undo restores your previous cut. On a populated timeline, check whether you are appending or replacing the edit.
4. Export the finished video. Try a smaller size first on a slower device. MP4 and WebM codec support varies by browser. On mobile, download the result or use the system share sheet where supported.

Local editing rules interpret English and Russian prompts. Shot sequencing uses a compatible built-in browser model when available, with a thumbnail contrast and colour comparison as a fallback. You can copy a description of how much footage you have, ask an external assistant for a short command and paste it into the editor.

**One brief, multiple cuts.** Compare Original, Pulse and Story when the footage allows different edits. Select a shot to see its source range. Change the aspect ratio before applying to an empty timeline or replacing the current cut.

**Plan shots with chat.** Copy the numbered shot list into ChatGPT or Claude, add a direction such as “Start with the second video and finish with the first”, then paste the JSON reply into Gaziyav. The assistant sees only what you send. Review the new version and apply it in one undoable edit.

## Keep your work

No account is required. Projects stay in this browser profile. Different tabs remember their own projects. If a project is open elsewhere, return to that tab or let it finish saving and then close it. Opening the sample again creates a separate project.

Choose **File → Save project file** to save an editable `.gaziyav` archive with the originals. Do this before clearing site data, closing a private window or switching devices. Opening the archive creates a new copy. Temporary storage mode is limited to 128 MB per file.

If the network drops while opening the sample, the editor retries missing downloads. You can cancel or start with your own files instead. For offline use, first open a project online and let the browser cache the editor. Data saving mode can skip this step. Model files and external libraries need a connection for their first download.

## Tools

- The timeline and its gestures, titles, effects, transitions, filters, [generators](generators.md), looks, import of your own files, and MP4 export in a browser with WebCodecs.
- **Music and sounds:** built-in tracks and sounds in the Audio tab, plus your own files.
- **Captions from speech** and **Remove pauses**. The open Whisper speech model runs in the page. It downloads once from Hugging Face: about 300 MB on a computer, about 140 MB on a phone.
- **A layout for phones and tablets:** the player, full-width tracks and a bottom bar with **Add · Edit · Text · Audio · Filters · Format**. Each button opens a panel. With a clip selected, **Edit** has quick actions: split, delete, duplicate, speed, reverse, freeze, mute. Undo, play and redo sit above the timeline; **Format** sets 9:16, 4:5, 1:1 or 16:9.
- Auto colour: in the clip's right-click menu, or **More tools** in the timeline toolbar.
- The inspector shows only what works in a browser ([The inspector](inspector.md)).

**In the Mac app.** Use the built-in Codex · ChatGPT or Claude chat to edit with skills. Connect your Modal or WaveSpeed account for cloud image, video, voice and lipsync. The Mac app also provides on-device tools such as background removal and voice clean-up, motion graphics, publishing and long, high-resolution exports.

[Take the tour](https://gamidaliev03.github.io/gaziyav/tour/)

## Delivery and review

Export → Cover and post saves the selected frame and editable caption as cover.png and post.txt in one ZIP. Export the video separately. The draft stays in memory for the current project session only.

For [video review](https://gamidaliev03.github.io/gaziyav/review/?lang=en), give your client the same video file without recompression. They open it in the browser, add timecoded notes and return the downloaded JSON. Open your copy of the video and import the JSON. Check items off and download an updated list to preserve changes. Import replaces your current list upon confirmation. Notes include the video fingerprint and duration. You arrange file delivery.
