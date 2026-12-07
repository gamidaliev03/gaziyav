// The export's sound with the mixer (media/audio.ts createTimelineAudioBuffer → sound/engine/offline.ts): a timeline
// without mixer state is mixed bit for bit as before; with it, strips, sends, buses and master inserts follow the
// rules of sound/console/model.ts, window by window, with their delays compensated.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ConsoleSource } from "@/sound/engine/offline";
import { setSoloScope } from "@/sound/solo";
import type { SceneTracks } from "@/timeline/types";
import { audioTrack, clip, fakeContext, hashChannels, plainTimeline, sound, TICKS, timeline } from "./console-fixture";

// The editor's solo scope (sound/solo.ts) is a module-level global: every editor opens one (core/index.ts), and a test
// file that opened an editor leaves it set for the whole process. Then the mix silences the EDITOR's timeline instead
// of the one under test — the solo check below only passed or failed depending on which files ran before this one.
// The scope belongs to a live editor, not to the mix: it is cleared here (the same reset sound/__tests__/mix-key.test.ts
// makes), so the check is the same in any order of the files.
beforeEach(() => setSoloScope(null));
afterEach(() => setSoloScope(null));

// the mix reaches the timeline's wasm module: it is instantiated by hand before anything that imports it is loaded
await installOpenCutWasm();
const { createTimelineAudioBuffer } = await import("@/media/audio");
const { newInsert, withInsert, withSend, withTrackMix, MASTER_STRIP, REVERB_BUS } = await import("@/sound/console/model");
const { resolveParams } = await import("@/sound/console/registry");
const { chainCore } = await import("@/sound/dsp/chain");
const { core } = await import("@/sound/dsp/offline");
const { renderConsoleMix } = await import("@/sound/engine/offline");

async function mixOf(tracks: SceneTracks, seconds: number, stage: "mix" | "master" = "master"): Promise<[Float32Array, Float32Array]> {
	const buffer = await createTimelineAudioBuffer({ tracks, mediaAssets: [], duration: Math.round(seconds * TICKS), audioContext: fakeContext(), stage });
	if (!buffer) throw new Error("no sound");
	return [buffer.getChannelData(0), buffer.getChannelData(1)];
}

describe("a timeline without mixer state", () => {
	test("exports the same samples as the build before the mixer (fingerprints taken from the untouched code)", async () => {
		// recorded on 28.11 from the tree before the mixer engine (snap-1127/web-src/media/audio.ts), same fixture
		expect(hashChannels(await mixOf(plainTimeline().tracks, plainTimeline().seconds, "mix"))).toBe("e342329e");
		expect(hashChannels(await mixOf(plainTimeline().tracks, plainTimeline().seconds, "master"))).toBe("e342329e");
		const { tracks, seconds } = plainTimeline();
		const mastered = { ...tracks, main: { ...tracks.main, master: { gainDb: 6, ceilingDb: -1 } } } as SceneTracks;
		expect(hashChannels(await mixOf(mastered, seconds))).toBe("7c3c81cd");
	});
});

