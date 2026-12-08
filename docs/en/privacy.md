# Privacy: what is sent, where and when

**English** · [Русский](../ru/privacy.md)

**The editor saves your projects and media locally.** Cloud generation sends the inputs needed for your request to the service you select. Downloads for models, libraries and tools also use the network. Gaziyav works without an account of its own.

This page is written from the code. If you find a request it does not list, please [report it](https://github.com/gamidaliev03/gaziyav/issues/new?template=bug.yml) as a bug.

## What stays on your computer

- **Projects, media, versions, voices and settings**: in `~/Library/Application Support/Gaziyav` on macOS. Ordinary imports stay linked to their original locations. Imports from temporary folders and removable drives are copied into the project. Use **Collect files into the project** before moving linked originals.
- **Editing, playback, effects, titles, colour, export**: all computed locally.
- **Captions, voice clean-up, separating voice and music, the voice changer, object clean-up**: local models on your Mac.
- **Library tracks and sounds** you have used: kept in a cache on your disk.
- **Crash reports** stay on disk; the crash reporter is set never to upload.
- **Your keys** (Modal, WaveSpeed and the other supported services): stored encrypted on your Mac, in the app's own folder, readable only by your user. The app shows only their last four characters.

## What leaves, when, and where

| You… | What is sent | To |
|---|---|---|
| switch the own card on or off | your Vast.ai key's requests to rent and return the card | Vast.ai |
| run a model on the own card | the prompt and the pictures, clip piece or sound that job needs; the result comes back | the card you rented, on a Vast.ai host; the model downloads there from Hugging Face (with your Hugging Face token for the gated ones) |
| connect Modal, deploy or refresh account usage | authenticated setup and account requests | Modal, using your workspace credentials |
| run cloud lipsync, voice, image or video | the prompt, selected references, clip selection, sound or voice sample needed by that job | the Modal deployment in your workspace or the connected WaveSpeed service |
| use the editing assistant or an AI text job | your request and the context made available to the assistant, such as a transcript, project details or attached references | the ChatGPT or Claude account you connected, or the text provider selected in settings |
| import by link | the link (and the site's normal requests) | the site, through yt-dlp |
| use the link downloader for the first time, or YouTube starts failing | a check for a newer yt-dlp, accepted only if signed by yt-dlp's own key, at most once a day | github.com (yt-dlp's releases) |
| use a library track or sound for the first time | a download request | the author's Hugging Face; Mixkit items from mixkit.co; every file checked by SHA-256 |
| open a feature whose local model is not there yet | a download request | Hugging Face, mostly the author's model repository (fallback hf-mirror.com), a few files from the model's original publisher; every file checked by size and SHA-256 |
| search stock video | your search words | Pexels / Pixabay (with your keys) and Wikimedia Commons |
| use motion graphics that need the renderer for the first time | a one-time download of a headless renderer (pinned version, SHA-256 checked) | Google's Chrome for Testing storage |
| post | your exported video | the platform's own page, in a window where you signed in yourself |

Each provider handles the data it receives under its own terms. Gaziyav acknowledges saved Modal results so the connected deployment can remove old output files after a recovery window. [Cloud generation guide](../guide.md#connect-cloud-generation) · [Modal](https://modal.com) · [WaveSpeed](https://wavespeed.ai)

## Lipsync

Only the clip piece and the sound the lips follow are sent, never the rest of the project. Details: [Lipsync → What leaves your computer](lipsync.md#what-leaves-your-computer).

## The browser edition

[Gaziyav in your browser](https://gamidaliev03.github.io/gaziyav/editor/) is a static page: there is no server behind it, only the files GitHub Pages serves.

- **For local editing**, the tab reads imported files on your device. Optional cloud tools send the media you select for that job to the connected provider.
- **Projects** are stored in that browser's own storage on your computer (IndexedDB, local storage). Save an editable copy with **File → Save project file…** before clearing the site's data.
- **Offline editing** is available after the browser has saved the editor's files. Some assets and models need a separate first download.
- **Music and sounds:** each file downloads from the author's Hugging Face (Mixkit items from mixkit.co) the first time you use it, then stays in this browser.
- **Captions from speech:** on the first «Generate» the page downloads the open Whisper speech model from Hugging Face (a download; nothing is sent there) and recognises the speech itself, inside the tab.
- **Lipsync (beta), AI image and AI video on your own key:** the fal.ai key you paste is kept only in this browser's storage and is sent only to fal.ai, with what the job needs (the clip piece and the sound for lipsync; the description and the pictures you picked for a generation), and only when you press the button. Nobody else receives it, not this site and not GitHub.
