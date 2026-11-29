import { describe, expect, test } from "bun:test";
import type { SceneTracks, TimelineElement } from "@/timeline";
import {
	ExtendPlaceCommand,
	extendPoint,
	extensionHead,
	pushPlace,
	topPlace,
} from "../place";

const S = 1000; // ticks per second in these tests
const FRAME = S / 25;

const clip = (
	id: string,
	start: number,
	duration: number,
	mediaId = `m-${id}`,
): TimelineElement =>
	({
		id,
		type: "video",
		mediaId,
		name: id,
		startTime: start * S,
		duration: duration * S,
		trimStart: 0,
		trimEnd: 0,
		sourceDuration: 60 * S,
		isSourceAudioEnabled: true,
		hidden: false,
		params: {},
	}) as unknown as TimelineElement;
const sound = (
	id: string,
	start: number,
	duration: number,
	mediaId: string,
): TimelineElement =>
	({
		id,
		type: "audio",
		mediaId,
		name: id,
		startTime: start * S,
		duration: duration * S,
		trimStart: 0,
		trimEnd: 0,
		sourceDuration: 60 * S,
		params: {},
	}) as unknown as TimelineElement;
const track = (
	id: string,
	type: string,
	elements: TimelineElement[],
	extra: Record<string, unknown> = {},
) => ({ id, name: id, type, elements, hidden: false, muted: false, ...extra });

function scene(): SceneTracks {
	return {
		main: track("main", "video", [clip("A", 0, 4), clip("B", 4, 4)]),
		overlay: [
			track("ov1", "video", [clip("O", 6, 2)]),
			track("titles", "text", [
				{ ...clip("T", 5, 2), type: "text" } as TimelineElement,
			]),
		],
		audio: [
			track("music", "audio", [
				sound("M", 0, 10, "song"),
				sound("late", 6, 1, "fx"),
			]),
		],
	} as unknown as SceneTracks;
}

const piece = (len: number) =>
	({ ...clip("NEW", 0, len, "gen"), id: "NEW" }) as TimelineElement;
const startOf = (t: SceneTracks, id: string) => {
	for (const tr of [t.main, ...t.overlay, ...t.audio]) {
		const e = (tr.elements as TimelineElement[]).find((x) => x.id === id);
		if (e) return (e.startTime as number) / S;
	}
	return null;
};

/** A cut like the timeline's Split (left keeps its id, the right half gets «<id>-R»). */
function cutAt(
	t: SceneTracks,
	ref: { trackId: string; elementId: string },
	at: number,
): SceneTracks {
	const cutTrack = <T extends { id: string; elements: TimelineElement[] }>(
		tr: T,
	): T =>
		tr.id !== ref.trackId
			? tr
			: ({
					...tr,
					elements: tr.elements.flatMap((e) => {
						if (e.id !== ref.elementId) return [e];
						const s = e.startTime as number;
						return [
							{ ...e, duration: at - s },
							{
								...e,
								id: `${e.id}-R`,
								startTime: at,
								duration: (e.duration as number) - (at - s),
							},
						] as TimelineElement[];
					}),
				} as T);
	return {
		...t,
		main: cutTrack(t.main as never),
		overlay: t.overlay.map((x) => cutTrack(x as never)),
	} as SceneTracks;
}

function io(start: SceneTracks) {
	let now = start;
	return {
		get: () => now,
		set: (t: SceneTracks) => {
			now = t;
		},
		split: (ref: { trackId: string; elementId: string }, at: number) => {
			now = cutAt(now, ref, at);
		},
	};
}

describe("extend: the point", () => {
	test("the playhead inside the clip: there, and the clip is cut there", () => {
		expect(
			extendPoint({ start: 0, duration: 4 * S, playhead: 2 * S, frame: FRAME }),
		).toEqual({ at: 2 * S, cut: true, frameAt: 2 * S });
	});
	test("on the clip's last frame: from its end, nothing cut, the last frame sent", () => {
		expect(
			extendPoint({
				start: 0,
				duration: 4 * S,
				playhead: 4 * S - FRAME,
				frame: FRAME,
			}),
		).toEqual({ at: 4 * S, cut: false, frameAt: 4 * S - FRAME });
	});
	test("off the clip: from its end", () => {
		expect(
			extendPoint({
				start: 4 * S,
				duration: 4 * S,
				playhead: 1 * S,
				frame: FRAME,
			}),
		).toEqual({ at: 8 * S, cut: false, frameAt: 8 * S - FRAME });
	});
});

