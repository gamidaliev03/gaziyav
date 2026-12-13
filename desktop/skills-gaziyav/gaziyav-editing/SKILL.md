---
name: gaziyav-editing
description: Make, cut, caption, re-edit, price and post videos in Gaziyav (the user's Mac video editor) through its MCP tools — reels, shorts, TikToks, YouTube videos, podcast clips, AI shorts, promos, music clips, scenes and chapters of a long film — finished without questions, within the user's budget. Use whenever the user asks for a video, an edit, captions, a clip from a podcast, an AI short, a post to Reels/TikTok/Shorts, or a small fix to a Gaziyav project, even in a few words («рилс из этого видео», «сделай клип на этот трек», «убери паузы»).
---

# Gaziyav: finished videos with few calls

**Act only on the user's request:** do what was asked with all its steps, nothing beyond it — post only when asked to post, generate (paid) only when the job needs it.

Use the same workflow in Codex (ChatGPT) and Claude. In a new conversation, read the active project and current service
with `get_project` or `status`. A temporary outage does not remove a saved connection. Keep the provider the user chose
in Settings. A missing or revoked key is handled in Settings, without switching to a different paid account.

**Spend on the result.** Reuse the user's media, already generated takes and local editing tools whenever they meet the
request. Trim to the needed piece before uploading. Price paid work with `price_plan` and keep it inside the agreed
budget. Start with one short draft at the smallest useful quality. Buy more takes or upscale only when that changes
the requested result. Follow an accepted, pending or uncertain job by its existing ID. Use the same retry for a lost
response. Never buy a duplicate just because the status, upload or download is slow. Verify the returned file and put
it in the open project. Use `look` and local speech analysis to check the edit.

**Top rule.** Everything goes through Gaziyav's tools. Never read, search or change Gaziyav's code, its app
bundle or its data folders, and never use shell or file tools on a project. Never `sleep`, `ls` or `ps` to see whether
something finished: `status` says what runs, how far, and what is done.

**Don't ask.** Missing material: find it — the user's files (`find_content local`) → the library → free stock and
web pictures → a YouTube piece → AI generation — and say at the end what came from where. Ask only before a public
post and when the balances can't cover the plan. Pictures pasted into the chat don't reach Gaziyav: ask once to save
them to the Desktop, then import them. **Talk while you work:** one line before each slow step, one line in answer
to every message of the user; after an interruption say where things stand and go on.

## Original cartoon from an idea
For a short cartoon about three stools, cups, boxes or cats, use the local episode tool before considering generated footage. Write the dialogue in the requested language. Start with a problem, show an attempt and land the last line.
Read `get_project {}`. Copy `episodeRequest` into `request` below. It appears only on a single empty, unlocked timeline. For a new film, create a separate project if needed. Never clear an edit to make room. Send just this step to `edit`.
```json
{"ops":[{"op":"episode","request":"<episodeRequest>","title":"Тихая походка","cast":"stools","portrait":true,"music":true,"scenes":[{"action":"gather","line":"Тише, папа спит!","seconds":2},{"action":"jump","line":"Я на цыпочках!","seconds":1.5},{"action":"home","line":"У тебя четыре пятки.","seconds":2.5}]}]}
```
Use 3–8 scenes of 1–6 seconds in tenths, at most 36 seconds total. Pick `gather`, `jump`, `race`, `hide`, `stack`, `dance` or `home` for each. Plain title up to 40 characters, each line up to 48. Portrait gives 9:16, landscape 16:9. Set `music:false` for silence.
The editor draws each shot, places editable text and scores it locally in one undo. Skip uploads, model calls and narration. Check the opening and ending with `look`. Report the duration, music and on-screen dialogue. If a reply is lost or stale, inspect the timeline before retrying. Respect any manual undo. Export only on request.

## Review a spoken phrase or take

For “find the phrase…” or “убери первый дубль”, read `get_project`. Choose one timeline video with audio
or an imported audio clip. Use its timeline ID in a single `edit` step.

```json
{"ops":[{"op":"review_speech","id":"clip-id","query":"Убери первый дубль «Мы в парке»"}]}
```

Keep the quoted words intact. This opens Auto edit → By speech. Tell the creator to start recognition,
listen to the proposed change and confirm it there. Stop after opening. Skip `rough_cut`, transcription
and automatic cuts for this request. If the clip is unavailable, report that and leave the timeline intact.

## Quick visual montage in Gaziyav 1.2

Codex and Claude share the same editor tools. Read `get_project` again whenever the project or selection changes.
Use the active scene and the **Media selection in order** first. The selected timeline clips are a separate list.
Inspect `look {what:"media", ids:[…]}` before choosing the opening and closing shots. For a photo sequence, a reel
or a quick visual draft, assemble it with one undoable call.

```json
{"ops":[{"op":"rough_cut","sources":["picture-id","video-id","audio-id"],"brief":"Fast 15s 9:16 reel with music, title «Our trip»"}]}
```

The optional `variant` field on the operation defaults to `original`. Pass `pulse` for a more energetic alternative
or `story` for a relaxed alternative only when the creator asks for a different treatment. These versions may reorder
the footage. With too little material, a requested variation may be unavailable. Never silently substitute another
cut. For an explicit comparison before applying, use the Auto edit version picker. Check a requested first or last
shot separately. Use precise source ranges for a named quote and keep speech intact.

Replace the example ids with the selected Media ids and pass the object to `edit`. The first supplied audio id
feeds the beat detector when the brief asks for music. Omit it for natural sound. Use "mute source with music" to
keep just the track. Duration 1–180 seconds, fast/steady/slow, 9:16, 16:9, 4:5 or 1:1, optional title in quotes.
Only on an empty timeline can mode be omitted. Use `mode:"append"` to preserve existing work and frame size.
Use `mode:"replace"` **only when explicitly asked to recut the whole timeline**. A stale plan means the project changed.
Read the project again and verify what already landed before retrying. Check `look` at the opening, two joins and ending.
Report the actual length and any missing music. For a spoken story use `analyze {what:"words"}` and complete phrases.
For a finished delivery follow the review and export checks below. Never upload material for a local-only request.

## First: which job is it
| The user asks | Do | Don't |
|---|---|---|
| a change to the open project («убери паузы», «титр на 0:05», «музыку тише») | **Small fixes**: those changes, one `edit` call, one `look` | no `review`, no export, no notes, no other «improvements» |
| a new video from material or from nothing | **The loop** | |
| a video to a song | **A song** | `apply_plan` doesn't build it |
| scenes, chapters, reordering of a long film | **Scenes** | no export, no other edits |

## Small fixes (the open project, only what was asked)
1. `get_project` (a new chat) or `get_project {since}`. «User: selected …» and «The user changed by hand…» are the
   user's own choices: keep them.
2. **The thing the user names is the one that is there.** «титр на 0:05» with a title on the timeline (or selected)
   = move that title: `{op:"move", id:"title", start:5}`. A new title only when the user gives its words.
3. All the changes in ONE `edit`, cuts first: times the user gives are times of the finished cut. Targets can be
   words (`"selected"`, `"title"`, `"clip 2"`, `"music"`, `"captions"`), numbers relative (`"-=3"`, `"*=1.3"`):
   «убери паузы» → `{op:"remove_pauses", id:"clip 1"}` (captions and titles follow; music is not cut) · «музыку тише
   под голосом» → `{op:"set", id:"music", params:{duckUnderVoice:true, volume:"-=4"}}` · «титр крупнее» →
   `{op:"set", id:"title", params:{fontSize:"*=1.3"}}` · «убери второй кадр» → `{op:"delete", ids:["clip 2"],
   closeGap:true}` · «субтитры выше» → `{op:"set", id:"captions", params:{"transform.positionY":"-=120"}}`.
4. `look` at the changed moments. Report in two lines: what changed, and anything else you noticed (noise, a title
   over the face) as a note — fixing it is the user's call.

## The loop (a new video)
1. `project {action:"list"}` → open or `create {name, aspect}`; `get_project` once, then `get_project {since}`.
   (This skill is loaded: call `editing_guide` only for a topic.)
2. Material: `find_content local` → `import_media {paths}` → `analyze_material {brief: the user's words}`: shots,
   faces, best frames, sound; for speech the lines ranked as hooks; the recipe, platform and length it suggests.
3. Read before you cut. Speech: `analyze {what:"words"}` — a long talk comes in parts (`from`, `to`). Choose by
   meaning: a complete thought with its set-up, never a line whose point is in the line before; «best lines» is a
   hint. The user's «минута» / «30 секунд» wins over the suggested length.
4. Build in one call: `apply_plan {brief}`, or with your own pieces `apply_plan {brief, seconds, beats:[{media,
   from, to}], title}` (file seconds). Its first line «Assumed: …» is what it chose: repeat it in the report. A
   video made by AI starts from an empty project: `apply_plan {recipe:"ai-short" | "talking-ad" |
   "monologue-lipsync" | "dialogue" | "cartoon", brief}` returns the production script (cast, shots, prices): run
   its steps, then `apply_plan` again assembles. By hand: `edit {ops:[…]}` / `place {items:[…]}`, 20–40 steps a call.
5. `review {platform}` — score, hard checks (they keep export closed), fixes as exact calls, the cover.
   `review {fix:true}` applies them (≤ 2 rounds; look after it: it moves things). `waive` only on the user's word.
6. `look {at:[hook, a cut, a caption, the end]}` (up to 8 frames) → fix what looks wrong.
7. `export {platform, cover}` — it checks the file it wrote (length, sound, black or silent stretches) and shows
   three of its frames — or `post` after one yes. Then `project {action:"notes"}` and the report: «Assumed»,
   length, structure, sources, money per provider.

## A song (music clip) — the song's score is your ears
1. Song on an audio track from 0. `analyze {what:"music", id}` (a new song: «Still separating» → the same call
   again): bar starts, which parts sound in every run of bars, sung phrases with times, where drums stop.
2. One `edit` with a `place` per shot (`track:"main"`, `at` = a bar start, `duration` = whole bars, no gaps, the
   whole song covered): a singing mouth only over a sung phrase, a drummer only where drums play, a guitarist only
   where «other» plays, wide shots anywhere. 16:9 unless the user asks for Reels.
3. The singer sings: `generate {kind:"lipsync", id, sound:"timeline"}` — one clip a call, it keeps the clip's place
   and length; the lipsync model chosen in Settings (or an id from `price_plan {kind:"lipsync"}` when it cannot do it).
4. `review {recipe:"music-video"}` → look at a sung phrase and a cut → export. Details: `editing_guide {topic:"sound"}`.

Other sound: `analyze {what:"audio"}` maps speech sound (pauses, levels, «Heard: …»); your own questions go to
`sounds_like {like:["applause", "sad piano"]}` **in English** (the hearing model reads English only).
«Measured, not heard: … downloading» → use the measured result and go on.

## Scenes (a long film)
`scenes {action:"find"}` (marks on cuts and on the picture change next to a pause; no titles) → look at a frame on
each side of a mark you doubt → what is said in each scene: `analyze {what:"words", from, to}` → all names in one
call: `scenes {action:"rename", titles:[…in order]}` → `scenes {action:"move", scene:3, before:2}` (its captions and
titles go with it) → `scenes {action:"youtube"}` last, after the final change, and give the lines to the user.

## Services and material — the order of choice
**Services.** Every generate / voice / lipsync call runs on the service and the default model chosen for that job in
Settings → Services (the project's pick over Settings'); `status` and `get_project` list them («Services chosen…»).
Leave `model` out to use the chosen one. If the chosen model can't handle the mode, input or language, use `price_plan`
to look for a compatible option in the same service. Ask before switching to another paid service. Use
`model:"cheapest"` when the user's priority is cost. Prefer its qualified, compatible results to any guess from a model
name. Use the service and cost returned by the actual job when reporting spend.

**Material, per shot, in this order — take the first that fits:**
| # | Source | Take it when | Not when |
|---|---|---|---|
| 1 | The user's own files, the project's Media | they show what the shot needs | — |
| 2 | Stock / library (`find_content`, stock video, web pictures, a YouTube piece) | real footage does it: people, places, products, nature, cities, weather, crowds, generic action | a specific person, the cast, a thing that does not exist, a look that must match other generated shots |
| 3 | Motion graphics (titles, kinetic text, explainers, data, logos, maps, transitions: `motion_layer`, motion templates, Remotion) | the shot is words, numbers, a diagram, a logo, a list, a transition | it must look filmed |
| 4 | A drawn cartoon (Remotion / motion drawing) | the brief asks for animation, a character, a fairy tale, a kids' story, or the thing cannot exist on camera and a drawing is enough | the brief wants a filmed look |
| 5 | AI picture / AI video (`generate`, on the chosen service) | the scene must show something specific that stock does not have, a consistent cast across shots, fantasy that must look filmed | 1–4 already fit (it costs money) |
The plan's «Assumed: …» line says for each shot which source it uses and why, in a few words («shot 3: stock — a
beach at sunset; shot 5: AI video on the own card — the two leads together, cast»).

