import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { shuttleStopKey } from "@/actions/shuttle";
import type { MediaAsset } from "@/media/types";

type SourceStoreModule = typeof import("../source-store");
type SourceControllerModule = typeof import("../source-controller");
type SourceMarksModule = typeof import("@/media/source-marks");

let useSourceStore: SourceStoreModule["useSourceStore"];
let sourceControls: SourceStoreModule["sourceControls"];
let routeSourceAction: SourceStoreModule["routeSourceAction"];
let setSkim: SourceStoreModule["setSkim"];
let clearSkim: SourceStoreModule["clearSkim"];
let requestPlayOnOpen: SourceStoreModule["requestPlayOnOpen"];
let peekPlayOnOpen: SourceStoreModule["peekPlayOnOpen"];
let consumePlayOnOpen: SourceStoreModule["consumePlayOnOpen"];

let createSourceTransportController: SourceControllerModule["createSourceTransportController"];
let createSourceRangeDragController: SourceControllerModule["createSourceRangeDragController"];
let handleSourceSliderKeyDown: SourceControllerModule["handleSourceSliderKeyDown"];
let sanitizeSourceDisplayName: SourceControllerModule["sanitizeSourceDisplayName"];

let useSourceMarks: SourceMarksModule["useSourceMarks"];
let markedRange: SourceMarksModule["markedRange"];
let resolveMarkedFrameBounds: SourceMarksModule["resolveMarkedFrameBounds"];
let resolveSourceFrameRate: SourceMarksModule["resolveSourceFrameRate"];
let secondsToSourceFrame: SourceMarksModule["secondsToSourceFrame"];
let sourceFrameToSeconds: SourceMarksModule["sourceFrameToSeconds"];
let formatSourceVideoTimecode: SourceMarksModule["formatSourceVideoTimecode"];
let formatSourceAudioTime: SourceMarksModule["formatSourceAudioTime"];
let formatSourceMarkedDuration: SourceMarksModule["formatSourceMarkedDuration"];
let buildSourceRangeElement: SourceMarksModule["buildSourceRangeElement"];

beforeAll(async () => {
	await installOpenCutWasm();
	({
		useSourceStore,
		sourceControls,
		routeSourceAction,
		setSkim,
		clearSkim,
		requestPlayOnOpen,
		peekPlayOnOpen,
		consumePlayOnOpen,
	} = await import("../source-store"));
	({
		createSourceTransportController,
		createSourceRangeDragController,
		handleSourceSliderKeyDown,
		sanitizeSourceDisplayName,
	} = await import("../source-controller"));
	({
		useSourceMarks,
		markedRange,
		resolveMarkedFrameBounds,
		resolveSourceFrameRate,
		secondsToSourceFrame,
		sourceFrameToSeconds,
		formatSourceVideoTimecode,
		formatSourceAudioTime,
		formatSourceMarkedDuration,
		buildSourceRangeElement,
	} = await import("@/media/source-marks"));
});

class FakeRafScheduler {
	nowMs = 1_000;
	private nextId = 1;
	private callbacks = new Map<number, (ts: number) => void>();

	readonly raf = (cb: (ts: number) => void): number => {
		const id = this.nextId++;
		this.callbacks.set(id, cb);
		return id;
	};

	readonly caf = (id: number): void => {
		this.callbacks.delete(id);
	};

	readonly now = (): number => this.nowMs;

	get pendingCount(): number {
		return this.callbacks.size;
	}

	stepFrame(deltaMs = 16): void {
		this.nowMs += deltaMs;
		const batch = [...this.callbacks.entries()];
		this.callbacks.clear();
		for (const [, cb] of batch) {
			cb(this.nowMs);
		}
	}
}

class FakeMediaElement {
	private _currentTime = 0;
	duration: number;
	paused = true;
	ended = false;
	playbackRate = 1;
	error: { code?: number; message?: string } | null = null;
	seekCount = 0;
	pauseCalls = 0;
	loadCalls = 0;
	playImpl: () => Promise<void>;

	constructor(duration = 10) {
		this.duration = duration;
		this.playImpl = () => {
			this.paused = false;
			return Promise.resolve();
		};
	}

	get currentTime(): number {
		return this._currentTime;
	}

	set currentTime(next: number) {
		this._currentTime = next;
		this.seekCount += 1;
	}

	setTimeSilently(next: number): void {
		this._currentTime = next;
	}

	play(): Promise<void> {
		return this.playImpl();
	}

	pause(): void {
		this.pauseCalls += 1;
		this.paused = true;
	}

	load(): void {
		this.loadCalls += 1;
	}
}

function makeAsset(overrides: Partial<MediaAsset> & { id: string; type: MediaAsset["type"] }): MediaAsset {
	return {
		name: overrides.name ?? `${overrides.id}.mp4`,
		duration: overrides.duration ?? 10,
		fps: overrides.type === "video" ? (overrides.fps ?? 25) : undefined,
		file: new File(["stub"], `${overrides.id}.bin`),
		...overrides,
	};
}

beforeEach(() => {
	shuttleStopKey.reset();
	sourceControls.current = null;
	useSourceStore.getState().close();
	useSourceMarks.setState({ marks: {} });
});

afterEach(() => {
	shuttleStopKey.reset();
	clearSkim("clip-video");
	clearSkim("clip-audio");
	clearSkim("source-a");
	clearSkim("source-b");
	consumePlayOnOpen("clip-video");
	consumePlayOnOpen("source-a");
	consumePlayOnOpen("source-b");
	sourceControls.current = null;
	useSourceStore.getState().close();
	useSourceMarks.setState({ marks: {} });
});

