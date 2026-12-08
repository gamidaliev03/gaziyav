// Where each inspector section goes (./layout.ts) — kept free of the editor's modules (type imports only) so the
// table is cheap to read and to test.
//
// ONE SYSTEM FOR EVERY KIND OF ELEMENT (the owner, 27.11: «единая система и для корректирующего слоя, и для клипа, и
// для фото, понятная… группы, добавление эффекта — чтоб не было каши и чтоб интуитивно было понятно где что лежит»).
// Five NAMED tabs in one order; an element shows only the ones it has something in — a video, a photo, a sound, a
// text, captions, a sticker, a generator, a compound clip and an adjustment layer alike:
//
//   main     «Video» / «Photo» / «Text» / «Shape» / «Audio»… — the element itself: its words or shape, where it sits,
//            how see-through, its shadow, its canvas
//   audio    «Audio»   — a picture clip's sound
//   speed    «Speed»   — speed, curve, freeze, reverse
//   color    «Color»   — the colour correction (a clip's own, or the layer's); where there is a picture to balance
//                        (a video, a photo, a compound clip, an adjustment layer) AI colour correction; colour match
//   effects  «Effects» — everything put ON the picture, in named groups (EFFECTS_GROUPS below)
//
// «Effects», each in the group that says what it does. Lipsync is a generator, not a setting of a clip: it has no row
// here at all (its window: the left panel's AI, ⌥L, the clip's menu, ⌘K).
//
// Inside a tab the groups stand in ONE order everywhere, each under its caption, and the thing a group holds is added
// on that caption's own row («+» of «Applied effects», «+» of «Audio effects»). One section lies open in a tab (the
// first: Transform, Volume, Speed, Colour); the rest are rows that open on a click, and what the user opened stays
// open (inspector-ui.tsx keeps it).
import type { ElementKind } from "./registry";

export type BlockId = "main" | "audio" | "speed" | "color" | "effects";

/** The tabs, in the order they stand. */
export const BLOCK_ORDER: readonly BlockId[] = ["main", "audio", "speed", "color", "effects"];

/**
 * The named groups of a tab's rows. «Effects»: what is applied, how it moves, what part of it shows, how good the
 * picture is, the face. The sound: its effects, then the tools that take a voice and the music apart.
 */
export type GroupId = "applied" | "motion" | "cutout" | "quality" | "face" | "other" | "audiofx" | "voice";

/** A group's caption (English; translated where drawn). The groups of «Effects» in the order they stand. */
export const GROUP_TITLE: Record<GroupId, string> = {
	applied: "Applied effects",
	motion: "Motion",
	cutout: "Cutout",
	quality: "Quality",
	face: "Face",
	other: "Other",
	audiofx: "Audio effects",
	voice: "Voice and music",
};

/** The groups of the «Effects» tab, top to bottom. */
export const EFFECTS_GROUPS: readonly GroupId[] = ["applied", "motion", "cutout", "quality", "face", "other"];

export type Place = {
	block: BlockId;
	rank: number;
	folded?: boolean;
	/** The captioned group of its tab the row belongs to (none: the tab's own first rows). */
	group?: GroupId;
	/** The section keeps state of its own per clip (a picked face, a tick, a drawn mark): it is built again for each clip. */
	fresh?: boolean;
};

/**
 * Sections whose tool runs on the Mac app's own models and helpers (on-device AI, the motion and voice helpers). The
 * browser edition has no place to run them yet, so its inspector does not list them — no dead ends there; each comes
 * back the day it works in a page (chroma key, masks, colour, effects, sound level and effects already do).
 */
const NEEDS_THE_APP: ReadonlySet<string> = new Set([
	"adjust.autoColor",
	"adjust.colorMatch",
	"cutout.remove",
	"motion.tracker",
	"text.tracking",
	"motion.follow",
	"motion.make-vertical",
	"audio.enhanceVoice",
	// the clean-up and the effects of a clip's sound are rendered by the app (/api/audio/fx): in a page they answered
	// «This works in the Gaziyav app for Mac.» (the sweep of 15.11)
	"audio.cleanup",
	"audio.effects",
	"audio.voiceChanger",
	"audio.separate",
	"audio.parts",
	"text.tts",
	"quality.picture",
	"cleanup",
	"retouch.face",
	"stabilize",
	"video.deflicker",
]);

/** Whether the browser edition's inspector shows this section. */
export const worksInABrowser = (sectionId: string): boolean => !NEEDS_THE_APP.has(sectionId.replace(/@[a-z]+$/, ""));

