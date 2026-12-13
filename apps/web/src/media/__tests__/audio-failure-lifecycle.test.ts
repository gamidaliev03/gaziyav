import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import { setSoloScope } from "@/sound/solo";
import type { SceneTracks } from "@/timeline/types";
import { audioTrack, clip, FakeAudioBuffer, fakeContext, sound, TICKS, timeline } from "./console-fixture";

await installOpenCutWasm();
const {
	AudioDecodeError,
	buildAudibleInputManifest,
	createTimelineAudioBuffer,
	isAudioAbortError,
} = await import("@/media/audio");
const { newInsert, withInsert } = await import("@/sound/console/model");

function makeSineBuffer(seconds: number, freq: number, sampleRate = 48000, channel: "left" | "right" | "both" = "both", amp = 0.25): FakeAudioBuffer {
	const length = Math.round(seconds * sampleRate);
	const buffer = new FakeAudioBuffer(2, length, sampleRate);
	const left = buffer.getChannelData(0);
	const right = buffer.getChannelData(1);
	for (let i = 0; i < length; i++) {
		const v = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp;
		if (channel === "left" || channel === "both") left[i] = v;
		if (channel === "right" || channel === "both") right[i] = v;
	}
	return buffer;
}

function uploadAudioClip(id: string, name: string, mediaId: string, startSec: number, durationSec: number, opts: { muted?: boolean } = {}) {
	return {
		id,
		name,
		type: "audio" as const,
		sourceType: "upload" as const,
		mediaId,
		startTime: Math.round(startSec * TICKS),
		duration: Math.round(durationSec * TICKS),
		trimStart: 0,
		trimEnd: 0,
		params: { volume: 0, muted: opts.muted ?? false },
	};
}

function videoClip(id: string, name: string, mediaId: string, startSec: number, durationSec: number, opts: { muted?: boolean } = {}) {
	return {
		id,
		name,
		type: "video" as const,
		mediaId,
		startTime: Math.round(startSec * TICKS),
		duration: Math.round(durationSec * TICKS),
		trimStart: 0,
		trimEnd: 0,
		isSourceAudioEnabled: true,
		params: { volume: 0, muted: opts.muted ?? false },
	};
}

function makeMediaAsset(id: string, type: "audio" | "video", name: string, bytes: Uint8Array, hasAudio = true): MediaAsset {
	return {
		id,
		name,
		type,
		hasAudio,
		file: new File([bytes.slice().buffer], name, { type: type === "audio" ? "audio/wav" : "video/mp4" }),
	} as unknown as MediaAsset;
}

function rms(data: Float32Array, from: number, to: number): number {
	let sum = 0;
	for (let i = from; i < to; i++) sum += data[i] * data[i];
	return Math.sqrt(sum / Math.max(1, to - from));
}