describe("EDIT-09: Reconcile reverse shuttle with Stop, Space, frame step, scrub, and asset switch", () => {
	test("J -> K, J -> Space, J -> Arrow, and J -> scrub immediately stop reverse shuttle on both video and audio", () => {
		for (const mediaType of ["video", "audio"] as const) {
			const id = `clip-${mediaType}`;
			const asset = makeAsset({ id, type: mediaType, duration: 10, fps: 25 });
			const scheduler = new FakeRafScheduler();
			const media = new FakeMediaElement(10);
			const programState = { playing: false, playhead: 2.0 };

			useSourceStore.getState().open(id);
			const ctrl = createSourceTransportController({
				asset,
				hasSourceUrl: true,
				getMedia: () => media,
				raf: scheduler.raf,
				caf: scheduler.caf,
				now: scheduler.now,
			});
			sourceControls.current = {
				toggle: () => ctrl.toggle(),
				shuttle: (d) => ctrl.shuttle(d),
				step: (n) => ctrl.step(n),
				markIn: () => ctrl.markIn(),
				markOut: () => ctrl.markOut(),
				clearMarks: () => ctrl.clearMarks(),
				clearIn: () => ctrl.clearIn(),
				clearOut: () => ctrl.clearOut(),
				gotoIn: () => ctrl.gotoIn(),
				gotoOut: () => ctrl.gotoOut(),
				gotoStart: () => ctrl.gotoStart(),
				gotoEnd: () => ctrl.gotoEnd(),
				seek: (s) => ctrl.seek(s),
				insert: () => {},
				playSelection: (opts) => ctrl.playSelection(opts),
				retry: () => {
					ctrl.retry();
				},
			};

			// 1. J -> 2 frames -> K (Stop)
			ctrl.seek(7);
			expect(media.paused).toBe(true);
			routeSourceAction("shuttle-backward");
			expect(ctrl.getSnapshot().playing).toBe(true);
			expect(ctrl.getSnapshot().mode).toBe("reverse");
			expect(useSourceStore.getState().playing).toBe(true);

			scheduler.stepFrame(40);
			scheduler.stepFrame(40);
			expect(ctrl.getSnapshot().time).toBeCloseTo(6.92, 5);

			routeSourceAction("shuttle-stop");
			expect(ctrl.getSnapshot().playing).toBe(false);
			expect(ctrl.getSnapshot().mode).toBe("stopped");
			expect(ctrl.getSnapshot().activeLoopCount).toBe(0);
			expect(useSourceStore.getState().playing).toBe(false);
			expect(media.paused).toBe(true);

			const seeksAfterStop = media.seekCount;
			for (let i = 0; i < 10; i++) {
				scheduler.stepFrame(16);
			}
			expect(media.seekCount).toBe(seeksAfterStop);

			// Tile hover skimming resumes once reverse shuttle stops (useSourceStore.playing === false)
			const prevGlobalRaf = globalThis.requestAnimationFrame;
			globalThis.requestAnimationFrame = scheduler.raf;
			try {
				setSkim({ assetId: id, seconds: 4.4, duration: 10, fps: 25 });
				scheduler.stepFrame(16);
				expect(ctrl.getSnapshot().time).toBeCloseTo(4.4, 5);
			} finally {
				globalThis.requestAnimationFrame = prevGlobalRaf;
				clearSkim(id);
			}

			// K held + L / J steps exactly 1 source frame
			if (mediaType === "video") {
				ctrl.seek(1.0); // frame 25 at 25 fps
				shuttleStopKey.press("KeyK");
				routeSourceAction("shuttle-forward");
				shuttleStopKey.release("KeyK");
				expect(ctrl.getSnapshot().time).toBeCloseTo(26 / 25, 6);
				expect(ctrl.getSnapshot().playing).toBe(false);
			}

			// 2. J -> Space
			ctrl.seek(7);
			routeSourceAction("shuttle-backward");
			scheduler.stepFrame(40);
			routeSourceAction("toggle-play");
			expect(ctrl.getSnapshot().playing).toBe(false);
			expect(useSourceStore.getState().playing).toBe(false);
			const seeksAfterSpace = media.seekCount;
			for (let i = 0; i < 10; i++) scheduler.stepFrame(16);
			expect(media.seekCount).toBe(seeksAfterSpace);

			// 3. J -> Arrow frame step
			ctrl.seek(5.0);
			routeSourceAction("shuttle-backward");
			scheduler.stepFrame(40); // -> 4.96 s (frame 124 at 25 fps)
			routeSourceAction("frame-step-forward");
			expect(ctrl.getSnapshot().playing).toBe(false);
			expect(useSourceStore.getState().playing).toBe(false);
			if (mediaType === "video") {
				expect(ctrl.getSnapshot().time).toBeCloseTo(125 / 25, 6);
			}

			// 4. J -> pointer scrub
			routeSourceAction("shuttle-backward");
			scheduler.stepFrame(40);
			ctrl.seek(2.2);
			expect(ctrl.getSnapshot().playing).toBe(false);
			expect(useSourceStore.getState().playing).toBe(false);
			expect(ctrl.getSnapshot().time).toBeCloseTo(2.2, 6);

			expect(programState).toEqual({ playing: false, playhead: 2.0 });
			ctrl.dispose();
		}
	});

	test("Shuttle rate caps at 8x on 5th request and switching from A to B during motion leaves no residual stepping, sound, or marks", async () => {
		const assetA = makeAsset({ id: "source-a", type: "video", duration: 4, fps: 25 });
		const assetB = makeAsset({ id: "source-b", type: "video", duration: 4, fps: 25 });
		const scheduler = new FakeRafScheduler();
		const mediaA = new FakeMediaElement(4);
		const mediaB = new FakeMediaElement(4);

		useSourceStore.getState().open(assetA.id);
		const ctrlA = createSourceTransportController({
			asset: assetA,
			hasSourceUrl: true,
			getMedia: () => mediaA,
			raf: scheduler.raf,
			caf: scheduler.caf,
			now: scheduler.now,
		});

		ctrlA.seek(1.0);
		ctrlA.markIn();
		ctrlA.seek(1.96);
		ctrlA.markOut();

		// Forward shuttle 1x -> 2x -> 4x -> 8x -> capped at 8x on 5th request
		const rates: number[] = [];
		for (let i = 0; i < 5; i++) {
			ctrlA.shuttle(1);
			await Promise.resolve();
			rates.push(ctrlA.getSnapshot().rate);
		}
		expect(rates).toEqual([1, 2, 4, 8, 8]);

		// Reverse shuttle on A, then switch to B mid-motion
		ctrlA.stop();
		ctrlA.seek(3.0);
		ctrlA.shuttle(-1);
		scheduler.stepFrame(40);
		expect(ctrlA.getSnapshot().mode).toBe("reverse");

		useSourceStore.getState().open(assetB.id);
		ctrlA.dispose();
		const ctrlB = createSourceTransportController({
			asset: assetB,
			hasSourceUrl: true,
			getMedia: () => mediaB,
			raf: scheduler.raf,
			caf: scheduler.caf,
			now: scheduler.now,
		});

		const seeksA = mediaA.seekCount;
		for (let i = 0; i < 10; i++) scheduler.stepFrame(16);
		expect(mediaA.seekCount).toBe(seeksA);
		expect(mediaA.paused).toBe(true);
		expect(useSourceStore.getState().assetId).toBe("source-b");
		expect(useSourceStore.getState().playing).toBe(false);
		expect(markedRange({ asset: assetB })).toBeNull();
		ctrlB.dispose();
	});
});