/** Where a section goes in the inspector of an element of this kind. */
export function placeOf(sectionId: string, kind: ElementKind): Place {
	// a sound section is registered twice (an audio clip's own, a video's sound): one place for both
	const id = sectionId.replace(/@[a-z]+$/, "");
	// a sound clip's sound IS the clip: its first tab; a picture clip's sound has the «Audio» tab
	const sound: BlockId = kind === "audio" ? "main" : "audio";
	switch (id) {
		// ---- the element itself: its words, its shape, its template; then where it sits
		case "subtitles.captions":
			return { block: "main", rank: 10 };
		case "text.content":
			return { block: "main", rank: 20 };
		case "text.design":
			return { block: "main", rank: 30 };
		case "text.style":
			return { block: "main", rank: 40 };
		case "text.highlight":
			return { block: "main", rank: 50, folded: true };
		case "captions.template":
			return { block: "main", rank: 60, folded: true };
		case "text.bubble":
			return { block: "main", rank: 70, folded: true };
		case "text.wordart":
			return { block: "main", rank: 80, folded: true };
		case "graphic":
		case "ai.fields":
			return { block: "main", rank: 10 };
		case "transform":
			// a text's or a shape's own words and look come first and lie open; its place is a row under them
			return kind === "text" || kind === "shape" || kind === "ai" ? { block: "main", rank: 100, folded: true } : { block: "main", rank: 100 };
		case "opacity":
			return { block: "main", rank: 110, folded: true };
		// a video's or a photo's crop: folded under Opacity (complete/crop-section.tsx) — put between Transform and
		// Opacity it pushed Opacity's head out of a short inspector once opened (timeline-keyframes on v75g1)
		case "crop":
			return { block: "main", rank: 120, folded: true };
		case "shadow":
			return { block: "main", rank: 150, folded: true };
		case "canvas":
			return { block: "main", rank: 160, folded: true };
		// a text read aloud: the last row of the text's own tab (it makes a sound from the words, it is no effect)
		case "text.tts":
			return { block: "main", rank: 170, folded: true, fresh: true };

		// ---- speed
		case "speed":
			return { block: "speed", rank: 100 };

		// ---- colour: the correction (with the clip's filter on top; a layer's own correction), then the two colour tools
		case "adjust.color":
		case "layer.color":
			return { block: "color", rank: 100 };
		case "adjust.autoColor":
			return { block: "color", rank: 200, folded: true };
		case "adjust.colorMatch":
			return { block: "color", rank: 210, folded: true };

		// ---- effects · what is applied (an effect layer IS its one effect: its settings, no caption over them)
		case "layer.effect":
			return { block: "effects", rank: 90 };
		case "effects":
			return { block: "effects", rank: 100, group: "applied" };

		// ---- effects · motion: how it comes and goes, what it follows, how the shot is held
		case "text.animation":
			return { block: "effects", rank: 200, group: "motion" };
		case "clip.animation":
			// an AI plate's In / Out lie open where a built-in plate's (a text's) do
			return kind === "ai" ? { block: "effects", rank: 200, group: "motion" } : { block: "effects", rank: 200, folded: true, group: "motion" };
		case "motion.tracker":
			return { block: "effects", rank: 210, folded: true, group: "motion" };
		case "text.tracking":
			return { block: "effects", rank: 215, folded: true, group: "motion" };
		case "motion.follow":
			return { block: "effects", rank: 220, folded: true, group: "motion" };
		case "stabilize":
			return { block: "effects", rank: 230, folded: true, group: "motion", fresh: true };
		case "motion.make-vertical":
			return { block: "effects", rank: 240, folded: true, group: "motion", fresh: true };

		// ---- effects · cutout: what part of the picture shows
		case "cutout.remove":
			return { block: "effects", rank: 300, folded: true, group: "cutout" };
		case "cutout.chroma":
			return { block: "effects", rank: 310, folded: true, group: "cutout" };
		case "masks":
			return { block: "effects", rank: 320, folded: true, group: "cutout" };
		case "cleanup":
			return { block: "effects", rank: 330, folded: true, group: "cutout", fresh: true };

		// ---- effects · quality: the picture made better — ONE tool (noise, detail, size; WISHES 98), then Remove flickers.
		// The old ids of the three rows it replaced land on the same place (saved layouts, old links).
		case "quality.picture":
		case "fix.enhance":
		case "ai.upscale":
		case "fix.denoise":
			return { block: "effects", rank: 400, folded: true, group: "quality", fresh: true };
		case "video.deflicker":
			return { block: "effects", rank: 430, folded: true, group: "quality", fresh: true };

		// ---- effects · face
		case "retouch.face":
			return { block: "effects", rank: 500, folded: true, group: "face", fresh: true };

		// ---- the sound: level and pan; its effects (the clean-up first, in the order they process the sound); then the
		// tools that take a voice and the music apart
		case "audio.volume":
			return { block: sound, rank: 200 };
		case "audio.pan":
			return { block: sound, rank: 210, folded: true };
		case "audio.effects":
			return { block: sound, rank: 215, group: "audiofx" };
		case "audio.cleanup":
			return { block: sound, rank: 220, folded: true, group: "audiofx" };
		case "audio.enhanceVoice":
			return { block: sound, rank: 225, folded: true, group: "audiofx" };
		case "audio.voiceChanger":
			return { block: sound, rank: 300, folded: true, group: "voice" };
		case "audio.separate":
			return { block: sound, rank: 310, folded: true, group: "voice" };
		case "audio.parts":
			return { block: sound, rank: 320, folded: true, group: "voice" };

		default:
			// a plug-in this table does not know yet: the last group of «Effects», so it is never lost
			return { block: "effects", rank: 900, folded: true, group: "other", fresh: true };
	}
}