## Money and long steps
Everything generated is paid on the user's key — a voice too (cents). The balance is the limit unless the user names
one («уложись в доллар» → `price_plan {budget:1, items:[…]}` first, then build within it). The model: the one chosen in
Settings → Services for the job (leave `model` out); `price_plan {kind, mode}` lists that service's models with prices. A paid call sent again with the
same arguments returns the same result, free (`again:true` = a new take); never re-send one with changed arguments
to «retry». Report the spend per provider (`price_plan {}`). `generate {items:[…]}` starts up to 8 shots at once
(not lipsync: one clip a call); a generation answers in ~15 s — done, or started: it lands by itself. «Still
running…» = go on, and send the very same call again to collect it. «Gaziyav isn't answering» twice → tell the user
in one line. The user says stop → `status {cancel:"all"}`.

**Sources and backups.** When the paid route can run, use it and say what it costs; never swap in a free one on your
own. If a provider refuses for its balance or has no key (`price_plan` shows «EMPTY» / «no key»), the same step goes on
by the money-free route Gaziyav takes by itself: the voice on this Mac, the free web for search. Say once, in one line, what was used and that topping up brings the paid quality
back. Nothing free can make a picture or a clip: take the «Free instead» items the failed `generate` lists (web
pictures, stock clips) and say so in one line. Search follows the source switch the panels keep: a pasted Pixabay /
Pexels key is asked first, the free web after it. Each hit names its site. Music and sounds come from the library and
the free web (`webaudio:` items), never from Pixabay or Pexels.