describe("extend: push the next clips", () => {
	test("on the main track at the playhead: the piece after the cut, everything after moves by its length", () => {
		const t = io(scene());
		const cmd = new ExtendPlaceCommand(t, {
			ref: { trackId: "main", elementId: "A" },
			join: "push",
			at: 2 * S,
			cut: true,
			piece: piece(3),
			newTrackId: "x",
		});
		cmd.execute();
		const now = t.get();
		expect(
			now.main.elements.map((e) => [
				e.id,
				(e.startTime as number) / S,
				(e.duration as number) / S,
			]),
		).toEqual([
			["A", 0, 2],
			["NEW", 2, 3],
			["A-R", 5, 2],
			["B", 7, 4],
		]);
		// other tracks: what starts after the point moves, what spans it stays
		expect(startOf(now, "O")).toBe(9);
		expect(startOf(now, "T")).toBe(8);
		expect(startOf(now, "late")).toBe(9);
		expect(startOf(now, "M")).toBe(0);
	});
	test("at the last frame: nothing is cut, the piece goes after the clip", () => {
		const t = io(scene());
		new ExtendPlaceCommand(t, {
			ref: { trackId: "main", elementId: "A" },
			join: "push",
			at: 4 * S,
			cut: false,
			piece: piece(2),
			newTrackId: "x",
		}).execute();
		expect(
			t.get().main.elements.map((e) => [e.id, (e.startTime as number) / S]),
		).toEqual([
			["A", 0],
			["NEW", 4],
			["B", 6],
		]);
		expect(
			Number(t.get().main.elements.find((e) => e.id === "A")?.duration),
		).toBe(4 * S);
	});
	test("on an upper track: only that track moves, and the clip's own sound tail", () => {
		const base = scene();
		base.audio.push(
			track("voice", "audio", [sound("Vt", 7, 1, "m-O")]) as never,
		);
		const moved = pushPlace(base, {
			trackId: "ov1",
			at: 7 * S,
			piece: piece(2),
			mediaId: "m-O",
		});
		expect(startOf(moved, "B")).toBe(4);
		expect(startOf(moved, "late")).toBe(6);
		expect(startOf(moved, "Vt")).toBe(9);
		expect(startOf(moved, "NEW")).toBe(7);
	});
	test("one undo puts everything back, redo again", () => {
		const first = scene();
		const t = io(first);
		const cmd = new ExtendPlaceCommand(t, {
			ref: { trackId: "main", elementId: "A" },
			join: "push",
			at: 2 * S,
			cut: true,
			piece: piece(3),
			newTrackId: "x",
		});
		cmd.execute();
		const after = t.get();
		cmd.undo();
		expect(t.get()).toBe(first);
		cmd.redo();
		expect(t.get()).toBe(after);
	});
});

describe("extend: lay on top", () => {
	test("the track above is free there: the piece lies on it, nothing moves", () => {
		const base = scene();
		const out = topPlace(base, {
			trackId: "main",
			at: 2 * S,
			piece: piece(3),
			newTrackId: "new",
		});
		// the track right above the main one is the last overlay («titles» is text: a new video track is made there)
		expect(out.trackId).toBe("new");
		expect(out.tracks.overlay.map((x) => x.id)).toEqual([
			"ov1",
			"titles",
			"new",
		]);
		expect(startOf(out.tracks, "B")).toBe(4);
		expect(startOf(out.tracks, "NEW")).toBe(2);
	});
	test("a free video track above is used", () => {
		const base = scene();
		base.overlay = [
			base.overlay[1],
			track("free", "video", []) as never,
		] as SceneTracks["overlay"];
		const out = topPlace(base, {
			trackId: "main",
			at: 1 * S,
			piece: piece(2),
			newTrackId: "new",
		});
		expect(out.trackId).toBe("free");
		expect(out.tracks.overlay.length).toBe(2);
	});
	test("taken above: a new track right above the clip's track, not on top of everything", () => {
		const base = scene();
		base.overlay = [
			track("top", "video", []),
			track("ov1", "video", [clip("O", 6, 2)]),
			track("mid", "video", [clip("Q", 6, 4)]),
		] as SceneTracks["overlay"];
		const out = topPlace(base, {
			trackId: "mid",
			at: 7 * S,
			piece: piece(2),
			newTrackId: "new",
		});
		expect(out.tracks.overlay.map((x) => x.id)).toEqual([
			"top",
			"ov1",
			"new",
			"mid",
		]);
		expect(out.trackId).toBe("new");
	});
	test("the command: nothing moves, one undo removes it", () => {
		const first = scene();
		const t = io(first);
		const cmd = new ExtendPlaceCommand(t, {
			ref: { trackId: "main", elementId: "A" },
			join: "top",
			at: 2 * S,
			cut: true,
			piece: piece(3),
			newTrackId: "new",
		});
		cmd.execute();
		expect(t.get().main).toBe(first.main);
		expect(
			Number(t.get().main.elements.find((e) => e.id === "A")?.duration),
		).toBe(4 * S);
		cmd.undo();
		expect(t.get()).toBe(first);
	});
});

describe("extend: a merged result", () => {
	test("a result as long as the tail + the asked length starts after the tail", () => {
		expect(
			extensionHead({ resultSeconds: 10, askedSeconds: 5, tailSeconds: 5 }),
		).toBe(5);
	});
	test("a result of the asked length is taken whole", () => {
		expect(
			extensionHead({ resultSeconds: 5.04, askedSeconds: 5, tailSeconds: 5 }),
		).toBe(0);
		expect(
			extensionHead({ resultSeconds: 5, askedSeconds: 5, tailSeconds: 0 }),
		).toBe(0);
	});
});
