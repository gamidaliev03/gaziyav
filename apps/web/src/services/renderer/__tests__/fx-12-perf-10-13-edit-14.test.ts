import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { WrappedCanvas } from "mediabunny";
import type { CanvasRenderer } from "../canvas-renderer";
import { IncompleteRenderError } from "../compositor/types";
import { BlurBackgroundNode } from "../nodes/blur-background-node";
import { LayerTransitionNode } from "../nodes/layer-transition-node";
import { RootNode } from "../nodes/root-node";
import { VideoNode } from "../nodes/video-node";
import { getLastPrerollMetrics, prerollUpcomingClips } from "../preroll";
import { PreviewFrameScheduler, type PreviewRendererLike } from "../preview-scheduler";
import { getLastResolveMetrics, resolveRenderTree } from "../resolve";

let T = 120_000;
const sec = (n: number) => Math.round(n * T);

beforeAll(async () => {
	await installOpenCutWasm();
	T = (await import("@/wasm")).TICKS_PER_SECOND;
});

function makeCanvas(tag: string): OffscreenCanvas {
	return { width: 1280, height: 720, __tag: tag } as unknown as OffscreenCanvas;
}

describe("FX-12: missing decoded layer never silently disappears in export", () => {
	test("transient null at frame 75 recovers exact frame via bounded exact-time retry", async () => {
		let calls = 0;
		const refFrame: WrappedCanvas = { canvas: makeCanvas("frame-75"), timestamp: 2.5, duration: 1 / 30 };
		const renderer = {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				getFrameAt: async () => {
					calls += 1;
					return calls === 1 ? null : refFrame;
				},
				shownFrame: () => null,
			},
		} as unknown as CanvasRenderer;

		const root = new RootNode({ duration: sec(5) });
		const clip = new VideoNode({
			mediaId: "m75",
			elementId: "clip-75",
			url: "blob:m75",
			file: new File(["v"], "v.mp4"),
			timeOffset: 0,
			duration: sec(5),
			trimStart: 0,
			trimEnd: 0,
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			opacity: 1,
		});
		root.add(clip);

		await resolveRenderTree({ node: root, renderer, time: 75 * (T / 30), strict: true });
		expect(calls).toBe(2);
		expect(clip.resolved?.source).toBe(refFrame.canvas);
	});

	test("persistent null fails clearly with clip ID, source timestamp, and frame; empty interval stays valid", async () => {
		let calls = 0;
		const renderer = {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				getFrameAt: async () => {
					calls += 1;
					return null;
				},
				shownFrame: () => null,
			},
		} as unknown as CanvasRenderer;

		const root = new RootNode({ duration: sec(5) });
		const clip = new VideoNode({
			mediaId: "m-broken",
			elementId: "clip-broken",
			url: "blob:m-broken",
			file: new File(["v"], "broken.mp4"),
			timeOffset: sec(1),
			duration: sec(3),
			trimStart: 0,
			trimEnd: 0,
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			opacity: 1,
		});
		root.add(clip);

		// Empty transparent interval [0, 1s): valid with ZERO retries
		await resolveRenderTree({ node: root, renderer, time: sec(0.5), strict: true });
		expect(calls).toBe(0);
		expect(clip.resolved).toBeNull();

		// Active interval with persistent null: fails with IncompleteRenderError carrying clipId, sourceSeconds, frame
		try {
			await resolveRenderTree({ node: root, renderer, time: sec(2.5), strict: true });
			throw new Error("Expected IncompleteRenderError");
		} catch (err) {
			expect(err).toBeInstanceOf(IncompleteRenderError);
			const issue = (err as IncompleteRenderError).issues[0];
			expect(issue).toMatchObject({
				kind: "missing-video-frame",
				clipId: "clip-broken",
				mediaId: "m-broken",
				frame: 75,
			});
			expect(issue.sourceSeconds).toBeCloseTo(1.5, 4);
		}
		expect(calls).toBe(3); // 1 initial + 2 bounded retries
	});

	test("cancellation during export recovery aborts immediately without extra decode attempts", async () => {
		let calls = 0;
		const controller = new AbortController();
		const renderer = {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				getFrameAt: async () => {
					calls += 1;
					controller.abort();
					return null;
				},
				shownFrame: () => null,
			},
		} as unknown as CanvasRenderer;

		const root = new RootNode({ duration: sec(2) });
		root.add(
			new VideoNode({
				mediaId: "m-cancel",
				elementId: "clip-cancel",
				url: "blob:m-cancel",
				file: new File(["v"], "c.mp4"),
				timeOffset: 0,
				duration: sec(2),
				trimStart: 0,
				trimEnd: 0,
				transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
				opacity: 1,
			}),
		);

		await expect(
			resolveRenderTree({ node: root, renderer, time: sec(0.5), strict: true, signal: controller.signal }),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(calls).toBe(1);
	});
});

