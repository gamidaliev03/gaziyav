# AI: setup and prices

**English** · [Русский](../ru/ai.md)

Gaziyav sells no AI. The editing AI (captions, pause removal, voice clean-up and the rest) runs [free on your Mac](manual/ondevice-ai.md), and [Claude](manual/claude.md) works on your own Claude plan. For generation (video, pictures, voices, lipsync) there are two ways, and you can use both:

| | AI on your own card | Paid AI on your own key |
|---|---|---|
| What | 24 open models on a graphics card you rent on Vast.ai | the big closed models: Seedance, Kling, Veo, Wan, MiniMax and more |
| You pay | the card's minutes, at Vast.ai's price; no price per generation | each generation, at the provider's list price |
| A 5-second clip | about 1–2 ¢ on an RTX 5090 | the provider's price for that model, shown on the button |
| Key | Vast.ai (and a free Hugging Face token for FLUX 3 Klein and LTX-2.5) | WaveSpeed; kie.ai as a second provider |
| How-to | [AI on your own card](manual/own-card.md) | [Paid AI on your own key](manual/extras.md) |

Without any key the editor works fully; only the generation buttons wait for one.

## Keys

**Settings → Services**: Vast.ai, Hugging Face, WaveSpeed, kie.ai, and the keys of the search and voice services. On macOS every key is stored encrypted on your Mac, in the app's own data folder, with owner-only permissions. It never goes to logs, and the app shows only its last four characters.

## The spending limit

**Settings → Services → Confirm spending above.** Below the limit, pressing a priced button *is* your consent; there is no dialog. Above it, Gaziyav asks once, with the exact total. On your own card the money goes by the card's minutes, so watch the card's switch instead: **Off** stops the meter.

## What runs where

| Feature | Runs on |
|---|---|
| Editing, playback, effects, titles, export, the mixer, color grading | your computer |
| Captions, voice clean-up, separating voice and music, object clean-up | your Mac, models downloaded on first use |
| Models marked **Own card** | the card you rented on Vast.ai; each model downloads there from Hugging Face |
| Other generation: video, pictures, voices, clones, lipsync | your provider: WaveSpeed, or kie.ai with its key, or the service picked in Settings → Services |
| Gaziyav AI (titles, captions, scripts, the Post sheet's text) and the chat | the Claude you connected, through Claude Code on your Mac |

The browser edition has no own card and no Claude chat; its AI tab works on your own fal.ai key ([The browser edition](manual/browser.md)).

What exactly is sent: [Privacy](privacy.md).