describe("EDIT-10 & edit-drills: Reliable source timecode, rational marks, and marked duration", () => {
	test("Video minute boundaries across 24, 25, 30, 30000/1001 (NDF & DF), and 60 fps and audio millisecond rounding", () => {
		expect(formatSourceVideoTimecode({ frame: 1799, fps: { numerator: 30, denominator: 1 } })).toBe(
			"00:00:59:29",
		);
		expect(formatSourceVideoTimecode({ frame: 1800, fps: { numerator: 30, denominator: 1 } })).toBe(
			"00:01:00:00",
		);

		expect(formatSourceVideoTimecode({ frame: 1439, fps: { numerator: 24, denominator: 1 } })).toBe(
			"00:00:59:23",
		);
		expect(formatSourceVideoTimecode({ frame: 1440, fps: { numerator: 24, denominator: 1 } })).toBe(
			"00:01:00:00",
		);

		expect(formatSourceVideoTimecode({ frame: 3599, fps: { numerator: 60, denominator: 1 } })).toBe(
			"00:00:59:59",
		);
		expect(formatSourceVideoTimecode({ frame: 3600, fps: { numerator: 60, denominator: 1 } })).toBe(
			"00:01:00:00",
		);

		// 29.97 non-drop vs explicit drop-frame policy
		const ntsc = { numerator: 30_000, denominator: 1_001 };
		expect(formatSourceVideoTimecode({ frame: 1799, fps: ntsc, dropFrame: false })).toBe(
			"00:00:59:29",
		);
		expect(formatSourceVideoTimecode({ frame: 1800, fps: ntsc, dropFrame: false })).toBe(
			"00:01:00:00",
		);
		expect(formatSourceVideoTimecode({ frame: 1799, fps: ntsc, dropFrame: true })).toBe(
			"00:00:59;29",
		);
		expect(formatSourceVideoTimecode({ frame: 1800, fps: ntsc, dropFrame: true })).toBe(
			"00:01:00;02",
		);

		// Audio total-millisecond rounding before unit decomposition (zero 0:60.0 remainder)
		expect(formatSourceAudioTime(59.96)).toBe("00:00:59.960");
		expect(formatSourceAudioTime(59.9996)).toBe("00:01:00.000");
	});

	test("Inclusive 25 fps and 30000/1001 drills: In=25..Out=49 (25 frames) and single-frame 99..99 without fractional drift", () => {
		const asset25 = makeAsset({ id: "drill-25", type: "video", duration: 4.0, fps: 25 });
		const media25 = new FakeMediaElement(4.0);
		useSourceStore.getState().open(asset25.id);
		const ctrl25 = createSourceTransportController({
			asset: asset25,
			hasSourceUrl: true,
			getMedia: () => media25,
		});

		// Mark frame 25 (1.000 s) through frame 49 (1.960 s) inclusive
		ctrl25.seek(25 / 25);
		ctrl25.markIn();
		ctrl25.seek(49 / 25);
		ctrl25.markOut();

		const stored25 = useSourceMarks.getState().marks[asset25.id];
		expect(stored25?.in).toBe(1.0);
		expect(stored25?.out).toBe(2.0);

		const bounds25 = resolveMarkedFrameBounds({ asset: asset25 });
		expect(bounds25?.frameCount).toBe(25);
		expect(bounds25?.inFrame).toBe(25);
		expect(bounds25?.lastValidFrame).toBe(49);

		ctrl25.gotoIn();
		expect(ctrl25.getSnapshot().playing).toBe(false);
		expect(secondsToSourceFrame(ctrl25.getSnapshot().time, { numerator: 25, denominator: 1 })).toBe(25);

		ctrl25.gotoOut();
		expect(ctrl25.getSnapshot().playing).toBe(false);
		expect(secondsToSourceFrame(ctrl25.getSnapshot().time, { numerator: 25, denominator: 1 })).toBe(49);

		// Mark frame 99 as both In and Out -> 1 frame, exclusive end 4.000 s
		ctrl25.seek(99 / 25);
		ctrl25.markIn();
		ctrl25.markOut();
		const edge25 = useSourceMarks.getState().marks[asset25.id];
		expect(edge25?.in).toBeCloseTo(3.96, 9);
		expect(edge25?.out).toBe(4.0);
		const range25 = markedRange({ asset: asset25 })!;
		expect(formatSourceMarkedDuration({ asset: asset25, range: range25 }).label).toBe("1 frame");
		ctrl25.dispose();

		// Repeat single-frame 99..99 at 30000/1001 fps and verify zero tick drift
		const durNtsc = (100 * 1_001) / 30_000;
		const assetNtsc = makeAsset({
			id: "drill-ntsc",
			type: "video",
			duration: durNtsc,
			fps: 30_000 / 1_001,
		});
		const mediaNtsc = new FakeMediaElement(durNtsc);
		const ctrlNtsc = createSourceTransportController({
			asset: assetNtsc,
			hasSourceUrl: true,
			getMedia: () => mediaNtsc,
		});
		const rateNtsc = resolveSourceFrameRate(assetNtsc)!;
		expect(rateNtsc).toEqual({ numerator: 30_000, denominator: 1_001 });

		ctrlNtsc.seek(sourceFrameToSeconds(99, rateNtsc));
		ctrlNtsc.markIn();
		ctrlNtsc.markOut();

		const boundsNtsc = resolveMarkedFrameBounds({ asset: assetNtsc })!;
		expect(boundsNtsc.inFrame).toBe(99);
		expect(boundsNtsc.outExclusiveFrame).toBe(100);
		expect(boundsNtsc.frameCount).toBe(1);

		const elNtsc = buildSourceRangeElement({
			asset: assetNtsc,
			startTime: 0 as never,
		}) as unknown as { trimStart: number; duration: number; trimEnd: number };
		expect(elNtsc.trimStart).toBe(99 * 4004);
		expect(elNtsc.duration).toBe(4004);
		expect(elNtsc.trimEnd).toBe(0);
		ctrlNtsc.dispose();
	});
});