describe("a timeline with mixer state", () => {
	test("a strip at 0 dB with an empty chain sounds as it did without the mixer", async () => {
		const { tracks, seconds } = plainTimeline();
		const before = await mixOf(tracks, seconds);
		// a send at the bottom of its range and a centred balance: mixer state, nothing heard of it
		const t = withSend(tracks, "a1", REVERB_BUS, { db: -60 });
		const after = await mixOf(t, seconds);
		let worst = 0;
		for (let c = 0; c < 2; c++) for (let i = 0; i < before[c].length; i++) worst = Math.max(worst, Math.abs(before[c][i] - after[c][i]));
		expect(worst).toBeLessThan(1e-6);
	});

	test("the fader, the balance and a chain change exactly that strip", async () => {
		const { tracks, seconds } = plainTimeline();
		const only = (id: string, t: SceneTracks) => ({ ...t, audio: t.audio.map((track) => (track.id === id ? track : { ...track, muted: true })) }) as SceneTracks;
		const dry = await mixOf(only("a1", tracks), seconds);
		const down = await mixOf(only("a1", withTrackMix(tracks, "a1", { gainDb: -6 })), seconds);
		const g = 10 ** (-6 / 20);
		for (let i = 0; i < dry[0].length; i += 37) expect(down[0][i]).toBeCloseTo(dry[0][i] * g, 6);
		const left = await mixOf(only("a1", withTrackMix(tracks, "a1", { pan: -100 })), seconds);
		for (let i = 0; i < dry[0].length; i += 37) expect(left[1][i]).toBeCloseTo(0, 7);
		// an EQ cut on a1 leaves a2 and a3 as they were
		const t = withInsert(tracks, "a1", newInsert(tracks, "eq", { "b3.on": 1, "b3.freq": 180, "b3.gain": -12 })!);
		const cut = await mixOf(t, seconds);
		const others = await mixOf({ ...tracks, audio: tracks.audio.map((track) => (track.id === "a1" ? { ...track, muted: true } : track)) } as SceneTracks, seconds);
		const onlyCut = await mixOf(only("a1", t), seconds);
		let worst = 0;
		for (let c = 0; c < 2; c++) for (let i = 0; i < cut[c].length; i++) worst = Math.max(worst, Math.abs(cut[c][i] - (others[c][i] + onlyCut[c][i])));
		expect(worst).toBeLessThan(1e-6);
	});

	test("the window's size does not change a sample: 1 s and 30 s windows give the same mix", async () => {
		const voice = sound(4, 11, { freq: 200 });
		const music = sound(4, 12, { freq: 330 });
		let t = timeline([audioTrack("v", [clip(voice, 0.2, 3.5)]), audioTrack("m", [clip(music, 0, 4)])]);
		t = withInsert(t, "v", newInsert(t, "compressor", { threshold: -30, lookahead: 4 })!);
		t = withInsert(t, "v", newInsert(t, "eq", { "b1.on": 1 })!);
		t = withSend(t, "v", REVERB_BUS, { db: -6 });
		t = withInsert(t, "m", newInsert(t, "width", { width: 150 })!);
		t = withInsert(t, MASTER_STRIP, newInsert(t, "limiter", { gain: 3 })!);
		const sources = (tracks: SceneTracks): ConsoleSource[] =>
			tracks.audio.flatMap((track) =>
				track.elements.map((element) => {
					const buffer = (element as unknown as { buffer: { getChannelData(c: number): Float32Array } }).buffer;
					const start = Math.round((element.startTime / TICKS) * 48000);
					const length = Math.round((element.duration / TICKS) * 48000);
					return {
						stripId: track.id,
						start,
						end: start + length,
						mix: (left: Float32Array, right: Float32Array, from: number, to: number) => {
							for (let n = Math.max(from, start); n < Math.min(to, start + length); n++) {
								left[n - from] += buffer.getChannelData(0)[n - start];
								right[n - from] += buffer.getChannelData(1)[n - start];
							}
						},
					};
				}),
			);
		const run = async (windowSeconds: number) => {
			const out: [Float32Array, Float32Array] = [new Float32Array(48000 * 4), new Float32Array(48000 * 4)];
			const { latency } = await renderConsoleMix({ tracks: t, sources: sources(t), output: out, sampleRate: 48000, windowSeconds });
			return { out, latency };
		};
		const a = await run(1);
		const b = await run(30);
		expect(a.latency).toBe(b.latency);
		expect(a.latency).toBeGreaterThan(0);
		expect(a.out[0]).toEqual(b.out[0]);
		expect(a.out[1]).toEqual(b.out[1]);
		// and the export path gives the same (its clips are mixed by media/audio.ts into the same windows)
		const exported = await mixOf(t, 4, "mix");
		let worst = 0;
		for (let c = 0; c < 2; c++) for (let i = 0; i < exported[c].length; i++) worst = Math.max(worst, Math.abs(exported[c][i] - b.out[c][i]));
		expect(worst).toBeLessThan(1e-6);
	});

	test("delay compensation: two equal clips, one strip with a look-ahead limiter, sum to exactly twice one of them", async () => {
		const x = sound(2, 21, { freq: 150, amp: 0.1 });
		let t = timeline([audioTrack("a", [clip(x, 0.1, 1.8)]), audioTrack("b", [clip(x, 0.1, 1.8)])]);
		const plain = await mixOf(timeline([audioTrack("a", [clip(x, 0.1, 1.8)])]), 2, "mix");
		t = withInsert(t, "a", newInsert(t, "limiter")!);
		const both = await mixOf(t, 2, "mix");
		for (let c = 0; c < 2; c++) for (let i = 0; i < plain[c].length; i++) expect(both[c][i]).toBe(plain[c][i] * 2);
	});

	test("a send to the reverb bus leaves the dry path as it was and adds the bus's wet sound", async () => {
		const x = sound(2, 31, { freq: 300, amp: 0.1 });
		const base = timeline([audioTrack("a", [clip(x, 0, 1)])]);
		const dry = await mixOf(base, 2, "mix");
		// a send before the fader: the fader at its bottom leaves the bus's sound alone
		const sent = await mixOf(withSend(base, "a", REVERB_BUS, { db: -6, pre: true }), 2, "mix");
		const only = await mixOf(withTrackMix(withSend(base, "a", REVERB_BUS, { db: -6, pre: true }), "a", { gainDb: -60 }), 2, "mix");
		let worst = 0;
		let wet = 0;
		for (let c = 0; c < 2; c++)
			for (let i = 0; i < dry[c].length; i++) {
				worst = Math.max(worst, Math.abs(sent[c][i] - (dry[c][i] + only[c][i])));
				wet = Math.max(wet, Math.abs(only[c][i]));
			}
		expect(worst).toBeLessThan(1e-6);
		expect(wet).toBeGreaterThan(1e-3);
		// the reverb rings on after the clip has ended
		let after = 0;
		for (let i = 48000 * 1.2; i < 48000 * 1.4; i++) after = Math.max(after, Math.abs(only[0][i]));
		expect(after).toBeGreaterThan(1e-4);
	});

	test("mute and solo silence a strip as before, its chain and sends with it", async () => {
		const x = sound(1, 41, { freq: 300, amp: 0.1 });
		let t = timeline([audioTrack("a", [clip(x, 0, 1)]), audioTrack("b", [clip(x, 0, 1)], { solo: true })]);
		t = withSend(t, "a", REVERB_BUS, { db: 0 });
		t = withInsert(t, "a", newInsert(t, "saturation", { drive: 20 })!);
		const soloed = await mixOf(t, 1, "mix");
		const alone = await mixOf(timeline([audioTrack("b", [clip(x, 0, 1)])]), 1, "mix");
		for (let i = 0; i < alone[0].length; i += 13) expect(soloed[0][i]).toBeCloseTo(alone[0][i], 7);
	});

	test("the offline path and the player's kernel give the same samples for the same chain and input", async () => {
		const rate = 48000;
		const spec = {
			inserts: [
				{ id: "eq-1", type: "eq", on: true, params: { ...resolveParams("eq"), "b3.gain": -6 } },
				{ id: "compressor-1", type: "compressor", on: true, params: { ...resolveParams("compressor"), lookahead: 5 } },
			],
		};
		const x = sound(1, 51, { freq: 250 });
		let t = timeline([audioTrack("a", [clip(x, 0, 1)])]);
		t = withInsert(t, "a", newInsert(t, "eq", { "b3.gain": -6 })!);
		t = withInsert(t, "a", newInsert(t, "compressor", { lookahead: 5 })!);
		const out = await mixOf(t, 1, "mix");
		// the chain itself, 128 frames at a time as the strip worklet runs it, then lined up by its latency
		const chain = chainCore(core).makeChain(rate, spec);
		const l = x.getChannelData(0).slice(0);
		const r = x.getChannelData(1).slice(0);
		const longL = new Float32Array(l.length + chain.latency());
		const longR = new Float32Array(r.length + chain.latency());
		longL.set(l);
		longR.set(r);
		for (let i = 0; i < longL.length; i += 128) chain.process(longL, longR, i, Math.min(longL.length, i + 128));
		const d = chain.latency();
		let worst = 0;
		for (let i = 0; i < out[0].length; i++) worst = Math.max(worst, Math.abs(out[0][i] - longL[i + d]), Math.abs(out[1][i] - longR[i + d]));
		expect(worst).toBeLessThan(1e-6);
	});
});
