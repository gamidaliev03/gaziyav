// «Did the sound change?» — the key the whole-timeline measure is checked against (sound/measure.ts mixKey).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SceneTracks } from "@/timeline/types";
import { busOf, MASTER_STRIP, newInsert, REVERB_BUS, withBus, withInsert, withInsertParams, withSend, withTrackMix } from "../console/model";
import { withMaster } from "../master";
import { setSoloScope, withSoloToggled } from "../solo";

beforeEach(() => setSoloScope(null));
afterEach(() => setSoloScope(null));

// (measure.ts reaches the editor's engine through the export's mixer: bun needs the wasm handed to it first)
await installOpenCutWasm();
const { mixKey } = await import("../measure");

const clip = (id: string, type: "audio" | "video" = "audio", params: Record<string, unknown> = {}) => ({ id, type, mediaId: `m-${id}`, startTime: 0, duration: 100, trimStart: 0, trimEnd: 0, params });
const tracksOf = () =>
	({
		overlay: [{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [] }],
		main: { id: "main", name: "Main", type: "video", muted: false, hidden: false, elements: [clip("v1", "video")] },
		audio: [
			{ id: "voice", name: "Voice", type: "audio", muted: false, elements: [clip("a1"), clip("a2")] },
			{ id: "music", name: "Music", type: "audio", muted: false, elements: [clip("m1")] },
		],
	}) as unknown as SceneTracks;

describe("mixKey and the mixer", () => {
	test("a timeline that never met the mixer keeps the key it always had", () => {
		// the key as it was made on the morning of 27.11 (before the mixer), for tracks nothing silences
		const before = (tracks: SceneTracks): string => {
			const parts: unknown[] = [];
			for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
				if (track.type !== "audio" && track.type !== "video") continue;
				if (track.muted) continue;
				for (const element of track.elements as unknown as Array<Record<string, unknown>>) {
					if (element.type !== "audio" && element.type !== "video") continue;
					const params: Record<string, unknown> = {};
					for (const [name, value] of Object.entries((element.params ?? {}) as Record<string, unknown>)) if (/^(volume|pan|muted|fadeIn|fadeOut|duckUnderVoice|voiceRole|fx\..*)$/.test(name)) params[name] = value;
					if (params.muted === true) continue;
					const animations = (element.animations ?? {}) as Record<string, unknown>;
					parts.push([element.type, element.mediaId, element.startTime, element.duration, element.trimStart, element.trimEnd, element.type === "video" ? element.isSourceAudioEnabled !== false : true, element.retime ?? null, params, animations.volume ?? null, animations.pan ?? null]);
				}
			}
			const text = JSON.stringify(parts);
			let a = 0x811c9dc5;
			let b = 0x1000193;
			for (let i = 0; i < text.length; i++) {
				a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
				b = Math.imul(b + text.charCodeAt(i), 0x5bd1e995) ^ (b >>> 13);
			}
			return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}:${text.length}`;
		};
		const plain = tracksOf();
		expect(mixKey(plain)).toBe(before(plain));
		const quiet = tracksOf();
		(quiet.audio[0].elements[0] as unknown as { params: Record<string, unknown> }).params = { volume: -6, pan: 20, "fx.compressor": true };
		(quiet.audio[1] as { muted: boolean }).muted = true;
		expect(mixKey(quiet)).toBe(before(quiet));
		expect(mixKey(quiet)).not.toBe(mixKey(plain));
		// with a master that is only a fader and a limiter too
		expect(mixKey(withMaster(plain, { gainDb: 3, ceilingDb: -1 }))).toBe(before(plain));
		// and a name is not heard
		const renamed = tracksOf();
		(renamed.audio[0] as { name: string }).name = "Narrator";
		expect(mixKey(renamed)).toBe(mixKey(plain));
	});

	test("a strip's fader, balance, an insert, its setting, a send and a used bus change it", () => {
		const t = tracksOf();
		const seen = new Set([mixKey(t)]);
		const once = (what: string, tracks: SceneTracks) => {
			const key = mixKey(tracks);
			expect(seen.has(key), what).toBe(false);
			seen.add(key);
			return tracks;
		};
		once("fader", withTrackMix(t, "voice", { gainDb: -3 }));
		once("balance", withTrackMix(t, "voice", { pan: 25 }));
		const eq = once("insert", withInsert(t, "voice", newInsert(t, "eq")!));
		once("setting", withInsertParams(eq, "voice", "eq-1", { "b3.gain": 4 }));
		const sent = once("send", withSend(t, "voice", REVERB_BUS, { db: -12 }));
		once("send level", withSend(sent, "voice", REVERB_BUS, { db: -6 }));
		once("bus", withBus(sent, { ...busOf(sent, REVERB_BUS)!, gainDb: -3 }));
		once("main track's strip", withTrackMix(t, "main", { gainDb: -3 }));
	});

	test("the master's inserts change it; its fader and limiter do not (they are compared by themselves)", () => {
		const t = tracksOf();
		const base = mixKey(t);
		expect(mixKey(withMaster(t, { gainDb: -2, ceilingDb: -1 }))).toBe(base);
		const chained = withInsert(t, MASTER_STRIP, newInsert(t, "compressor")!);
		expect(mixKey(chained)).not.toBe(base);
		expect(mixKey(withInsertParams(chained, MASTER_STRIP, "compressor-1", { ratio: 8 }))).not.toBe(mixKey(chained));
		expect(mixKey(withMaster(chained, { gainDb: 4 }))).toBe(mixKey(chained));
	});

	test("a clip moved onto a strip that does something is another mix", () => {
		const t = withTrackMix(tracksOf(), "voice", { gainDb: -6 });
		const moved = {
			...t,
			audio: [
				{ ...t.audio[0], elements: [t.audio[0].elements[0]] },
				{ ...t.audio[1], elements: [...t.audio[1].elements, t.audio[0].elements[1]] },
			],
		} as SceneTracks;
		expect(mixKey(moved)).not.toBe(mixKey(t));
	});

	test("the strip of a track that is not heard (muted, or silenced by a solo) is not part of it", () => {
		const muted = tracksOf();
		(muted.audio[1] as { muted: boolean }).muted = true;
		expect(mixKey(withTrackMix(muted, "music", { gainDb: 6 }))).toBe(mixKey(muted));
		const solo = withSoloToggled(tracksOf(), "voice");
		expect(mixKey(withTrackMix(solo, "music", { gainDb: 6 }))).toBe(mixKey(solo));
		expect(mixKey(withTrackMix(solo, "voice", { gainDb: 6 }))).not.toBe(mixKey(solo));
	});
});