describe("EDIT-11: Source playback at marked boundaries (Free Play vs Play Selection)", () => {
	test("60 fps [2 s, 4 s): frames 120..239 (120 frames), free Play continues past Out without rewinding 239/60, Play Selection enforces [In, Out) forward and reverse at 1x/2x/4x/8x", async () => {
		const asset = makeAsset({ id: "src-60", type: "video", duration: 10, fps: 60 });
		const rate60 = { numerator: 60, denominator: 1 };
		const scheduler = new FakeRafScheduler();
		const media = new FakeMediaElement(10);
		const displayedFrames: number[] = [];

		useSourceStore.getState().open(asset.id);
		useSourceMarks.getState().setMarks({ id: asset.id, marks: { in: 2, out: 4 } });

		const bounds = resolveMarkedFrameBounds({ asset })!;
		expect(bounds.inFrame).toBe(120);
		expect(bounds.lastValidFrame).toBe(239);
		expect(bounds.outExclusiveFrame).toBe(240);
		expect(bounds.frameCount).toBe(120);

		const ctrl = createSourceTransportController({
			asset,
			hasSourceUrl: true,
			getMedia: () => media,
			raf: scheduler.raf,
			caf: scheduler.caf,
			now: scheduler.now,
			onUpdate: (snap) => {
				if (snap.scope === "selection") {
					displayedFrames.push(secondsToSourceFrame(snap.time, rate60));
				}
			},
		});

		// 1. Go to Out frame (239/60 s) and press Free Play: does NOT rewind to 2 s, continues past 4 s
		ctrl.gotoOut();
		expect(ctrl.getSnapshot().time).toBeCloseTo(239 / 60, 8);
		ctrl.play({ rate: 1, scope: "free" });
		await Promise.resolve();
		expect(media.currentTime).toBeCloseTo(239 / 60, 8);
		media.setTimeSilently(4.5);
		scheduler.stepFrame(16);
		expect(ctrl.getSnapshot().mode).toBe("forward");
		expect(ctrl.getSnapshot().time).toBeCloseTo(4.5, 6);
		expect(useSourceMarks.getState().marks[asset.id]).toEqual({ in: 2, out: 4 });
		ctrl.stop();

		// 2. Play Selection forward from 3 s (and from 238/60 s within 50 ms of Out): stops on frame 239, NEVER displays frame 240
		displayedFrames.length = 0;
		ctrl.seek(238 / 60);
		ctrl.playSelection({ direction: 1, rate: 1 });
		await Promise.resolve();
		expect(secondsToSourceFrame(ctrl.getSnapshot().time, rate60)).toBe(238);

		// Simulate media advancing across 4.000 s boundary to 4.05 s
		media.setTimeSilently(4.05);
		scheduler.stepFrame(16);
		expect(ctrl.getSnapshot().mode).toBe("stopped");
		expect(ctrl.getSnapshot().playing).toBe(false);
		expect(secondsToSourceFrame(ctrl.getSnapshot().time, rate60)).toBe(239);
		expect(displayedFrames.every((f) => f >= 120 && f <= 239)).toBe(true);
		expect(displayedFrames.includes(240)).toBe(false);

		// 3. Play Selection in reverse from 2.5 s at 1x, 2x, 4x, and 8x: stops cleanly at frame 120 (2.000 s)
		for (const revRate of [1, 2, 4, 8]) {
			displayedFrames.length = 0;
			ctrl.seek(2.5);
			ctrl.playSelection({ direction: -1, rate: revRate });
			expect(ctrl.getSnapshot().mode).toBe("reverse");
			expect(ctrl.getSnapshot().rate).toBe(revRate);

			for (let step = 0; step < 40 && ctrl.getSnapshot().playing; step++) {
				scheduler.stepFrame(25);
			}
			expect(ctrl.getSnapshot().mode).toBe("stopped");
			expect(ctrl.getSnapshot().playing).toBe(false);
			expect(ctrl.getSnapshot().time).toBeCloseTo(2.0, 8);
			expect(secondsToSourceFrame(ctrl.getSnapshot().time, rate60)).toBe(120);
			expect(displayedFrames.every((f) => f >= 120 && f <= 239)).toBe(true);
		}

		ctrl.dispose();
	});
});

