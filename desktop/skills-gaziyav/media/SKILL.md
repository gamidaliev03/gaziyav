---
name: media
description: Where a Gaziyav project's media comes from and in what order — the built-in library (music, sounds, transitions, effects, colour looks, titles, captions, motion templates, stickers, voices), the user's files, free stock, web pictures, YouTube, facts — and what AI makes (pictures, video, voice, lipsync, dubbing). Read it before you add music, a sound effect, a transition, an effect, a filter, a sticker, a title or a template, and before you make voice-over, pictures or video, or search the web.
---

# Media

## Order: free before paid, found before made
1. **The user's own files**: `find_content {kind:"local", query}` → `import_media {paths:[…]}`.
2. **The built-in library** (free, on this Mac): `find_content {kind, query}` with kind `music`, `sound` (whoosh, pop,
   riser…), `transition`, `effect`, `filter` (colour looks), `text` (title designs), `caption` (caption styles),
   `motion` (lower thirds, CTAs, counters…), `template` (multi-layer packs), `sticker`, `voice` (ready voices). Query in
   English words, any phrasing; empty = the first ones. Each hit is an item id: `place {item, at}` (a transition at a
   cut, a filter or effect `on` a clip or `"all"`, a text style with `text`, a motion with `fields`).
   Look here before you write a transition, an effect, a title or a graphic yourself.
3. **Free sources**: `stock` (B-roll video), `image` (web pictures), `youtube` (a piece: `import_media {youtube, from,
   to}`), `facts` (Wikipedia, for true facts on screen). They place the same way (`place {item:"stock:…"}`), imported
   first by themselves.
4. **AI, paid on the user's key**: `generate {kind}` — `image`, `video` (text, from a picture, first+last frame,
   references, motion, edit a clip, avatar from a photo and a sound, extend), `voice`, `lipsync`, `revoice`, `dub`,
   `design`. Price it first (`price_plan {items}` or `quote:true`), take `model:"cheapest"` that holds the
   quality, stay within the balance or the budget the user named. A video clip costs the most: plan the fewest seconds
   that tell the shot.

## When to make instead of find
Make a picture or a clip when the user asks for something original, when it must fit the picture exactly, or when the
matches lack what was asked. When the user says which they want, do that.

- **Music and sound effects are not generated in Gaziyav**: take them from the library (`music`, `sound`), fit with
  `fit_music {id, length}`, and pick by ear with `sounds_like {like:[…]}` (English) or `analyze {what:"music"}`. If the
  user insists on an original track, say in one line that Gaziyav takes music from the library or their files.
- **Transcripts** are free, on this Mac: `analyze {what:"words"}`; captions: `edit {ops:[{op:"captions"}]}`.
- **A voice**: `find_content {kind:"voice", query:"<language>"}` lists the picker's voices for the speech model by
  language → `generate {kind:"voice", text, speaker, language, start}` (the language goes to the model; the answer
  says the model, voice and language used); a character's own voice: `memory {action:"voice"}` / `cast`.

## Where it lands
Everything imported or made goes to Media; with `place` (default) also onto the timeline at `start`/`at`.
`get_project {media:"new"}` lists the newest with ids. A generation that answers «started» lands by itself; «Still
running…» = send the very same call again later.

## When a service is missing
A generation refused for a missing key or an empty balance: tell the user in one line which service it needs and that
the key goes in Gaziyav → Settings; meanwhile use the free sources above. Never fake the result with a drawing in code.

At the end, say what came from where (library, the user's files, stock, web, YouTube, AI) and the money per provider.
