# Lipsync

**English** · [Русский](../ru/lipsync.md)

Lipsync makes the same face in the same clip say new words, or makes a photo speak. Run it on [your own card](manual/own-card.md) for the card's minutes, or on a paid model on [your own key](manual/extras.md). You never need it to edit.

## The podcast flow

You have a guest's clip and want them to say something else: a correction, a call to action, a line in another language.

1. **Select the clip** on the timeline and press <kbd>⌥L</kbd>, or use the clip's right-click menu → **Lipsync…**.
2. **Type the new words** and pick the voice, or give it a sound.
3. **Pick the model** and press <kbd>⌘</kbd><kbd>↵</kbd>. A paid model shows its price for this clip on the button; a model on your own card shows its time.

Gaziyav puts the result in place of the clip's old speech, and one <kbd>⌘Z</kbd> undoes the whole thing. Progress shows on the clip itself, and you can keep editing meanwhile.

### Other sources of sound

- **A sound already under the clip** (a recorded line, a song): pick it in **Sound**. The clip keeps its length.
- **A file** from Media or from disk.
- **Your saved voices**, or **Voice only** if you just want the line spoken, without lipsync.

## Takes

- **Takes on the clip.** Every result is a take of the same clip, not a new clip. <kbd>⇧⌥L</kbd> (or the clip's menu) switches between the original and the lipsynced take in place.
- **Lips out of date.** If you later change the sound under the clip, a mark on the clip says the lips no longer match and offers to redo them.
- **Progress on the clip.** A running lipsync is drawn on the clip; × on the clip stops it. A failure shows «!» there with one sentence and **Retry**.

## Models

| Where | Models | You pay |
|---|---|---|
| **Own card** | **InfiniteTalk**: a photo or a clip speaks, lips, head and body follow the speech · **LatentSync 1.6**: only the mouth changes, the rest stays as shot · **HuMo 17B** and **Wan 2.2 S2V**: a person from a picture speaks or sings | the card's minutes. InfiniteTalk takes about 15 s of an RTX 5090 per second of speech: about 0.3 ¢ |
| **WaveSpeed** | LatentSync · VEED Lipsync 2 · Sync lipsync-2 | the provider's list price for this clip, on the button |
| **kie.ai** | its lipsync models, on its own key | the provider's list price, on the button |

## What leaves your computer

Only when you press the button: the clip piece and the sound the lips should follow. They go to the card you rented, or to the provider you picked. The provider's own terms decide how long it keeps the files; the rented card keeps nothing after you switch it off.

## When something goes wrong

- **No key, no balance, or a timeout:** one sentence on the run says what happened. Nothing is lost; **Retry** runs it again in place.
- **A model that does not fit the card** is greyed out with one line: take a stronger card.
- **Several faces in the frame:** for now the model picks one.
- **The lips look wrong:** try another model from the list.