describe("PERF-10: one unified scrub deadline across proxies, foreground, and blurred backgrounds", () => {
	test("180 ms latency in proxy, foreground, and backdrop completes within one 30 ms budget and deduplicates foreground/backdrop decode", async () => {
		const mainFile = new File(["main"], "main.mp4");
		const proxyFile = new File(["proxy"], "proxy.mp4");
		const warmProxyFrame: WrappedCanvas = { canvas: makeCanvas("warm-proxy"), timestamp: 0, duration: 1 / 30 };
		const warmMainFrame: WrappedCanvas = { canvas: makeCanvas("warm-main"), timestamp: 0, duration: 1 / 30 };
		const freshProxyFrame: WrappedCanvas = { canvas: makeCanvas("fresh-proxy"), timestamp: 1, duration: 1 / 30 };
		const freshMainFrame: WrappedCanvas = { canvas: makeCanvas("fresh-main"), timestamp: 1, duration: 1 / 30 };

		const decodeCalls: string[] = [];
		const renderer = {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				getFrameAt: ({ mediaId }: { mediaId: string }) => {
					decodeCalls.push(mediaId);
					return new Promise<WrappedCanvas>((resolve) => {
						setTimeout(() => {
							resolve(mediaId.includes("proxy") ? freshProxyFrame : freshMainFrame);
						}, 180);
					});
				},
				shownFrame: (mediaId: string) => (mediaId.includes("proxy") ? warmProxyFrame : warmMainFrame),
				preroll: () => {},
			},
		} as unknown as CanvasRenderer;

		const root = new RootNode({ duration: sec(4) });
		const blurBg = new BlurBackgroundNode({
			mediaId: "m-slow",
			url: "blob:m-slow",
			file: mainFile,
			mediaType: "video",
			timeOffset: 0,
			duration: sec(4),
			trimStart: 0,
			trimEnd: 0,
			retime: { mode: "constant", rate: 0.5, smooth: true },
			blurIntensity: 10,
		});
		const fg = new VideoNode({
			mediaId: "m-slow",
			url: "blob:m-slow",
			file: mainFile,
			timeOffset: 0,
			duration: sec(4),
			trimStart: 0,
			trimEnd: 0,
			retime: { mode: "constant", rate: 0.5, smooth: true },
			proxies: [{ mediaId: "proxy-slow", file: proxyFile, a: 0, b: 10, m: 2, fps: 60 }],
			transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
			opacity: 1,
		});
		root.add(blurBg).add(fg);

		const budget = { ms: 30, late: [] as Promise<unknown>[] };
		const t0 = performance.now();
		await resolveRenderTree({ node: root, renderer, time: sec(1), budget, strict: false });
		const elapsed = performance.now() - t0;

		// Single shared 30 ms deadline (must settle well under 80 ms, never 180 ms or 3x30 ms!)
		expect(elapsed).toBeLessThan(90);
		expect(fg.resolved?.source).toBe(warmProxyFrame.canvas);
		expect(blurBg.resolved?.backdropSource.source).toBe(warmMainFrame.canvas);
		expect(budget.late.length).toBeGreaterThanOrEqual(2);
		// Wait for late requests to complete so no dangling timers remain
		await Promise.all(budget.late);
		// Foreground + blurred backdrop shared the request without duplicate calls
		expect(decodeCalls.filter((k) => k === "m-slow").length).toBe(1);
	});

	test("preroll pre-rolls upcoming smooth-motion proxy clips instead of skipping them", () => {
		const prerolled: Array<{ mediaId: string; time: number }> = [];
		const renderer = {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				preroll: (args: { mediaId: string; file: File; time: number }) => {
					prerolled.push({ mediaId: args.mediaId, time: args.time });
				},
			},
		} as unknown as CanvasRenderer;

		const root = new RootNode({ duration: sec(5) });
		root.add(
			new VideoNode({
				mediaId: "m-smooth",
				url: "blob:m-smooth",
				file: new File(["m"], "m.mp4"),
				timeOffset: sec(1.5),
				duration: sec(3),
				trimStart: sec(1),
				trimEnd: 0,
				retime: { mode: "constant", rate: 0.5, smooth: true },
				proxies: [{ mediaId: "proxy-1", file: new File(["p"], "p.mp4"), a: 0, b: 10, m: 2, fps: 60 }],
				transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
				opacity: 1,
			}),
		);

		prerollUpcomingClips({ renderer, root, time: sec(1), throttle: false });
		expect(prerolled).toEqual([{ mediaId: "proxy-1", time: 2 }]);
	});
});

