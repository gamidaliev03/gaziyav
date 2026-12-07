---
name: motion-design
description: Plan and build motion graphics in Gaziyav that are worth watching — kinetic type, product and logo pieces, infographics, explainers, brand films — and make a reusable graphic whose texts, numbers and colours change later. Choose the visible events, write a timed action script, test the hardest stretch first, tie sound to what is seen, review at real speed. Use for «моушн», «анимированный ролик», «инфографика», «сделай красиво/динамично», «шаблон, чтобы менять текст».
---

# Motion design

## 1. Decide what the viewer goes through
- One sentence first: how the viewer changes from start to end (what they understand, feel or remember). Then cut it
  into stretches.
- Pick **visible events** from the content's own material — the logo's outline, the letters, the product's parts, real
  data — and write each as something seen: «the letters fly apart and land as a thick headline» directs motion;
  «show the AI's power» does not.
- Separate what the words announce from what the picture lets the viewer experience; build on the second. A card
  sliding in describes a container, not why the content needs time.
- A screenshot or a card is evidence or rhythm, not the container of every point. Never fake an interface doing what
  the product does not do; mark a concept as a concept.

## 2. The action script (before any layer)
Per stretch: **change → what the viewer gets**, where the eye goes, when force builds, holds and releases, the state
it hands to the next stretch (or why it cuts hard). Only the details the chosen expression needs.

Calibrate «it moves» against «it expresses»:
- Text can perform: on the stress of «сжать» the spacing collapses fast, the main word stays readable, the others catch
  up a beat later; on «отпустить» it opens and the eye gets room. Equal, same-eased, same-length moves of the whole
  block are weak even when they «show» the idea. A matched cut tight → wide can say the same with no animation.
- A product: start from the detail that makes it different (the hinge, the joint), open it from its real pivot at a
  speed its material allows, widen to the whole only at the turn; the result settling is part of the phrase. A card
  with the photo flying in and out moves the box, not the product.
- Stillness, long holds, hard cuts, fades and continuous morphs are all valid when the stretch's intent needs them.

## 3. Build in Gaziyav — the library first
- Ready graphics: `find_content {kind:"motion" | "template" | "text", query}` → `place {item, at, fields}`. Their fields
  (texts, numbers, colours, font) are editable in the inspector. Infographics include bar, line, donut and editorial
  (bars + line, serif headline, source) charts, a decision-tree flowchart, counters, rankings, maps.
- Kit layers: `motion_layer {kind: HookTitle | LowerThird | Counter | CTA | Plate | Card | Badge | PriceCard |
  ProgressBar | Finish, props, start, duration}`.
- Your own: `motion_layer {code, component, props, start, duration}` — Remotion TSX; the picture depends only on the
  frame (no timers, no `Math.random`). `editing_guide {topic:"motion"}` has the sandbox rules and patterns. It returns
  rendered frames: read the error or the frames, fix, send again.
- Motion on footage or titles: `edit` ops `camera`, `keyframes`, `anim.in` / `anim.out`, `set` transform and opacity.
- One graphic per stretch, so the user can trim, reorder or replace each.

## 4. Test the biggest risk first
Build the one stretch most likely to end up as a plain slide — with its real neighbours, real timing and real size —
and `look {what:"playback", from, to}` at it before building the rest. A handoff is checked over a range that covers
the end of the stretch before, the handoff and the stretch after. Don't lay out every page static and add entrances at
the end.

## 5. Sound with the picture
- Decide what the sound does (understanding, expectation, emotion, attention) before choosing music, effects or
  silence; none is required.
- Anchor sounds to perceived events — a contact, an arrival, a light change — not to every animation start:
  `find_content {kind:"sound"}` placed at the event's second; `analyze {what:"beats"}` for music. The same BPM is not
  «on the beat»; check at real speed with `look {what:"playback"}`.

## 6. Review and stop
- Watch at real speed; write problems with their times. Fix expression and structure first, then rhythm, then
  details. After a fix, look again at the stretch and its handoffs.
- A stretch whose main move ended early gets its time cut, not a slow push or a floating title to fill it.
- Stop when it meets the goal: no endless extra effects. A render that succeeds is not acceptance; a still frame does
  not prove smooth motion.

## 7. A reusable graphic («шаблон»)
Make every text, number, colour and picture a prop (`motion_layer` props, or a library graphic's fields), keep timing
relative to the layer's length, and lay it out for 9:16, 16:9 and 1:1. Later uses only change props (`motion_layer {id,
props}`), never the code. Copy a reference's composition, motion and pacing, but not its brand, logos or people.

## Against templates shaping every piece
No preset count of shots, lengths, climaxes, transition quotas or motion coverage. Unify the brand and the motion
logic, not one easing, speed or direction for everything. Before reusing a pattern ask: does this structure come from
this content?
