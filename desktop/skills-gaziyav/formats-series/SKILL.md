---
name: formats-series
description: Choose the format of a video and keep a series and a persona consistent — talking head, faceless voice-over, cuts from a long video, explainers and lists, stories and sketches, music pieces, a recurring character with the same face and voice — with each format's length, structure, the Gaziyav recipe that builds it, and how such channels fail. Use when the user asks what kind of video to make, for a series, a recurring character or a channel look («сделай серию», «формат для канала», «персонаж для канала»).
---

# Formats, series and a consistent persona

## The families
| Family | What it is | Formats (length) | Builds with |
|---|---|---|---|
| Talking head / the user's footage | the user on camera or their filmed steps, native sound | talking take 20–45 s, vlog 30–60 s, from a shot list 25–60 s | `apply_plan {recipe:"reel-talking-head"}`, `remove_pauses`, captions |
| Faceless voice-over | one voice, a picture for each sentence; the user's material first, then free sources, AI last | explainer 30–90 s, facts list 30–60 s, ranking (5 → 1) 30–60 s, history 45–75 s, map story 30–60 s, chart around one number 20–45 s, long explainer 6–12 min | `apply_plan {recipe:"explainer" \| "documentary" \| "photo-story"}`, `generate {kind:"voice"}`, `motion_layer` charts |
| Cuts from a long video | moments of the user's own podcast, stream or interview; someone else's only a few credited seconds under the user's own commentary | podcast clip 20–60 s, commentary 30–60 s, news cut 30–75 s | `apply_plan {recipe:"podcast-clips"}`, `analyze {what:"words"}` |
| Stories and humour | told stories, sketches, memes, small AI films with recurring heroes | story 40–90 s, sketch 15–40 s, meme 6–15 s, AI short film 20–45 s (4–8 shots), «что если» 25–50 s | `script`, `apply_plan {recipe:"ai-short" \| "dialogue" \| "cartoon"}` |
| Music pieces | the artist's own song: the hook as the unit | lyric video 15–30 s, performance 15–25 s, visualizer 15–40 s, teaser 8–20 s, vertical clip ≤ 180 s, full music video | `gaziyav-editing` «A song», `apply_plan {recipe:"music-video"}` |
| Pictures posts | a carousel of 5–10 pictures: the question first, one fact a picture, sources last | carousel | `generate {kind:"image"}` / `export` stills |

Pick by the material the user has, then by the promise. Faceless is fine: YouTube's 2025 update targets
mass-produced, repetitive content, not faceless or commentary channels as such (Social Media Today, 2025-07); but a
faceless channel must carry its own narration or analysis (YPP, 2025-07-15). A faceless 3D Shorts channel grew to
≈ 29 M subscribers with no presenter (vidIQ, 2026-10-21).

## A series
- The same heroes, place and look in every part; each episode its own storyline — narrated stories with only
  superficial differences are not monetised (YouTube via Social Media Today, 2025-07).
- An episode (45–90 s): one line of where we left off → the new trouble → 2–3 turns → the open question the next part
  answers. Title: the series name and «Часть N».
- Keep a short series note in `project {action:"notes"}`: heroes, world, what each part left open; a new hero or fact
  of the world is not invented inside an episode.
- Close a series that is no better than the channel's usual after part 3 (`smm`).

## A persona and a consistent look
- A recurring character: `memory {action:"cast", name, images, description, voice}` once (portrait, full body,
  expressions — see `storyboard`), then `cast:[name]` in every generation; one voice (`memory {action:"voice"}`).
- One look for the channel: the same fonts, colours and title style (`taste_profile {set:{brand:{…}}}`), the same
  colour look (`filter`), the same caption style.
- A stylised (non-photorealistic) character needs no in-player AI label on YouTube and avoids the deepfake risk; a
  realistic AI presenter needs the AI disclosure — disclosure itself does not cut reach (YouTube Help, seen
  2026-11-20). TikTok tests letting viewers turn AI content down (2026-07-10): an AI-character channel's audience can
  shrink.
- The character never claims to be human or a credentialed expert (YouTube, July 2026).

## How such channels fail (dated cases)
- Templated AI channels: 16 channels (≈ 35 M subscribers, ≈ 4.7 B views) terminated or wiped, late 2025 – January
  2026 (IBTimes UK, 2026-06-02).
- Hidden AI: a true-crime channel grew after dropping its AI disclaimer and was terminated once exposed (Futurism,
  2025-02).
- «Unrelated or inconsistent AI clips stitched to surprise or shock» are named inauthentic (YPP, 2025-07-15).
- Someone else's franchise characters, re-uploads and readings of others' texts: reused content.
- Kids: every piece for children is marked made for kids (COPPA); Gaziyav's `post` can't set that flag — such pieces
  go up by hand.