describe("EDIT-12: Surface unreadable media, missing sources, and rejected Source playback", () => {
	test("Rejected play leaves no active loops, preserves autoplay intent on NotAllowedError, deduplicates announcements, ignores stale asset errors, and retries once", async () => {
		expect(sanitizeSourceDisplayName("/Users/alice/Movies/shoot/take.mov")).toBe("take.mov");
		expect(sanitizeSourceDisplayName("C:\\Users\\alice\\Videos\\take.mov")).toBe("take.mov");
		expect(sanitizeSourceDisplayName("file:///Users/alice/Desktop/clip%2001.mov")).toBe("clip 01.mov");

		const assetA = makeAsset({
			id: "source-a",
			name: "/Users/private/clips/take.mov",
			type: "video",
			duration: 5,
		});
		const assetB = makeAsset({
			id: "source-b",
			name: "good.wav",
			type: "audio",
			duration: 5,
		});
		const scheduler = new FakeRafScheduler();
		const mediaA = new FakeMediaElement(5);

		// 1. Tile Play requests autoplay; reject first attempt with NotAllowedError
		requestPlayOnOpen(assetA.id);
		useSourceStore.getState().open(assetA.id);

		let rejectPendingPlay!: (reason?: unknown) => void;
		mediaA.playImpl = () =>
			new Promise<void>((_, reject) => {
				rejectPendingPlay = reject;
			});

		const ctrlA = createSourceTransportController({
			asset: assetA,
			hasSourceUrl: true,
			getMedia: () => mediaA,
			raf: scheduler.raf,
			caf: scheduler.caf,
			now: scheduler.now,
		});

		ctrlA.onCanPlay();
		const blockedErr = new Error("User gesture required");
		blockedErr.name = "NotAllowedError";
		rejectPendingPlay(blockedErr);
		await Promise.resolve();

		expect(ctrlA.getSnapshot().diagnostics.status).toBe("blocked");
		expect(ctrlA.getSnapshot().diagnostics.message?.includes("/Users/private")).toBe(false);
		expect(ctrlA.getSnapshot().diagnostics.message?.includes("take.mov")).toBe(true);
		expect(ctrlA.getSnapshot().activeLoopCount).toBe(0);
		expect(scheduler.pendingCount).toBe(0);
		expect(ctrlA.getSnapshot().announcementCount).toBe(1);
		// Autoplay intent was NOT discarded before success
		expect(peekPlayOnOpen(assetA.id)).toBe(true);

		// Manual Play succeeds and consumes playOnOpen
		mediaA.playImpl = () => {
			mediaA.paused = false;
			return Promise.resolve();
		};
		ctrlA.play({ rate: 1, scope: "free" });
		await Promise.resolve();
		expect(ctrlA.getSnapshot().diagnostics.status).toBe("ready");
		expect(ctrlA.getSnapshot().mode).toBe("forward");
		expect(peekPlayOnOpen(assetA.id)).toBe(false);
		ctrlA.stop();

		// 2. Decode failure + single announcement + idempotent Retry (starts exactly once)
		ctrlA.onMediaError(ctrlA.getRequestToken(), { code: 3, message: "Truncated header" });
		// Second duplicate error on same token does not re-announce
		ctrlA.onMediaError(ctrlA.getRequestToken(), { code: 3, message: "Truncated header" });
		expect(ctrlA.getSnapshot().diagnostics.status).toBe("failed");
		expect(ctrlA.getSnapshot().diagnostics.errorKind).toBe("decode");
		expect(ctrlA.getSnapshot().announcementCount).toBe(2); // 1 for blocked + 1 for decode

		expect(ctrlA.retry()).toBe(true);
		expect(ctrlA.getSnapshot().diagnostics.status).toBe("recovering");
		expect(ctrlA.retry()).toBe(false);
		expect(mediaA.loadCalls).toBe(1);

		// 3. Stale rejection from asset A after switching to asset B never covers asset B
		let rejectStaleA!: (reason?: unknown) => void;
		mediaA.playImpl = () =>
			new Promise<void>((_, reject) => {
				rejectStaleA = reject;
			});
		ctrlA.onCanPlay(ctrlA.getRequestToken());
		ctrlA.play({ rate: 1, scope: "free" });

		// Switch active source to B before A's rejection settles
		const mediaB = new FakeMediaElement(5);
		useSourceStore.getState().open(assetB.id);
		ctrlA.dispose();
		const ctrlB = createSourceTransportController({
			asset: assetB,
			hasSourceUrl: true,
			getMedia: () => mediaB,
			raf: scheduler.raf,
			caf: scheduler.caf,
			now: scheduler.now,
		});
		ctrlB.onCanPlay();

		const notSupported = new Error("Unsupported");
		notSupported.name = "NotSupportedError";
		rejectStaleA(notSupported);
		await Promise.resolve();

		expect(useSourceStore.getState().assetId).toBe(assetB.id);
		expect(useSourceStore.getState().diagnostics?.assetId).toBe(assetB.id);
		expect(useSourceStore.getState().diagnostics?.status).toBe("ready");
		ctrlB.dispose();

		// 4. Missing object URL keeps original asset identity without implicit import
		const missingAsset = makeAsset({ id: "missing-orig-id", name: "missing.mov", type: "video" });
		useSourceStore.getState().open(missingAsset.id);
		const ctrlMissing = createSourceTransportController({
			asset: missingAsset,
			hasSourceUrl: false,
			getMedia: () => null,
		});
		expect(ctrlMissing.getSnapshot().diagnostics.status).toBe("failed");
		expect(ctrlMissing.getSnapshot().diagnostics.errorKind).toBe("missing");
		expect(useSourceStore.getState().assetId).toBe("missing-orig-id");
		ctrlMissing.dispose();
	});
});

