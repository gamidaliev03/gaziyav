---
name: post-packaging
description: Write a finished video's title, description, first line, hashtags and cover words for each network by its own rules and limits — YouTube Shorts and long YouTube, TikTok, Instagram Reels, and Telegram / VK when the user posts there by hand. Use for the Post sheet's «Write with Gaziyav AI», before `post`, and whenever the user asks for a title, a caption, a description or hashtags («придумай описание», «хэштеги», «название для шортс»).
---

# Packaging for each network

Writing the texts is not posting. Call `post` only when the user's message asks to post; asked only for texts, give
the texts and stop.

## Steps
1. Read what the piece is about: `get_project` (the project notes, titles), `analyze {what:"words"}` for speech. Write
   about the subject, in the words the audience would type or say.
2. **Title** (YouTube): names what the piece is about, within 100 characters. Nothing in a title or on the cover
   promises what the piece does not show: on long YouTube videos the title test picks the winner by watch time, not
   clicks (YouTube Help «A/B test titles & thumbnails», undated, seen 2026-11-20).
3. **Description or caption**: what the author would say to their own people about the subject — a feeling, a line,
   a fact, a question. Never describe how the video is built or what to do with it («в первую секунду…», «досмотри
   до конца», «the hook»). No plea to like, follow, subscribe or gift: TikTok keeps content that pushes people to gift,
   like or follow out of For You (TikTok Integrity & authenticity, 2026-08-25).
4. **Hashtags**: each one a word of this piece (topic, person, genre, format), never a trend it is not about. Hashtags
   mainly serve search, not spread (Mosseri via Social Media Today, 2025-12).
5. **Cover**: a second with a face or the main object (`export {cover}` / `post {cover}` take timeline seconds); cover
   words up to 4, not repeating the title.
6. Per network (below). Check every limit; count characters.

## Per network
| Network | Title | Text | Hashtags | First line | Notes |
|---|---|---|---|---|---|
| YouTube Shorts | ≤ 100 chars (Zernio docs, seen 2026-11-20) | description ≤ 5,000; tags ≤ 500 chars total | few, about the piece | the answer to the title's question | Shorts: vertical or square, ≤ 3 min (YouTube Help, 2024-10); 16:9 is always long-form |
| YouTube (long) | the promise the first minute proves | ≤ 5,000, with chapters (`0:00 Intro` …; `scenes {action:"youtube"}` gives them) | few | the promise | over 15 min needs a phone-verified channel (Zernio docs, seen 2026-11-20) |
| TikTok | — | caption ≤ 2,200 (TikTok Direct Post reference, 2026-10-27) | about the piece | the words people search | video 3 s – 10 min through the API (Zernio docs) |
| Instagram Reels | — | caption ≤ 2,200; only the first 125 characters show before «more» (Zernio docs) | **at most 5** (Social Media Today, 2025-12) | the hook inside the first 125 characters | keep Reels ≤ 3 min (reported limits conflict: 3 / 15 / 20 min, Buffer 2026) |
| Telegram (by hand) | — | a media caption ≤ 1,024; a text post ≤ 4,096 (Zernio docs) | — | its news: post text is searchable, write the words people search (Analytics Insight 2026, unconfirmed) | MP4 for video (Bot API, 2026-11-09) |
| VK (by hand) | video name ≤ 128 | post ≤ 16,000; video description ≤ 5,000 (VK video.save, seen 2026-11-21) | — | — | — |

## Series, fiction, AI
- A series: the series name and «Часть N» in the title; the first line of the description points to the previous
  part or the long video.
- An invented story says so in the description's first line («история выдумана»).
- Realistic AI people, places or events must be disclosed: YouTube «AI use» (YouTube Help, seen 2026-11-20), TikTok's
  AI-generated label (TikTok Integrity & authenticity, 2026-08-25), Instagram «AI info» for photorealistic video or
  realistic audio (Meta Help). `post {optimize:true}` (and Share → Post's «Оптимизировать (Claude)») sets each
  network's own AI label through its API (YouTube containsSyntheticMedia, TikTok videoMadeWithAi, Instagram
  isAiGenerated) when the timeline has AI-made parts: no AI line in the text then. VK, Telegram, Dzen and RuTube have
  no such field in Gaziyav's path: tell the user in one line to mark it on the site when uploading.
  Animated, clearly unreal pictures, filters, captions, upscaling and cloning the user's **own** voice need no label
  on YouTube.
- Made for kids: `post` sends every YouTube video as «not made for kids». A piece for children is not posted with
  `post`; say in one line that it goes up by hand with «made for kids» set (COPPA; YouTube revision history,
  2026-10-15).

## Posting with `post` (only when asked)
- `post {platforms, title, description, hashtags, cover, privacy?, at?, vertical?}` without `confirm` checks and
  says what would go out (nothing is posted): show it to the user once; after their yes, `post {…the same…,
  confirm:true}`. The networks are `youtube`, `instagram`, `tiktok`.
- One call carries one description and one set of hashtags for every platform in it — or `optimize:true`: each
  network its own texts, cover, language, AI label and file in one call (the user edits them in Share → Post).
- `post {check:true}` reports the state of recent posts.