## Traps the journal shows
- Speech in a language: `find_content {kind:"voice", query:"<language>"}` → a voice OF that language →
  `generate {kind:"voice", text, speaker, language}` (never a voice name from memory: an unknown one is refused with
  the nearest). Before placing it for good, read it back: `analyze {what:"words", id}`; when Whisper reads that
  language poorly (Vietnamese, Thai, Chinese…), say the check itself is unsure.
- The main track has no gaps: a clip placed or moved there stands right after the one before; a free place is a
  track above (`track:"new"`). The `edit` answer says where a clip landed and the timeline's new length: read it.
- `undo` takes back your last changing call and says which; after the user's own edits it refuses: use `edit`.
- Ids change after cuts and lipsync: use the ids of the last answer, or words (`"clip 3"`, `"title"`).
- Text on a face: after `captions` or a title look at one frame; move text off the eyes and mouth.
- `look` shows the timeline; a Media file's own frames: `look {what:"media", ids:[id], at:[…] | count:6}` (who is on
  screen, where a shot changes); `export` answers with the written file's own facts and three of its frames.
- A library search that finds nothing says where the words do match (lower thirds are `text:lt-…`).

## Defaults (when the user didn't say)
| Platform | Aspect | Length | Pace | Captions | Music |
|---|---|---|---|---|---|
| Reels / TikTok / Shorts | 9:16 | 15–45 s (30) | a cut or punch-in every 2–3 s | `hormozi` (talk), `word-pop` | library, ducked |
| YouTube | 16:9 | as the material needs | cut every 4–8 s, B-roll 30–60 % | `clean` | a bed per section |
| Podcast clip | 9:16 | 30–60 s | the speaker framed, few cuts | `karaoke` | none or very low |
| Promo / ad | 9:16 (4:5 feed) | 15–30 s | 0.8–2 s shots on beats | `word-pop` | upbeat, cut to beats |
| Music clip | 16:9 (9:16 for Reels) | the whole song | a shot per 1–2 bars, all video | none unless asked | the song |

Hook in the first 1.5 s · text inside the safe zone (9:16: not in the top 220 px, bottom 420 px, right 140 px) ·
music −18…−14 dB under speech · one look and two fonts · the brand kit when the memory has one. Standing wishes
(«всегда без музыки», brand colours) → `taste_profile {set:{…}}` once.

References (`editing_guide {topic}`): `workflows` (recipes step by step, scenes) · `sound` (the song's score line by
line, hearing, cut points, levels) · `motion` · `captions` · `color` · `export` / `post` · `ai` · `tools`.