describe("FX-13: fail clearly when one source or window fails to decode", () => {
	beforeEach(() => setSoloScope(null));
	afterEach(() => setSoloScope(null));

	test("fails with clip and asset identity when dialogue fails to decode even if guide track succeeds", async () => {
		const guideBuf = makeSineBuffer(2, 440, 48000, "left", 0.25);
		const guideAsset = makeMediaAsset("asset-guide", "audio", "guide.wav", new Uint8Array([1, 2, 3, 4]));
		const brokenDialogueAsset = makeMediaAsset("asset-dialogue", "audio", "dialogue.wav", new Uint8Array([9, 9, 9, 9]));

		const tracks = timeline([
			audioTrack("guide-track", [uploadAudioClip("clip-guide", "Guide 440Hz", guideAsset.id, 0, 2)]),
			audioTrack("dialogue-track", [uploadAudioClip("clip-dialogue", "Dialogue 1000Hz", brokenDialogueAsset.id, 0, 2)]),
		]);

		const ctx = fakeContext();
		(ctx as unknown as { decodeAudioData: (buf: ArrayBuffer) => Promise<AudioBuffer> }).decodeAudioData = async (buf) => {
			const first = new Uint8Array(buf)[0];
			if (first === 1) return guideBuf as unknown as AudioBuffer;
			throw new Error("corrupt dialogue payload");
		};

		let caught: unknown = null;
		try {
			await createTimelineAudioBuffer({
				tracks,
				mediaAssets: [guideAsset, brokenDialogueAsset],
				duration: Math.round(2 * TICKS),
				audioContext: ctx,
				stage: "mix",
			});
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(AudioDecodeError);
		const err = caught as InstanceType<typeof AudioDecodeError>;
		expect(err.clipId).toBe("clip-dialogue");
		expect(err.clipName).toBe("Dialogue 1000Hz");
		expect(err.assetId).toBe("asset-dialogue");
		expect(err.interval).toEqual({ from: 0, to: 2 });
		expect(err.message).toContain("clip-dialogue");
		expect(err.message).toContain("asset-dialogue");
	});

	test("healthy media produces both left 440 Hz and right 880 Hz tones with expected RMS and isolation", async () => {
		const leftBuf = makeSineBuffer(2, 440, 48000, "left", 0.25);
		const rightBuf = makeSineBuffer(2, 880, 48000, "right", 0.25);
		const tracks = timeline([
			audioTrack("t1", [clip(leftBuf, 0, 2)]),
			audioTrack("t2", [clip(rightBuf, 0, 2)]),
		]);

		const mixed = await createTimelineAudioBuffer({
			tracks,
			mediaAssets: [],
			duration: Math.round(2 * TICKS),
			audioContext: fakeContext(),
			stage: "mix",
		});
		expect(mixed).not.toBeNull();
		const L = mixed!.getChannelData(0);
		const R = mixed!.getChannelData(1);
		expect(L.length).toBe(96000);
		const expectedRms = 0.25 / Math.SQRT2; // ~0.17678
		expect(Math.abs(rms(L, 4800, 48000) - expectedRms)).toBeLessThan(0.001);
		expect(Math.abs(rms(R, 4800, 48000) - expectedRms)).toBeLessThan(0.001);
	});

	test("explicitly muted broken dialogue clip or muted track is allowed as intentional silence", async () => {
		const guideBuf = makeSineBuffer(2, 440, 48000, "left", 0.25);
		const guideAsset = makeMediaAsset("asset-guide", "audio", "guide.wav", new Uint8Array([1, 2, 3, 4]));
		const brokenAsset = makeMediaAsset("asset-broken", "audio", "broken.wav", new Uint8Array([9, 9, 9, 9]));

		const tracks = timeline([
			audioTrack("guide-track", [uploadAudioClip("clip-guide", "Guide", guideAsset.id, 0, 2)]),
			audioTrack("dialogue-track", [uploadAudioClip("clip-muted", "Muted Dialogue", brokenAsset.id, 0, 2, { muted: true })]),
		]);

		const manifest = buildAudibleInputManifest({ tracks, mediaAssets: [guideAsset, brokenAsset] });
		expect(manifest.find((m) => m.elementId === "clip-guide")?.expectsAudio).toBe(true);
		expect(manifest.find((m) => m.elementId === "clip-muted")?.muted).toBe(true);
		expect(manifest.find((m) => m.elementId === "clip-muted")?.expectsAudio).toBe(false);

		const ctx = fakeContext();
		(ctx as unknown as { decodeAudioData: (buf: ArrayBuffer) => Promise<AudioBuffer> }).decodeAudioData = async (buf) => {
			if (new Uint8Array(buf)[0] === 1) return guideBuf;
			throw new Error("should not be called for muted clip");
		};

		const mixed = await createTimelineAudioBuffer({
			tracks,
			mediaAssets: [guideAsset, brokenAsset],
			duration: Math.round(2 * TICKS),
			audioContext: ctx,
			stage: "mix",
		});
		expect(mixed).not.toBeNull();
		expect(rms(mixed!.getChannelData(0), 0, 48000)).toBeGreaterThan(0.15);
		expect(rms(mixed!.getChannelData(1), 0, 48000)).toBe(0);
	});

	test("130-second video clip rejecting middle 60s window fails in plain and console mix; explicit allowPartial preserves final 10s", async () => {
		const sampleRate = 1000; // compact sample rate for fast 130s test
		const asset = makeMediaAsset("asset-long", "video", "long.mp4", new Uint8Array([1]), true);
		const makeTracks = (withConsole: boolean): SceneTracks => {
			const base: SceneTracks = {
				main: {
					id: "main",
					type: "video",
					muted: false,
					elements: [videoClip("clip-long", "Long Interview", asset.id, 0, 130)],
				},
				overlay: [],
				audio: [],
			} as unknown as SceneTracks;
			return withConsole ? withInsert(base, "main", newInsert(base, "eq", { "b1.on": 0 })!) : base;
		};

		const makeReader = (failMiddle: boolean) => (_ctx: AudioContext) => {
			const calls: Array<[number, number]> = [];
			return {
				calls,
				read: async (_a: MediaAsset, from: number, to: number) => {
					calls.push([from, to]);
					if (failMiddle && from >= 55 && from < 115) {
						throw new Error("corrupt middle packet");
					}
					const len = Math.ceil((to - from + 1) * sampleRate);
					const buf = makeSineBuffer(len / sampleRate, 50, sampleRate, "both", 0.25);
					return { buffer: buf, from };
				},
				dispose: () => {},
			};
		};

		// 1. Plain mix fails by default and identifies the middle interval
		for (const useConsole of [false, true]) {
			let caught: unknown = null;
			try {
				await createTimelineAudioBuffer({
					tracks: makeTracks(useConsole),
					mediaAssets: [asset],
					duration: Math.round(130 * TICKS),
					sampleRate,
					audioContext: fakeContext(sampleRate),
					stage: "mix",
					clipReader: makeReader(true),
				});
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(AudioDecodeError);
			const err = caught as InstanceType<typeof AudioDecodeError>;
			expect(err.clipId).toBe("clip-long");
			expect(err.assetId).toBe("asset-long");
			expect(err.interval).toBeDefined();
			expect(err.interval!.from).toBeGreaterThanOrEqual(59);
			expect(err.interval!.to).toBeLessThanOrEqual(121);
		}

		// 2. Explicit allowPartial bypass records warning and STILL mixes the final 10 seconds [120, 130]
		const warnings: Array<{ clipId: string; interval?: { from: number; to: number } }> = [];
		const partial = await createTimelineAudioBuffer({
			tracks: makeTracks(false),
			mediaAssets: [asset],
			duration: Math.round(130 * TICKS),
			sampleRate,
			audioContext: fakeContext(sampleRate),
			stage: "mix",
			allowPartial: true,
			onWarning: (w) => warnings.push(w),
			clipReader: makeReader(true),
		});
		expect(warnings.length).toBe(1);
		expect(warnings[0].clipId).toBe("clip-long");
		expect(partial).not.toBeNull();
		const ch0 = partial!.getChannelData(0);
		expect(rms(ch0, 0, 60 * sampleRate)).toBeGreaterThan(0.1);
		expect(rms(ch0, 60 * sampleRate, 120 * sampleRate)).toBe(0);
		// Final 10 seconds restored at exact sample indices 120000..130000
		expect(rms(ch0, 120 * sampleRate, 130 * sampleRate)).toBeGreaterThan(0.1);

		// 3. Recovery with healthy media restores all 130 seconds
		const recovered = await createTimelineAudioBuffer({
			tracks: makeTracks(false),
			mediaAssets: [asset],
			duration: Math.round(130 * TICKS),
			sampleRate,
			audioContext: fakeContext(sampleRate),
			stage: "mix",
			clipReader: makeReader(false),
		});
		expect(recovered).not.toBeNull();
		expect(rms(recovered!.getChannelData(0), 60 * sampleRate, 120 * sampleRate)).toBeGreaterThan(0.1);
		expect(rms(recovered!.getChannelData(0), 120 * sampleRate, 130 * sampleRate)).toBeGreaterThan(0.1);
	});
});

describe("FX-14: close owned audio contexts and stop cancelled mixes", () => {
	const originalWindow = (globalThis as { window?: unknown }).window;

	beforeEach(() => setSoloScope(null));
	afterEach(() => {
		setSoloScope(null);
		if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
		else (globalThis as { window?: unknown }).window = originalWindow;
	});

	test("every owned AudioContext closes exactly once across 50 alternating empty, failed, and successful mixes", async () => {
		let created = 0;
		const closeCounts: number[] = [];

		class SpyAudioContext {
			sampleRate: number;
			state: "running" | "closed" = "running";
			private index: number;
			private inner: AudioContext;
			constructor(opts?: { sampleRate?: number }) {
				this.sampleRate = opts?.sampleRate ?? 48000;
				this.inner = fakeContext(this.sampleRate);
				this.index = created++;
				closeCounts.push(0);
			}
			createBuffer(channels: number, length: number, rate: number) {
				return this.inner.createBuffer(channels, length, rate);
			}
			async decodeAudioData(buf: ArrayBuffer) {
				if (new Uint8Array(buf)[0] === 9) throw new Error("decode failed");
				return makeSineBuffer(0.1, 440, this.sampleRate);
			}
			async close() {
				closeCounts[this.index]++;
				this.state = "closed";
			}
		}

		(globalThis as { window?: unknown }).window = { AudioContext: SpyAudioContext };

		const emptyTracks = timeline([]);
		const goodTracks = timeline([audioTrack("a", [clip(sound(0.1, 1), 0, 0.1)])]);
		const badAsset = makeMediaAsset("bad", "audio", "bad.wav", new Uint8Array([9]));
		const badTracks = timeline([audioTrack("b", [uploadAudioClip("c-bad", "Bad", "bad", 0, 0.1)])]);

		for (let i = 0; i < 50; i++) {
			const mode = i % 3;
			if (mode === 0) {
				const res = await createTimelineAudioBuffer({ tracks: emptyTracks, mediaAssets: [], duration: Math.round(0.1 * TICKS), stage: "mix" });
				expect(res).toBeNull();
			} else if (mode === 1) {
				const res = await createTimelineAudioBuffer({ tracks: goodTracks, mediaAssets: [], duration: Math.round(0.1 * TICKS), stage: "mix" });
				expect(res).not.toBeNull();
			} else {
				await expect(
					createTimelineAudioBuffer({ tracks: badTracks, mediaAssets: [badAsset], duration: Math.round(0.1 * TICKS), stage: "mix" }),
				).rejects.toBeInstanceOf(AudioDecodeError);
			}
		}

		expect(created).toBe(50);
		expect(closeCounts.every((c) => c === 1)).toBe(true);
	});

	test("borrowed AudioContext is never closed by createTimelineAudioBuffer", async () => {
		let closeCalls = 0;
		const borrowed = fakeContext();
		(borrowed as unknown as { close: () => Promise<void> }).close = async () => {
			closeCalls++;
		};
		const tracks = timeline([audioTrack("a", [clip(sound(0.1, 2), 0, 0.1)])]);
		const res = await createTimelineAudioBuffer({ tracks, mediaAssets: [], duration: Math.round(0.1 * TICKS), audioContext: borrowed, stage: "mix" });
		expect(res).not.toBeNull();
		expect(closeCalls).toBe(0);

		const empty = await createTimelineAudioBuffer({ tracks: timeline([]), mediaAssets: [], duration: Math.round(0.1 * TICKS), audioContext: borrowed, stage: "mix" });
		expect(empty).toBeNull();
		expect(closeCalls).toBe(0);
	});

	test("aborting during a windowed mix stops subsequent windows, disposes reader, and closes owned context", async () => {
		let created = 0;
		let closed = 0;
		class SpyAudioContext {
			sampleRate = 1000;
			state: "running" | "closed" = "running";
			private inner = fakeContext(1000);
			constructor() {
				created++;
			}
			createBuffer(channels: number, length: number, rate: number) {
				return this.inner.createBuffer(channels, length, rate);
			}
			async close() {
				closed++;
				this.state = "closed";
			}
		}
		(globalThis as { window?: unknown }).window = { AudioContext: SpyAudioContext };

		const asset = makeMediaAsset("asset-cancel", "video", "long.mp4", new Uint8Array([1]), true);
		const tracks: SceneTracks = {
			main: { id: "main", type: "video", muted: false, elements: [videoClip("clip-cancel", "Long", asset.id, 0, 180)] },
			overlay: [],
			audio: [],
		} as unknown as SceneTracks;

		const abort = new AbortController();
		let windowsStarted = 0;
		let disposeCalls = 0;

		const run = createTimelineAudioBuffer({
			tracks,
			mediaAssets: [asset],
			duration: Math.round(180 * TICKS),
			sampleRate: 1000,
			stage: "mix",
			signal: abort.signal,
			clipReader: (_ctx, sig) => ({
				read: async (_a, from, to) => {
					windowsStarted++;
					if (windowsStarted === 1) {
						// Abort while first window is in flight
						abort.abort();
						await new Promise((r) => setTimeout(r, 5));
					}
					if (sig?.aborted) throw new DOMException("aborted", "AbortError");
					return { buffer: makeSineBuffer((to - from + 1), 100, 1000), from };
				},
				dispose: () => {
					disposeCalls++;
				},
			}),
		});

		let caught: unknown = null;
		try {
			await run;
		} catch (e) {
			caught = e;
		}
		expect(isAudioAbortError(caught)).toBe(true);
		expect(windowsStarted).toBe(1); // No new window started after abort
		expect(disposeCalls).toBe(1);
		expect(created).toBe(1);
		expect(closed).toBe(1);

		// Pre-aborted signal creates zero contexts
		const preAborted = new AbortController();
		preAborted.abort();
		await expect(
			createTimelineAudioBuffer({ tracks, mediaAssets: [asset], duration: Math.round(10 * TICKS), signal: preAborted.signal }),
		).rejects.toThrow();
		expect(created).toBe(1);
	});
});
