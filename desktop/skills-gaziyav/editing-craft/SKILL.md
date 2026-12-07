---
name: editing-craft
description: How a Gaziyav project is built and re-cut so it stays clean and editable — tracks, clips, pieces of long recordings, pace and rhythm (make it more dynamic, faster, snappier, tighter cuts, punch-ins, cut to the beat), motion, speed, sound, captions, your own graphics — and how to see it before saying it is done. Use before you make or change a project, and whenever the user asks to change its tempo («сделай динамичнее», «побыстрее», «темп», «ритм», «нарезка», «живее», «скучно», «pace», «snappier», «tighter»).
---

# Building a project the right way

The base playbook is `gaziyav-editing` (the loop, defaults, money). This one is the craft under it: how every clip,
track and layer is put down so the user can open the project and change any part of it.

## The project is shared with the user
- The user edits in Gaziyav at any moment. Read right before you change: `get_project {since: <last rev>}`. "The
  user…" lines are their edits: keep them. Change only what you mean to.
- Media holds everything imported or made. Bring in only what the project will use: import the piece you need
  (`import_media {youtube, from, to}`), make AI results with `place:false` only when you will place them.
- A track or clip the user locked, hid or muted (get_project marks it) is theirs: change nothing on it.

## Tracks
- The main track is the spine: footage back to back, no gaps (a clip placed there stands after the one before).
- Tracks above cover the ones below: titles and graphics above the footage they cover, the background lowest.
- Put a new clip on a track that is free at its time and holds clips like it: titles with titles, B-roll with B-roll,
  sound with sound. Open a new track (`track:"new"`) only for a clip that must be over or under one already there at
  that time. Leave no track empty.

## Clips
- A clip is a piece of a Media file: `place {media, at, sourceFrom, duration}` takes the seconds you need. Cut a long
  recording by trimming: every clip of it is the same file with its own piece (`trim`, `split`, `cut_out`). Never
  export a piece and import it again to cut, crop or re-time it.
- Where it sits: `set {id, params:{"transform.positionX": px, "transform.positionY": px, "transform.scaleX": 1}}`
  (px from the centre, +Y down; scale 1 = fitted to the frame); crop and shape with `mask`.
- Motion on a clip: `camera {id, move}` (push_in, pan_left, ken_burns, punch_in…) or `keyframes {id, key, points}`.
  Text comes in and out with `anim.in` / `anim.out`. A way in or out timed from the clip's end: keyframes at
  `duration − 0.5`.
- Speed: only `speed {id, rate}`. The clip's length becomes piece ÷ rate; captions follow it. Never make the file again
  at another speed.
- Volume in dB (`set {params:{volume:"-=3"}}`), `fadeIn` / `fadeOut`; `duckUnderVoice` for music under speech.
- Shots that follow one another go end to end on one track. A transition at a cut is one from the library
  (`find_content {kind:"transition"}` → `place {item, at: cut}`). Two clips overlap on two tracks only when both must
  show at once (one fading over the other).

## Pace («динамичнее», «быстрее», «скучно»)
1. `get_project` + `analyze {what:"words"}` (speech) or `analyze {what:"beats", id:"music"}` (music): where the dead
   air, repeats and long shots are.
2. In one `edit`: `remove_pauses` on speech; `cut_out` retakes and lines that only restate; long shots split, the
   weaker half deleted with `closeGap:true`; punch-ins (`camera {move:"punch_in"}`) every 2–3 s over a talking head
   to hide jump cuts; B-roll over long holds; cuts moved onto beats (`beat_markers` → the markers).
3. Shorts / Reels / TikTok: a change on screen every 2–3 s, the strongest moment in the first 1.5 s; YouTube: every
   4–8 s. Vary lengths — a rhythm, not a metronome; keep a hold where a line lands.
4. Music and titles follow: `fit_music` to the new length; `check_cuts {fix:true}`; `look {what:"playback"}` over the
   hook and one recut stretch. Report the old and new length.

## Your own graphics (motion_layer)
- One shot per layer: five graphic shots are five layers, so the user can trim, reorder and replace each one. What they
  share (colours, fonts, the brand kit) goes in the props, the same in every layer.
- What the user may change is a prop (words, numbers, colours), not baked into the code.
- **The picture depends only on the frame.** The same frame always draws the same picture: no timers, no
  `Math.random` (use remotion's `random("seed")`), no state carried between frames. `editing_guide {topic:"motion"}`
  has the sandbox rules and patterns.
- A layer has no sound: every sound is a clip. A hit inside a layer goes at the timeline second it plays: the layer's
  start + its moment (a hit 2 s into a layer at 5 s goes at 7). When you move the layer, move its sounds with it.
- Look in the library before writing one (`find_content {kind:"motion" | "template" | "text"}`).

## Words
Captions come from the speech: `edit {ops:[{op:"captions", style}]}`. Never draw subtitles inside a graphic layer.
A title is a text clip of its own, so the user can retype it.

## Seeing it
- `look {at:[…]}` (up to 8 frames) after every change you care about: the hook, each changed moment, a captioned
  moment, the end. `look {what:"playback", from, to}` for motion and pace; `look {what:"timeline"}` for the structure;
  `look {what:"media", ids:[id], at:[…]}` for a file's own frames.
- Before export: `review` (hard checks keep export closed), `check_cuts` after cutting speech or music.
- `export` answers with the written file's facts (length, sound, black or silent stretches) and three of its frames:
  read them. Never say it works or looks right before you have looked.
- An export that stopped (Gaziyav closed, the Mac slept): run the same `export` again.
