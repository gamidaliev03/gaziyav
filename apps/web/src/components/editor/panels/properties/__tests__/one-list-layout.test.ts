import { describe, expect, test } from "bun:test";
import { BLOCK_ORDER, EFFECTS_GROUPS, GROUP_TITLE, type GroupId, placeOf, worksInABrowser } from "../layout-places";
import type { ElementKind } from "../registry";

// The inspector's tabs (properties/layout-places.ts — the owner, 14.11: tabs by sphere; 27.11: one system for every
// kind of element, no «AI» tab, its tools in «Effects» under named groups, lipsync out of the inspector, no Transition
// section on a layer). Every section has its tab and its group; a section nobody placed is never lost.
const KINDS: ElementKind[] = ["video", "image", "sticker", "shape", "ai", "text", "audio", "effect"];

describe("the inspector's tabs", () => {
	test("five tabs in one order, and none is «tools» / AI", () => {
		expect([...BLOCK_ORDER]).toEqual(["main", "audio", "speed", "color", "effects"]);
	});
	test("no section of any kind of element is placed outside the five tabs", () => {
		const ids = [
			"transform@basic", "opacity@basic", "shadow@basic", "canvas", "graphic", "ai.fields", "text.content", "text.style", "text.tts", "speed", "adjust.color", "adjust.autoColor",
			"adjust.colorMatch", "layer.color", "layer.effect", "effects", "clip.animation", "text.animation", "masks", "cutout.remove", "cutout.chroma", "cleanup", "quality.picture", "fix.enhance", "ai.upscale",
			"fix.denoise", "video.deflicker", "retouch.face", "stabilize", "motion.tracker", "text.tracking", "motion.follow", "motion.make-vertical", "audio.volume@audio",
			"audio.parts@basic", "studio.lipsync", "layer.transition", "some.plugin",
		];
		for (const kind of KINDS) for (const id of ids) expect(BLOCK_ORDER).toContain(placeOf(id, kind).block);
	});
	test("a video: where it sits in «Video», its sound in «Audio», speed, colour and effects each in their tab", () => {
		for (const id of ["transform@basic", "opacity@basic", "shadow", "canvas"]) expect(placeOf(id, "video").block).toBe("main");
		for (const id of ["audio.volume@audio", "audio.pan@audio", "audio.cleanup@audio", "audio.effects@audio", "audio.voiceChanger", "audio.separate"]) expect(placeOf(id, "video").block).toBe("audio");
		expect(placeOf("speed", "video").block).toBe("speed");
		for (const id of ["adjust.color", "adjust.autoColor", "adjust.colorMatch"]) expect(placeOf(id, "video").block).toBe("color");
		for (const id of ["effects", "clip.animation", "masks", "cutout.remove", "cutout.chroma", "motion.tracker", "motion.follow"]) expect(placeOf(id, "video").block).toBe("effects");
	});
	test("what was the «AI» tab is in «Effects», every tool in a named group", () => {
		const groups: Record<string, GroupId> = {
			"quality.picture": "quality",
			// the three rows Picture quality replaced (WISHES 98): their old ids still land on its place
			"ai.upscale": "quality",
			"fix.enhance": "quality",
			"fix.denoise": "quality",
			cleanup: "cutout",
			"retouch.face": "face",
			stabilize: "motion",
			"video.deflicker": "quality",
			"motion.make-vertical": "motion",
		};
		for (const [id, group] of Object.entries(groups)) {
			const place = placeOf(id, "video");
			expect(place.block).toBe("effects");
			expect(place.group).toBe(group);
			expect(place.folded).toBe(true);
		}
	});
	test("the groups of «Effects» stand in one order: applied, motion, cutout, quality, face, other", () => {
		expect([...EFFECTS_GROUPS]).toEqual(["applied", "motion", "cutout", "quality", "face", "other"]);
		const rows: Array<[GroupId, string[]]> = [
			["applied", ["effects"]],
			["motion", ["clip.animation", "motion.tracker", "text.tracking", "motion.follow", "stabilize", "motion.make-vertical"]],
			["cutout", ["cutout.remove", "cutout.chroma", "masks", "cleanup"]],
			["quality", ["quality.picture", "video.deflicker"]],
			["face", ["retouch.face"]],
			["other", ["some.plugin"]],
		];
		const ranks: number[] = [];
		for (const [group, ids] of rows) {
			for (const id of ids) {
				const place = placeOf(id, "video");
				expect(place.group).toBe(group);
				ranks.push(place.rank);
			}
		}
		// in the table's order, top to bottom: no row of a later group above a row of an earlier one
		expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
		expect(new Set(ranks).size).toBe(ranks.length);
		for (const group of EFFECTS_GROUPS) expect(GROUP_TITLE[group].length).toBeGreaterThan(0);
	});
	test("the same groups for every kind: a photo's, a sticker's, a text's rows keep the video's order", () => {
		for (const kind of KINDS) {
			expect(placeOf("effects", kind).group).toBe("applied");
			expect(placeOf("clip.animation", kind).group).toBe("motion");
			expect(placeOf("text.animation", kind).group).toBe("motion");
			expect(placeOf("masks", kind).group).toBe("cutout");
			expect(placeOf("effects", kind).rank).toBeLessThan(placeOf("clip.animation", kind).rank);
			expect(placeOf("clip.animation", kind).rank).toBeLessThan(placeOf("masks", kind).rank);
		}
	});
	test("one section lies open in a tab: Transform, Volume, Speed, Colour; the rest are rows", () => {
		expect(placeOf("transform@basic", "video").folded).toBeFalsy();
		expect(placeOf("opacity@basic", "video").folded).toBe(true);
		expect(placeOf("audio.volume@audio", "video").folded).toBeFalsy();
		expect(placeOf("audio.pan@audio", "video").folded).toBe(true);
		expect(placeOf("speed", "video").folded).toBeFalsy();
		expect(placeOf("adjust.color", "video").folded).toBeFalsy();
		expect(placeOf("adjust.autoColor", "video").folded).toBe(true);
		expect(placeOf("effects", "video").folded).toBeFalsy();
		expect(placeOf("masks", "video").folded).toBe(true);
		expect(placeOf("clip.animation", "video").folded).toBe(true);
	});
	test("lipsync has no place of its own in the inspector (a generator, not a setting of a clip)", () => {
		// nothing registers it any more; if a build still did, it would be an unknown plug-in — never a first row, never a tab
		expect(placeOf("studio.lipsync", "video")).toEqual(placeOf("some.plugin", "video"));
		expect(placeOf("studio.lipsync", "audio")).toEqual(placeOf("some.plugin", "audio"));
	});
	test("a layer has the same tabs a clip has: an adjustment layer «Color», an effect layer «Effects»; no Transition place", () => {
		expect(placeOf("layer.color", "effect")).toEqual(placeOf("adjust.color", "video"));
		expect(placeOf("adjust.autoColor", "effect").block).toBe("color");
		expect(placeOf("adjust.autoColor", "effect").rank).toBeGreaterThan(placeOf("layer.color", "effect").rank);
		expect(placeOf("layer.effect", "effect").block).toBe("effects");
		expect(placeOf("layer.effect", "effect").folded).toBeFalsy();
		// the layer's transition is no section: the table knows no such id
		expect(placeOf("layer.transition", "effect")).toEqual(placeOf("some.plugin", "effect"));
	});
	test("an AI plate's In / Out lie open in «Effects», where a text plate's do", () => {
		const ai = placeOf("clip.animation", "ai");
		const text = placeOf("text.animation", "text");
		expect(ai.block).toBe(text.block);
		expect(ai.folded).toBeFalsy();
		expect(text.folded).toBeFalsy();
		expect(ai.rank).toBe(text.rank);
		expect(ai.group).toBe(text.group);
	});
	test("a sound clip's sound is its own first tab; the sound's effects and voice tools are groups of it", () => {
		expect(placeOf("audio.volume@basic", "audio").block).toBe("main");
		expect(placeOf("speed", "audio").block).toBe("speed");
		expect(placeOf("audio.volume@basic", "audio").group).toBeUndefined();
		for (const id of ["audio.cleanup@basic", "audio.enhanceVoice@basic", "audio.effects@basic"]) expect(placeOf(id, "audio").group).toBe("audiofx");
		for (const id of ["audio.voiceChanger@basic", "audio.separate@basic", "audio.parts@basic"]) expect(placeOf(id, "audio").group).toBe("voice");
		expect(placeOf("audio.effects@audio", "video").rank).toBeLessThan(placeOf("audio.voiceChanger@audio", "video").rank);
	});
	test("a text: its words, font and look first; where it sits is a row under them; reading it aloud is its last row; its animation in «Effects»", () => {
		const order = ["text.content", "text.style", "transform@basic", "opacity@basic", "text.tts"].map((id) => placeOf(id, "text"));
		expect(order.every((place) => place.block === "main")).toBe(true);
		expect(order.map((place) => place.rank)).toEqual([...order.map((place) => place.rank)].sort((a, b) => a - b));
		expect(placeOf("transform@basic", "text").folded).toBe(true);
		expect(placeOf("text.tts", "text").folded).toBe(true);
		expect(placeOf("text.animation", "text").block).toBe("effects");
		expect(placeOf("adjust.color", "text").block).toBe("color");
	});
	test("a tool that keeps state per clip is built again for each clip; a plain row is reused", () => {
		for (const id of ["retouch.face", "cleanup", "quality.picture", "ai.upscale", "fix.enhance", "stabilize", "text.tts"]) expect(placeOf(id, "video").fresh).toBe(true);
		for (const id of ["masks", "effects", "transform@basic", "adjust.color", "speed"]) expect(placeOf(id, "video").fresh).toBeFalsy();
	});
	test("a section nobody placed lands in «Effects» → «Other», folded", () => {
		expect(placeOf("some.plugin", "video")).toEqual({ block: "effects", rank: 900, folded: true, group: "other", fresh: true });
	});
});

describe("Picture quality (WISHES 98)", () => {
	test("one row stands where Enhance picture, Upscale and Reduce noise stood, before Remove flickers; photos have it too", () => {
		const q = placeOf("quality.picture", "video");
		expect(q).toEqual({ block: "effects", rank: 400, folded: true, group: "quality", fresh: true });
		expect(placeOf("quality.picture", "image")).toEqual(q);
		expect(q.rank).toBeLessThan(placeOf("video.deflicker", "video").rank);
		for (const old of ["fix.enhance", "ai.upscale", "fix.denoise"]) expect(placeOf(old, "video")).toEqual(q);
	});
	test("it needs the Mac app (the helper runs on this Mac)", () => {
		expect(worksInABrowser("quality.picture")).toBe(true);
		expect(worksInABrowser("cutout.remove")).toBe(true);
		expect(worksInABrowser("retouch.face")).toBe(false);
	});
});