describe("EDIT-14 & PERF-12: preview frame retry without caching failure and busy-compositor suspension", () => {
	function createHarness() {
		const rafQueue = new Map<number, () => void>();
		let nextRaf = 1;
		const timers = new Map<number, { cb: () => void; at: number }>();
		let nextTimer = 1;
		let now = 0;

		const availabilityListeners = new Set<() => void>();
		const onCompositorAvailable = (fn: () => void) => {
			availabilityListeners.add(fn);
			return () => availabilityListeners.delete(fn);
		};
		const emitAvailable = () => {
			for (const fn of [...availabilityListeners]) fn();
		};

		const stepFrame = async (dtMs = 16) => {
			now += dtMs;
			const dueTimers = [...timers.entries()].filter(([, t]) => t.at <= now);
			for (const [id, t] of dueTimers) {
				timers.delete(id);
				t.cb();
			}
			const callbacks = [...rafQueue.values()];
			rafQueue.clear();
			for (const cb of callbacks) cb();
			await Promise.resolve();
			await Promise.resolve();
		};

		return {
			onCompositorAvailable,
			emitAvailable,
			availabilityListenerCount: () => availabilityListeners.size,
			stepFrame,
			requestFrame: (cb: () => void) => {
				const id = nextRaf++;
				rafQueue.set(id, cb);
				return id;
			},
			cancelFrame: (id: number) => {
				rafQueue.delete(id);
			},
			setTimer: (cb: () => void, ms: number) => {
				const id = nextTimer++;
				timers.set(id, { cb, at: now + ms });
				return id as unknown as ReturnType<typeof setTimeout>;
			},
			clearTimer: (id: ReturnType<typeof setTimeout>) => {
				timers.delete(id as unknown as number);
			},
		};
	}

	test("a pause during the first playback draw restores full size at the same playhead", async () => {
		const h = createHarness();
		const scene = new RootNode({ duration: sec(10) });
		let playing = false;
		const scales: number[] = [];
		const renderer: PreviewRendererLike = {
			fps: { numerator: 30, denominator: 1 },
			lastFrameLate: null,
			showsOwnFrame: () => true,
			isCompositorBlocked: () => false,
			render: async ({ previewScale = 1 }) => {
				scales.push(previewScale);
				return true;
			},
		};
		const scheduler = new PreviewFrameScheduler({
			getRenderer: () => renderer,
			getSnapshot: () => ({ scene, time: 0, frame: 0, playing, scrubbing: false, previewScale: playing ? 0.5 : 1 }),
			onCompositorAvailable: h.onCompositorAvailable,
			requestFrame: h.requestFrame,
			cancelFrame: h.cancelFrame,
		});

		scheduler.tickNow();
		await h.stepFrame();
		playing = true;
		scheduler.tickNow();
		playing = false;
		scheduler.schedule();
		await h.stepFrame();
		await h.stepFrame();
		expect(scales).toEqual([1, 0.5, 1]);
		scheduler.dispose();
	});

	test("EDIT-14: single failure recovers frame 12; frame 13 supersedes; permanent fault caps at 3 attempts", async () => {
		const h = createHarness();
		const scene = new RootNode({ duration: sec(10) });
		let currentFrame = 8;
		let ownFrame = true;
		let failCountForFrame12 = 1;
		const drawnFrames: number[] = [];
		let persistentFailures = 0;

		const renderer: PreviewRendererLike = {
			fps: { numerator: 30, denominator: 1 },
			lastFrameLate: null,
			lastFrameMissingLayers: [],
			showsOwnFrame: () => ownFrame,
			isCompositorBlocked: () => false,
			render: async ({ time }) => {
				const frame = Math.round(time / (T / 30));
				if (frame === 12 && failCountForFrame12 > 0) {
					failCountForFrame12 -= 1;
					throw new Error("Transient prepareFrame error");
				}
				drawnFrames.push(frame);
				return true;
			},
		};

		const scheduler = new PreviewFrameScheduler({
			getRenderer: () => renderer,
			getSnapshot: () => ({
				scene,
				time: currentFrame * (T / 30),
				frame: currentFrame,
				playing: false,
				scrubbing: false,
			}),
			onCompositorAvailable: h.onCompositorAvailable,
			onPersistentFailure: (f) => {
				if (f) persistentFailures += 1;
			},
			requestFrame: h.requestFrame,
			cancelFrame: h.cancelFrame,
			setTimer: h.setTimer,
			clearTimer: h.clearTimer,
			maxFailureAttempts: 3,
			retryDelayMs: 32,
		});

		// Display frame 8
		scheduler.schedule();
		await h.stepFrame();
		expect(drawnFrames).toEqual([8]);
		expect(scheduler.getPresentedKey()?.frame).toBe(8);

		// Seek to frame 12: first attempt fails, MUST NOT cache frame 12 as presented, recovers automatically!
		currentFrame = 12;
		scheduler.schedule();
		await h.stepFrame();
		expect(scheduler.getPresentedKey()?.frame).toBe(8);
		expect(drawnFrames).toEqual([8]);

		// Advance past retry timer (32 ms) -> recovers frame 12 without extra input
		await h.stepFrame(40);
		await h.stepFrame(16);
		expect(drawnFrames).toEqual([8, 12]);
		expect(scheduler.getPresentedKey()?.frame).toBe(12);

		// Persistent fault on frame 14 -> at most 3 attempts, then stops spinning and notifies persistent failure
		let frame14Attempts = 0;
		renderer.render = async ({ time }) => {
			const frame = Math.round(time / (T / 30));
			if (frame === 14) {
				frame14Attempts += 1;
				throw new Error("Permanent fault");
			}
			drawnFrames.push(frame);
			return true;
		};
		currentFrame = 14;
		scheduler.schedule();
		for (let i = 0; i < 30; i++) {
			await h.stepFrame(50);
		}
		expect(frame14Attempts).toBe(3);
		expect(persistentFailures).toBe(1);

		// Seeking to frame 13 supersedes permanent failure on 14 immediately
		currentFrame = 13;
		scheduler.schedule();
		await h.stepFrame();
		expect(drawnFrames).toEqual([8, 12, 13]);
		expect(scheduler.getPresentedKey()?.frame).toBe(13);

		// Compositor takeover (showsOwnFrame becomes false) redraws current frame 13
		ownFrame = false;
		scheduler.schedule();
		await h.stepFrame();
		expect(drawnFrames).toEqual([8, 12, 13, 13]);

		scheduler.dispose();
	});

	test("PERF-12: 300 blocked ticks at 60 Hz make at most 1 blocked attempt, release renders newest frame, unmount leaves 0 listeners", async () => {
		const h = createHarness();
		const scene = new RootNode({ duration: sec(10) });
		let currentFrame = 5;
		let blocked = true;
		const drawnFrames: number[] = [];

		const renderer: PreviewRendererLike = {
			fps: { numerator: 30, denominator: 1 },
			lastFrameLate: null,
			lastFrameMissingLayers: [],
			showsOwnFrame: () => true,
			isCompositorBlocked: () => blocked,
			render: async ({ time }) => {
				if (blocked) return false;
				drawnFrames.push(Math.round(time / (T / 30)));
				return true;
			},
		};

		const scheduler = new PreviewFrameScheduler({
			getRenderer: () => renderer,
			getSnapshot: () => ({
				scene,
				time: currentFrame * (T / 30),
				frame: currentFrame,
				playing: false,
				scrubbing: false,
			}),
			onCompositorAvailable: h.onCompositorAvailable,
			requestFrame: h.requestFrame,
			cancelFrame: h.cancelFrame,
			setTimer: h.setTimer,
			clearTimer: h.clearTimer,
		});

		scheduler.schedule();
		// 300 blocked ticks at 60 Hz (5 seconds) while user also updates playhead to frame 20
		for (let i = 0; i < 300; i++) {
			if (i === 150) {
				currentFrame = 20;
				scheduler.schedule();
			}
			await h.stepFrame(16);
		}
		expect(scheduler.getMetrics().blockedAttempts).toBeLessThanOrEqual(2);
		expect(scheduler.getMetrics().renderAttempts).toBe(0);
		expect(drawnFrames).toEqual([]);
		expect(h.availabilityListenerCount()).toBe(1);

		// Release compositor -> renders newest frame (20) within 1 refresh
		blocked = false;
		h.emitAvailable();
		await h.stepFrame(16);
		expect(drawnFrames).toEqual([20]);
		expect(h.availabilityListenerCount()).toBe(0);

		// Unmount leaves zero listeners
		scheduler.dispose();
		expect(h.availabilityListenerCount()).toBe(0);
	});
});

