---
name: storyboard
description: Lay out a video before it is made — a storyboard or shot list, characters who look the same in every shot, voice-over lines — as pictures in Gaziyav's Media and a plan, then turn it into clips on the timeline. Use when the user asks for a storyboard, shots, a character, a cast, or to lay out ideas and references before the edit («раскадровка», «персонаж», «сделай кадры для сцены»).
---

# Storyboard and characters

Gaziyav has no separate board: a storyboard is a shot list in the chat plus a picture per shot in Media, kept off the
timeline (`place:false`) until the user wants the video. Nothing is on the timeline until it is placed.

## A storyboard or shots
1. Write the shot list: one line per shot, in order — what happens (in the user's words), length, camera, the sound.
2. One picture per shot: `generate {items:[{kind:"image", prompt, aspect, place:false, cast:[…]}, …]}` (up to 8 at
   once; price first with `price_plan`). The picture is the shot's first frame.
3. `look {what:"media", ids:[…]}` and fix the ones that miss (a new take: `again:true`).
4. Stop here when only a storyboard was asked: say what was laid out and what it would cost to animate.
5. The video: each picture → a clip, `generate {items:[{kind:"video", mode:"image", from:"<picture id>", prompt,
   duration, start}, …]}` with `start` = the shot's time on the main track, in order; the next shot from the last frame
   when it must continue (`from:"<clip id>@last"`). Then the edit as usual (`gaziyav-editing`).

## A character who looks the same in every shot
1. A portrait: `generate {kind:"image", prompt:"<who they are, face, hair, clothes>, portrait, neutral light", place:false}`.
2. From it, with `refs:[portrait]`: a full-body picture, expressions, a turnaround (front, side, back).
3. Keep them: `memory {action:"cast", name, images:[portrait, full body, …], description, voice?}` — every project
   then has them.
4. Every shot with that person: `cast:[name]` (pictures and video), so they stay the same person.

## A voice-over
`find_content {kind:"voice"}` → a ready voice that suits the speaker (none named: one in the user's language) →
`generate {kind:"voice", text:"<the line>", speaker, start}`; for a character, `memory {action:"voice", name, speaker}`
once, then `cast:[name]`.

## Words for a prompt
In English unless the user writes otherwise. Describe what is seen, the light and the camera (lens, angle, move), not
the story's meaning. The same character words in every shot.
