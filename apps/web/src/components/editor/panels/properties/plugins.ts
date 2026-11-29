// Inspector plug-ins: one import per feature; each module calls registerInspectorSection() from ./slots.
// Where a section is drawn — its tab and its group — is one table: ./layout-places.ts placeOf(id).
//
// neural: the picture and sound tools (Enhance, Upscale, Reduce noise, Remove flickers, Retouch → «Effects»; AI colour
// correction, Colour match → «Color»; the voice tools → the sound).
import "@/neural/inspector";
// motion: Tracker, Follow, Make vertical → «Effects» → Motion.
import "@/motion/inspector";
// studio: Lipsync has NO section here (a generator, not a setting of a clip): the module only binds ⌥L / the clip's
// menu / ⌘K to its window in the left panel's AI.
import "@/studio/components/lipsync-inspector";
// cleanup: Remove objects → «Effects» → Cutout.
import "@/cleanup/inspector";
// crop: the four sides of a video's or a photo's crop, keyframable → the element's own tab (after Transform).
import "@/complete/crop-section";
// shadow: the drop shadow of a video, photo, sticker, shape or template → the element's own tab (after Opacity).
import "@/shadow/shadow-section";
// compound clips: Speed → tab "speed" (montage/compound-speed.ts)
import "@/montage/components/compound-speed-section";