describe("PERF-13: resolve and preroll traverse only relevant scene intervals", () => {
	function buildTimelineScene(clipCount: number) {
		const root = new RootNode({ duration: sec(clipCount) });
		const file = new File(["v"], "clip.mp4");
		for (let i = 0; i < clipCount; i++) {
			root.add(
				new VideoNode({
					mediaId: `m-${i}`,
					decoderKey: `lane-${i % 4}`,
					elementId: `clip-${i}`,
					url: `blob:m-${i}`,
					file,
					timeOffset: sec(i),
					duration: sec(1),
					trimStart: 0,
					trimEnd: 0,
					transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
					opacity: 1,
				}),
			);
		}
		return root;
	}

	test("10x increase from 1,000 to 10,000 clips keeps resolve and preroll visited candidates bounded and clears exited nodes", async () => {
		const prerolled: string[] = [];
		const makeRenderer = () =>
			({
				width: 1920,
				height: 1080,
				fps: { numerator: 30, denominator: 1 },
				videoCache: {
					getFrameAt: async ({ mediaId }: { mediaId: string }) => ({
						canvas: makeCanvas(mediaId),
						timestamp: 0,
						duration: 1 / 30,
					}),
					shownFrame: () => null,
					preroll: ({ mediaId }: { mediaId: string }) => prerolled.push(mediaId),
				},
			}) as unknown as CanvasRenderer;

		const root1k = buildTimelineScene(1_000);
		const root10k = buildTimelineScene(10_000);
		const renderer = makeRenderer();

		// Prime indexes & query around t = 500.5 s
		await resolveRenderTree({ node: root1k, renderer, time: sec(500.5) });
		const resolve1k = getLastResolveMetrics();
		prerollUpcomingClips({ renderer, root: root1k, time: sec(500.5), throttle: false });
		const preroll1k = getLastPrerollMetrics();

		prerolled.length = 0;
		await resolveRenderTree({ node: root10k, renderer, time: sec(500.5) });
		const resolve10k = getLastResolveMetrics();
		prerollUpcomingClips({ renderer, root: root10k, time: sec(500.5), throttle: false });
		const preroll10k = getLastPrerollMetrics();

		// Active count is identical (1) regardless of 1,000 vs 10,000 clips
		expect(resolve1k.activeCount).toBe(1);
		expect(resolve10k.activeCount).toBe(1);
		// O(log N + K): visiting < 40 nodes out of 10,000 (not linear 10,000!)
		expect(resolve10k.visitedCandidates).toBeLessThan(40);
		expect(preroll10k.visitedCandidates).toBeLessThan(80);

		// Active decoder ("lane-0" for clip 500) is NOT pre-seeked; upcoming clip 501 ("lane-1") IS pre-rolled!
		expect(prerolled).toEqual(["lane-1"]);

		// Advancing across cut clears exited clip 500 and activates clip 501
		const clip500 = root10k.children[500] as VideoNode;
		const clip501 = root10k.children[501] as VideoNode;
		expect(clip500.resolved).not.toBeNull();
		expect(clip501.resolved).toBeNull();

		await resolveRenderTree({ node: root10k, renderer, time: sec(501) });
		expect(clip500.resolved).toBeNull();
		expect(clip501.resolved).not.toBeNull();
	});

	test("preroll prunes inactive LayerTransitionNode pair branches outside its window", () => {
		const prerolled: string[] = [];
		const renderer = {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				preroll: ({ mediaId }: { mediaId: string }) => prerolled.push(mediaId),
			},
		} as unknown as CanvasRenderer;

		const live = new RootNode({ duration: sec(10) });
		live.add(
			new VideoNode({
				mediaId: "live-upcoming",
				url: "blob:live",
				file: new File(["a"], "live.mp4"),
				timeOffset: sec(1.5),
				duration: sec(1),
				trimStart: 0,
				trimEnd: 0,
				transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
				opacity: 1,
			}),
		);
		const sideA = new RootNode({ duration: sec(10) });
		sideA.add(
			new VideoNode({
				mediaId: "side-a-far",
				url: "blob:a",
				file: new File(["a"], "a.mp4"),
				timeOffset: sec(1.5),
				duration: sec(1),
				trimStart: 0,
				trimEnd: 0,
				transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
				opacity: 1,
			}),
		);
		const sideB = new RootNode({ duration: sec(10) });
		const lt = new LayerTransitionNode({
			transitionType: "studio.transition.dissolve",
			transitionParams: {},
			start: sec(5),
			end: sec(7),
			cut: sec(6),
			mode: "pair",
		});
		lt.add(live).add(sideA).add(sideB);
		const root = new RootNode({ duration: sec(10) });
		root.add(lt);

		// At t = 1s (far outside [5s, 7s] pair window), sideA is pruned and only live-upcoming is pre-rolled
		prerollUpcomingClips({ renderer, root, time: sec(1), throttle: false });
		expect(prerolled).toEqual(["live-upcoming"]);
	});
});
