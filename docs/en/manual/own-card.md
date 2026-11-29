# AI on your own card

[← Manual](README.md)

**What it is for.** Making video, pictures, voices and lipsync with open AI models on a graphics card you rent by the minute on [Vast.ai](https://vast.ai). There is no price per generation: you pay only for the card's minutes, at Vast.ai's price. Gaziyav adds nothing.

## Before the first run

1. Create an account at [vast.ai](https://vast.ai) and add credit. A few dollars is plenty to start.
2. Copy your API key from Vast.ai's console (the Keys page).
3. In Gaziyav: **Settings → Services → Vast.ai**, paste the key. The row shows your balance.

**FLUX 3 Klein** and **LTX-2.5** also need a free [Hugging Face](https://huggingface.co) access token in **Settings → Services**, with the model's licence accepted on its Hugging Face page. Until then they are greyed out with a line that says so.

## Switch the card on

In **Settings → Services → Vast.ai**, switch **On**. The list shows the cards that are free right now, only on verified hosts whose internet traffic is free. Each card shows:

- its memory, its price per hour and how long the models take to load on it;
- how fast it makes a picture and a 5-second video;
- which models it runs, and which of them only slowly.

Pick a card, or leave the choice to Gaziyav. The card you pick is the card you get: Gaziyav never swaps it for a dearer one. If it is taken by the time you switch on, you get one line, and nothing is rented.

## Generate

Pick a model marked **Own card** in **AI video**, **AI picture**, the voice list, **Lipsync** or on a node of the [node canvas](../../../README.md#node-canvas), and press **Generate**.

- On a fresh card a model downloads before its first run: one to five minutes, shown on the run. Then it stays on the card and starts at once.
- If the card's disk fills up, the model used longest ago makes room. It downloads again the next time you need it.
- One card runs one job at a time; the others wait in the queue.
- A model that does not fit the card is greyed out with one line: take a stronger card.

## Which card

| Card memory | Examples | Good for |
|---|---|---|
| 24 GB | RTX 3090, RTX 4090 | voices, LatentSync lipsync, Z-Image and Qwen Image 2.1 pictures, upscale, background removal |
| 32 GB | RTX 5090 | all of the above, plus video and talking video |
| 96 GB | RTX PRO 6000 | every model at full speed |

## Switch it off

Switch **Off** when you are done, or quit Gaziyav. The card goes back to Vast.ai, nothing is kept on it, and the meter stops. Gaziyav also starts with the card off. A card that is on is billed by the minute whether it works or waits.

## What it costs

| | |
|---|---|
| The card | Vast.ai's price per hour, by the minute while it is on. Seen in November 2026: RTX 3090 ≈ $0.2, RTX 5090 ≈ $0.6–0.7, RTX PRO 6000 ≈ $1.3 an hour. |
| Traffic | $0: only cards with free traffic are listed. |
| The models | $0: open models from Hugging Face. |
| Gaziyav | $0 |

Examples on an RTX 5090 at $0.66 an hour: a picture with Z-Image Turbo (≈ 4 s) costs under 0.1 ¢; a 5-second clip with Wan 2.2 quick (≈ 45 s) about 1 ¢; a 5-second clip with its own sound from MiniMax H3 quick (≈ 100 s) about 2 ¢; 1,000 characters of voice-over with Qwen3 TTS (≈ 20 s) about 0.4 ¢. The times are Gaziyav's estimates; real speed varies from host to host.

## The models

| | |
|---|---|
| **Video** from text, a picture, or a first and a last frame | MiniMax H3 (with its own sound, also from up to three reference pictures) · Wan 2.2 A14B · HunyuanVideo 1.5 · LTX-2.5 (with sound and speech) |
| **Talking video and lipsync** | InfiniteTalk (a photo or a clip speaks your sound) · LatentSync 1.6 (only the mouth changes) · HuMo 17B · Wan 2.2 S2V |
| **Pictures** | Z-Image Turbo · Qwen Image 2.1 · FLUX.2 [dev] · FLUX 3 Klein · HiDream-O1 · MiniMax H3 Image |
| **Picture editing** | Qwen Image Edit 2511 · Qwen Image 2.1 edit · FLUX 3 Klein edit · MiniMax H3 Image edit |
| **Voice** | Qwen3 TTS (ready voices, a voice from a sample, a voice from a description) · Chatterbox Multilingual (23 languages, a voice from a sample, a voice changer) · CosyVoice 3 |
| **Tools** | Wan Animate 2 (a photo moves like the person in a clip) · Wan VACE restyle · extend a clip · SeedVR2 restore and upscale · Real-ESRGAN ×4 · BiRefNet background removal · Gemma 4 translation for dubbing and captions |

Many models come in two builds: **quick** (fewer steps, seconds to a minute) and full (more steps, better detail, slower).

Each model downloads from Hugging Face straight to the rented card, never through your Mac, and keeps its makers' licence. Most are Apache 2.0 or MIT; some have their own community or non-commercial terms (FLUX.2 [dev] is non-commercial). Read it before commercial use.

## Good to know

- What the card makes comes back into your project like any other AI result, and one <kbd>⌘Z</kbd> undoes placing it.
- Voices on the own card have their samples in Gaziyav: ▶ plays at once. Your clones are under **My voices (clones)**, each with the model it was made for.
- The card is Vast.ai's and the models are their makers': Gaziyav rents the card on your account and drives it.