describe("EDIT-13: Make source-range drag cancellable, single-pointer safe, and keyboard accessible", () => {
	test("Transient preview, rollback on pointercancel / lostpointercapture / Escape, single commit on release, right-edge clamp, secondary touch ignore, and keyboard boundary edits", () => {
		const asset = makeAsset({ id: "drag-clip", type: "video", duration: 10, fps: 25 });
		const barRect = { left: 0, width: 500 };
		let preview: { in?: number; out?: number } | undefined;
		let playhead = 1.0;

		useSourceMarks.getState().setMarks({ id: asset.id, marks: { in: 2, out: 5 } });

		const drag = createSourceRangeDragController({
			getAsset: () => asset,
			getDuration: () => 10,
			getTime: () => playhead,
			onPreviewMarksChange: (next) => {
				preview = next;
			},
			onSeek: (t) => {
				playhead = t;
			},
		});

		// 1. Drag middle right by 50 px on a 500 px bar -> preview [3, 6), persisted still [2, 5), then pointercancel
		expect(drag.pointerDown({ pointerId: 1, clientX: 150, barRect })).toBe(true);
		expect(drag.pointerMove({ pointerId: 1, clientX: 200, barRect })).toBe(true);
		expect(preview).toEqual({ in: 3, out: 6 });
		expect(useSourceMarks.getState().marks[asset.id]).toEqual({ in: 2, out: 5 });

		// Secondary touch (pointerId 2) during active drag does nothing
		expect(drag.pointerDown({ pointerId: 2, clientX: 160, barRect })).toBe(false);
		expect(drag.pointerMove({ pointerId: 2, clientX: 450, barRect })).toBe(false);
		expect(drag.pointerUp({ pointerId: 2, clientX: 450, barRect })).toBe(false);
		expect(preview).toEqual({ in: 3, out: 6 });

		expect(drag.pointerCancel({ pointerId: 1 })).toBe(true);
		expect(preview).toBeUndefined();
		expect(useSourceMarks.getState().marks[asset.id]).toEqual({ in: 2, out: 5 });

		// 2. Lost pointer capture restores [2, 5)
		drag.pointerDown({ pointerId: 3, clientX: 150, barRect });
		drag.pointerMove({ pointerId: 3, clientX: 250, barRect });
		expect(preview).toEqual({ in: 4, out: 7 });
		expect(drag.lostPointerCapture({ pointerId: 3 })).toBe(true);
		expect(preview).toBeUndefined();
		expect(useSourceMarks.getState().marks[asset.id]).toEqual({ in: 2, out: 5 });

		// 3. Escape key restores [2, 5)
		drag.pointerDown({ pointerId: 4, clientX: 150, barRect });
		drag.pointerMove({ pointerId: 4, clientX: 225, barRect });
		expect(drag.escape()).toBe(true);
		expect(preview).toBeUndefined();
		expect(useSourceMarks.getState().marks[asset.id]).toEqual({ in: 2, out: 5 });

		// 4. Successful 50 px movement commits [3, 6) once on release (duration stays 3 s)
		drag.pointerDown({ pointerId: 5, clientX: 150, barRect });
		drag.pointerMove({ pointerId: 5, clientX: 200, barRect });
		drag.pointerUp({ pointerId: 5, clientX: 200, barRect });
		expect(useSourceMarks.getState().marks[asset.id]).toEqual({ in: 3, out: 6 });
		expect(
			(useSourceMarks.getState().marks[asset.id]!.out ?? 0) -
				(useSourceMarks.getState().marks[asset.id]!.in ?? 0),
		).toBe(3);

		// 5. Reset to [2, 5) and release beyond right edge -> clamps to [7, 10), duration stays 3 s
		useSourceMarks.getState().setMarks({ id: asset.id, marks: { in: 2, out: 5 } });
		drag.pointerDown({ pointerId: 6, clientX: 150, barRect });
		drag.pointerMove({ pointerId: 6, clientX: 650, barRect });
		drag.pointerUp({ pointerId: 6, clientX: 650, barRect });
		expect(useSourceMarks.getState().marks[asset.id]).toEqual({ in: 7, out: 10 });
		expect(
			(useSourceMarks.getState().marks[asset.id]!.out ?? 0) -
				(useSourceMarks.getState().marks[asset.id]!.in ?? 0),
		).toBe(3);

		// 6. Keyboard user can move and clear both In and Out boundaries quantized to source frames (25 fps = 0.04 s/frame)
		useSourceMarks.getState().setMarks({ id: asset.id, marks: { in: 2, out: 5 } });
		const runKey = (target: "playhead" | "in" | "out", key: string, shiftKey = false) =>
			handleSourceSliderKeyDown({
				target,
				key,
				shiftKey,
				asset,
				duration: 10,
				currentTime: playhead,
				marks: useSourceMarks.getState().marks[asset.id],
				onSeek: (t) => {
					playhead = t;
				},
				onCommitMarks: (next) =>
					useSourceMarks.getState().setMarks({ id: asset.id, marks: next }),
				onClearIn: () => useSourceMarks.getState().clearIn({ id: asset.id }),
				onClearOut: () => useSourceMarks.getState().clearOut({ id: asset.id }),
			});

		expect(runKey("in", "ArrowRight")).toBe(true);
		expect(useSourceMarks.getState().marks[asset.id]?.in).toBeCloseTo(2.04, 6);

		expect(runKey("out", "ArrowLeft", true)).toBe(true); // -10 frames = -0.40 s
		expect(useSourceMarks.getState().marks[asset.id]?.out).toBeCloseTo(4.6, 6);

		expect(runKey("in", "Delete")).toBe(true);
		expect(useSourceMarks.getState().marks[asset.id]?.in).toBeUndefined();
		expect(useSourceMarks.getState().marks[asset.id]?.out).toBeCloseTo(4.6, 6);

		expect(runKey("out", "Backspace")).toBe(true);
		expect(useSourceMarks.getState().marks[asset.id]).toBeUndefined();
	});

	test("DATA-REVIEW-06: pointerUp uses final release coordinates for move-range, trim-in/out, out-of-bounds clamp/snap, and preserves cancel/multi-pointer semantics", () => {
		const asset = makeAsset({ id: "review-range", type: "video", duration: 10, fps: 25 });
		const barRect = { left: 0, width: 500 };

		// 1. Exact repro: pointerMove at x=125, pointerUp at x=150 -> commits [3, 6) once
		let persisted: { in?: number; out?: number } | undefined = { in: 2, out: 5 };
		let commitCount = 0;
		let seekedTo: number | null = null;
		const ctrl = createSourceRangeDragController({
			getAsset: () => asset,
			getDuration: () => 10,
			getTime: () => 0,
			getPersistedMarks: () => persisted,
			commitMarks: (_, marks) => {
				commitCount += 1;
				persisted = marks;
			},
			onSeek: (t) => {
				seekedTo = t;
			},
		});

		expect(ctrl.pointerDown({ pointerId: 1, clientX: 100, barRect, kind: "move-range" })).toBe(true);
		expect(ctrl.pointerMove({ pointerId: 1, clientX: 125 })).toBe(true);
		expect(ctrl.pointerUp({ pointerId: 1, clientX: 150 })).toBe(true);
		expect(commitCount).toBe(1);
		expect(persisted).toEqual({ in: 3, out: 6 });

		// 2. PointerUp WITHOUT any prior pointerMove commits range from release coordinate
		persisted = { in: 2, out: 5 };
		commitCount = 0;
		expect(ctrl.pointerDown({ pointerId: 2, clientX: 100, barRect, kind: "move-range" })).toBe(true);
		expect(ctrl.pointerUp({ pointerId: 2, clientX: 150 })).toBe(true);
		expect(commitCount).toBe(1);
		expect(persisted).toEqual({ in: 3, out: 6 });

		// 3. Out-of-bounds release right (> bar width) and left (< 0) without final pointerMove clamps cleanly
		persisted = { in: 2, out: 5 };
		commitCount = 0;
		ctrl.pointerDown({ pointerId: 3, clientX: 100, barRect, kind: "move-range" });
		ctrl.pointerMove({ pointerId: 3, clientX: 120 });
		ctrl.pointerUp({ pointerId: 3, clientX: 900 });
		expect(commitCount).toBe(1);
		expect(persisted).toEqual({ in: 7, out: 10 });

		persisted = { in: 2, out: 5 };
		commitCount = 0;
		ctrl.pointerDown({ pointerId: 4, clientX: 200, barRect, kind: "move-range" });
		ctrl.pointerUp({ pointerId: 4, clientX: -300 });
		expect(commitCount).toBe(1);
		expect(persisted).toEqual({ in: 0, out: 3 });

		// 4. trim-in and trim-out use final pointerUp clientX with frame snapping (25 fps = 0.04 s/frame)
		persisted = { in: 2, out: 5 };
		commitCount = 0;
		ctrl.pointerDown({ pointerId: 5, clientX: 100, barRect, kind: "trim-in" });
		ctrl.pointerMove({ pointerId: 5, clientX: 110 });
		ctrl.pointerUp({ pointerId: 5, clientX: 150 }); // +50 px = +1.0 s -> in=3.0
		expect(commitCount).toBe(1);
		expect(persisted).toEqual({ in: 3, out: 5 });

		persisted = { in: 2, out: 5 };
		commitCount = 0;
		ctrl.pointerDown({ pointerId: 6, clientX: 250, barRect, kind: "trim-out" });
		ctrl.pointerUp({ pointerId: 6, clientX: 300 }); // +50 px = +1.0 s -> out=6.0
		expect(commitCount).toBe(1);
		expect(persisted).toEqual({ in: 2, out: 6 });

		// 5. Scrub release at new clientX seeks to release coordinate
		seekedTo = null;
		ctrl.pointerDown({ pointerId: 7, clientX: 50, barRect, kind: "scrub" });
		expect(seekedTo).toBeCloseTo(1.0, 6);
		ctrl.pointerUp({ pointerId: 7, clientX: 250 });
		expect(seekedTo).toBeCloseTo(5.0, 6);

		// 6. Click below dragThresholdPx on move-range seeks without committing marks
		persisted = { in: 2, out: 5 };
		commitCount = 0;
		seekedTo = null;
		ctrl.pointerDown({ pointerId: 8, clientX: 150, barRect, kind: "move-range" });
		ctrl.pointerUp({ pointerId: 8, clientX: 151 });
		expect(commitCount).toBe(0);
		expect(persisted).toEqual({ in: 2, out: 5 });
		expect(seekedTo).toBeCloseTo((151 / 500) * 10, 6);

		// 7. Counterexamples: cancel restores origin and second pointer cannot intercept
		persisted = { in: 2, out: 5 };
		ctrl.pointerDown({ pointerId: 9, clientX: 100, barRect, kind: "move-range" });
		ctrl.pointerMove({ pointerId: 9, clientX: 150 });
		expect(ctrl.pointerDown({ pointerId: 10, clientX: 200, barRect, kind: "move-range" })).toBe(false);
		expect(ctrl.pointerMove({ pointerId: 10, clientX: 350 })).toBe(false);
		expect(ctrl.pointerUp({ pointerId: 10, clientX: 350 })).toBe(false);
		expect(ctrl.pointerCancel({ pointerId: 10 })).toBe(false);
		expect(ctrl.pointerCancel({ pointerId: 9 })).toBe(true);
		expect(persisted).toEqual({ in: 2, out: 5 });
	});
});

