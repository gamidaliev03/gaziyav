---
name: replicate
description: Remake a video in Gaziyav so it looks and moves like the reference, shot for shot, with only the content the user names changed (their product, people, words, topic or footage), or as an exact copy. Use when the user gives a video, as a file or a link, and asks for a copy of it, one like it, its style or pacing, or the same video for their product or topic («сделай такой же», «повтори этот ролик», «как в этом видео», «то же самое про мой товар», 复刻, 做个同款).
---

# Replicate a video

The reference made again in Gaziyav: each shot looks and moves as the reference's does, at the same moments, and only
what the user names changes; every part stays editable. When they name nothing to change, it is a copy, shot for shot.

**A replica is the reference's look and time, carrying new content.** The cut lands on the same frame; a title comes
in, speeds up and settles when the reference's does; a shot keeps its framing, light, colour and type. Not a replica:
one on its own clock, or a filmed shot redrawn as a drawing.

## What has to be true
- **The same moments and the same look, measured.** Every cut, change and sound hit of the reference is in the remake
  within a frame or two, at its pace; each shot has its palette and layout. Measure it (below) and report the offsets;
  they drop only where content changed.
- **Each part made with what can look like it.** Text, captions, graphics, interfaces, charts and their motion are
  titles, motion templates and `motion_layer`s: exact and editable. What was filmed stays filmed: the user's footage,
  a clip made from the reference's shot (`generate {kind:"video", mode:"edit", clip}`) or from a still matching it
  (`mode:"image"`), or stock that fits; each shot keeps what the change allows.
- **A shot's sound comes with its picture.** Who speaks on screen speaks in the picture: lips, voice and captions are
  one take — the voice made with the picture (`mode:"avatar"` from a photo and the sound) or the picture moved to the
  voice (`generate {kind:"lipsync", id, sound}`), never laid over a clip made without it. Room sound, steps and hits a
  clip makes come with it; only what runs across cuts (music, a voice off screen) is a track of its own. A person keeps
  one face and one voice (`memory {action:"cast"}` + `cast:[name]`); captions are what is said, when it is said.
- **Their content, and no one else's.** The reference's subject is content: name first what it shows and sells (whose
  product, app, brand or story), then show the user's in its place: their app's own screens (none given: designed as
  such an app is), not the reference's interface renamed; their thing, not the reference's relabelled. How it is shown
  stays: framing, camera, type, colour, motion, time. A person made up for the video passes for no real one, not even
  the reference's people. The reference's footage, music or voice go into the remake only when the user says they may.

## 1. Study the reference (a project of its own)
1. `project {action:"create", name:"<name> — reference", aspect: the reference's}`; `import_media {paths}` or
   `{youtube, from, to}`; `place {media, at:0, track:"main"}`.
2. **Cuts to the frame**: `edit {ops:[{op:"split_scenes", id:"clip 1"}]}` → `get_project` lists every shot's start and
   length: that is the cut list. Doubtful cut: `look {what:"media", ids:[ref], at:[t-0.04, t+0.04]}`.
3. **Sound**: `analyze {what:"beats"}` (tempo, beats), `analyze {what:"music"}` for a song (bars, hits, sung phrases),
   `analyze {what:"audio"}` (pauses, hits, levels), `analyze {what:"words"}` for speech, `sounds_like {like:[…],
   find:true}` for a sound you need to place (whoosh, impact, applause).
4. **Look and pace per shot**: `look {what:"media", ids:[ref], at:[…]}` at each shot's start, middle and end: framing,
   light, palette, type and where text sits; `look {what:"playback", from, to}` for how fast a title or camera move
   goes and where it holds still.
5. Write the shot list: for each shot its time, what it shows, what stays, what changes, what makes it (the user's
   footage, library, stock, AI with model and price from `price_plan`).

## 2. The plan, said before money
Say the shot list in a few lines (the reference's subject and the user's, each shot's stays / changes / source /
cost) and the total, then go on within the balance or the user's budget. What the user changes in it is what is made.

## 3. Build (a new project, the reference's aspect and fps)
- The spine on the main track at the reference's exact times: `place {media, at, sourceFrom, duration}` per shot,
  durations from the cut list.
- Titles and graphics on tracks above, each starting at the reference's moment, with its in/out pace
  (`anim.in`, `anim.inDuration`, keyframes); the reference's type and colour (`fontFamily`, `color`, the brand kit).
- Camera moves per shot (`camera`, `keyframes`), colour per shot or one look (`filter`, `studio.color`).
- Transitions on the same cuts (`find_content {kind:"transition"}`), sound effects on the same hits.
- Music: the reference's only with the user's yes; otherwise a library track of the same tempo and feel
  (`find_content {kind:"music"}` + `analyze {what:"beats"}`), `fit_music` to the length.
- Paid shots in one batch: `generate {items:[…]}` (up to 8), each with `start` at its shot's time and `duration` of the
  shot.

## 4. Measure the remake against the reference
1. `export {quality:"high"}` the remake.
2. In the reference project: `import_media {paths:[the export]}`, place it on a track above, `split_scenes` on it, and
   compare the two cut lists: report each cut's offset in frames (reference fps).
3. `look {what:"media", ids:[ref, remake], at:[same times]}` at every shot: palette, layout, framing side by side.
   Fix what drifts (move, trim, speed), export and measure again.

## With the user
What they asked comes first. The reference (a file or a link), what changes and their material for it (product,
footage, logo, script, voice), whether the reference's own footage, music and voice may be used, and where it will be
posted: take what was given, assume the rest (the library, AI within budget) without holding up the work, and say the
assumptions in the report. At the end: what was kept and what changed, the measured offsets, what could not be matched
and why, and, if it will be posted, which parts are someone else's.