describe("DATA-REVIEW-05: Native play event generation ownership and autoplay intent consumption", () => {
	test("onMediaPlay before play() resolves consumes autoplay intent once; seek + canplay stays stopped", async () => {
		const asset = makeAsset({ id: "review-source-05", type: "video", duration: 10, fps: 25 });
		useSourceStore.getState().open(asset.id);
		requestPlayOnOpen(asset.id);

		const scheduler = new FakeRafScheduler();
		let playCalls = 0;
		let resolvePlay!: () => void;
		const media = new FakeMediaElement(10);
		media.playImpl = () => {
			media.paused = false;
			playCalls += 1;
			return new Promise<void>((resolve) => {
				resolvePlay = resolve;
			});
		};

		const ctrl = createSourceTransportController({
			asset,
			hasSourceUrl: true,
			getMedia: () => media,
			raf: scheduler.raf,
			caf: scheduler.caf,
			now: scheduler.now,
		});

		ctrl.onCanPlay();
		expect(playCalls).toBe(1);
		// Duplicate canplay while play() is still pending must not trigger a second play()
		ctrl.onCanPlay();
		expect(playCalls).toBe(1);

		// Native "play" event fires BEFORE play() promise resolves
		ctrl.onMediaPlay();
		expect(peekPlayOnOpen(asset.id)).toBe(false);
		expect(ctrl.getSnapshot().mode).toBe("forward");
		expect(ctrl.getSnapshot().activeLoopCount).toBe(1);

		resolvePlay();
		await Promise.resolve();
		await Promise.resolve();

		expect(peekPlayOnOpen(asset.id)).toBe(false);
		expect(ctrl.getSnapshot().mode).toBe("forward");
		expect(ctrl.getSnapshot().activeLoopCount).toBe(1);

		ctrl.seek(3);
		expect(ctrl.getSnapshot().mode).toBe("stopped");
		expect(ctrl.getSnapshot().activeLoopCount).toBe(0);

		ctrl.onCanPlay();
		await Promise.resolve();
		expect(ctrl.getSnapshot().mode).toBe("stopped");
		expect(playCalls).toBe(1);

		ctrl.dispose();
	});

	test("explicit Stop or Seek before play() resolves or before first canplay prevents late autoplay restart", async () => {
		// Case A: stop() called after onMediaPlay but BEFORE play() resolves
		{
			const asset = makeAsset({ id: "review-source-stop-race", type: "video", duration: 10, fps: 25 });
			useSourceStore.getState().open(asset.id);
			requestPlayOnOpen(asset.id);

			const scheduler = new FakeRafScheduler();
			let playCalls = 0;
			let resolvePlay!: () => void;
			const media = new FakeMediaElement(10);
			media.playImpl = () => {
				media.paused = false;
				playCalls += 1;
				return new Promise<void>((resolve) => {
					resolvePlay = resolve;
				});
			};

			const ctrl = createSourceTransportController({
				asset,
				hasSourceUrl: true,
				getMedia: () => media,
				raf: scheduler.raf,
				caf: scheduler.caf,
				now: scheduler.now,
			});

			ctrl.onCanPlay();
			ctrl.onMediaPlay();
			ctrl.stop();
			expect(ctrl.getSnapshot().mode).toBe("stopped");
			expect(ctrl.getSnapshot().activeLoopCount).toBe(0);

			resolvePlay();
			await Promise.resolve();
			await Promise.resolve();
			expect(ctrl.getSnapshot().mode).toBe("stopped");
			expect(ctrl.getSnapshot().activeLoopCount).toBe(0);

			ctrl.onCanPlay();
			await Promise.resolve();
			expect(ctrl.getSnapshot().mode).toBe("stopped");
			expect(playCalls).toBe(1);
			ctrl.dispose();
		}

		// Case B: explicit seek() before initial canplay clears autoplay intent
		{
			const asset = makeAsset({ id: "review-source-early-seek", type: "video", duration: 10, fps: 25 });
			useSourceStore.getState().open(asset.id);
			requestPlayOnOpen(asset.id);

			let playCalls = 0;
			const media = new FakeMediaElement(10);
			media.playImpl = () => {
				playCalls += 1;
				return Promise.resolve();
			};

			const ctrl = createSourceTransportController({
				asset,
				hasSourceUrl: true,
				getMedia: () => media,
			});

			ctrl.seek(4);
			expect(peekPlayOnOpen(asset.id)).toBe(false);
			ctrl.onCanPlay();
			await Promise.resolve();
			expect(ctrl.getSnapshot().mode).toBe("stopped");
			expect(playCalls).toBe(0);
			ctrl.dispose();
		}

		// Case C: initial open-at positioning preserves autoplay intent when preserveAutoplay is set
		{
			const asset = makeAsset({ id: "review-source-open-at", type: "video", duration: 10, fps: 25 });
			useSourceStore.getState().open(asset.id);
			requestPlayOnOpen(asset.id);

			let playCalls = 0;
			const media = new FakeMediaElement(10);
			media.playImpl = () => {
				media.paused = false;
				playCalls += 1;
				return Promise.resolve();
			};

			const ctrl = createSourceTransportController({
				asset,
				hasSourceUrl: true,
				getMedia: () => media,
			});

			ctrl.seek(2.5, { preserveAutoplay: true });
			expect(peekPlayOnOpen(asset.id)).toBe(true);
			expect(ctrl.getSnapshot().time).toBeCloseTo(2.5, 6);
			ctrl.onCanPlay();
			await Promise.resolve();
			expect(playCalls).toBe(1);
			expect(ctrl.getSnapshot().mode).toBe("forward");
			expect(peekPlayOnOpen(asset.id)).toBe(false);
			ctrl.dispose();
		}

		// Case D: onMediaPlay before play() rejection still honors rejection under same generation (no zombie loop)
		{
			const asset = makeAsset({ id: "review-source-reject-after-play", type: "video", duration: 10, fps: 25 });
			useSourceStore.getState().open(asset.id);

			const scheduler = new FakeRafScheduler();
			let rejectPlay!: (reason?: unknown) => void;
			const media = new FakeMediaElement(10);
			media.playImpl = () =>
				new Promise<void>((_, reject) => {
					rejectPlay = reject;
				});

			const ctrl = createSourceTransportController({
				asset,
				hasSourceUrl: true,
				getMedia: () => media,
				raf: scheduler.raf,
				caf: scheduler.caf,
				now: scheduler.now,
			});

			ctrl.play();
			ctrl.onMediaPlay();
			expect(ctrl.getSnapshot().activeLoopCount).toBe(1);

			const decodeErr = new Error("Decode error");
			decodeErr.name = "EncodingError";
			rejectPlay(decodeErr);
			await Promise.resolve();
			await Promise.resolve();

			expect(ctrl.getSnapshot().mode).toBe("stopped");
			expect(ctrl.getSnapshot().activeLoopCount).toBe(0);
			expect(scheduler.pendingCount).toBe(0);
			expect(ctrl.getSnapshot().diagnostics.status).toBe("failed");
			expect(ctrl.getSnapshot().diagnostics.errorKind).toBe("decode");
			ctrl.dispose();
		}
	});
});
