import { describe, expect, mock, test } from "bun:test";
import type { WrappedCanvas } from "mediabunny";

// Track every opened file and disposal
const openedFiles: string[] = [];
const disposedFiles: string[] = [];

mock.module("mediabunny", () => ({
	VideoSampleSink: class FakeVideoSampleSink {},
	EncodedPacketSink: class FakeEncodedPacketSink {},
}));

mock.module("@/services/video-cache/decoder-config", () => ({
	openVideoForDecoding: async (file: File) => {
		openedFiles.push(file.name);
		// Small async open delay so relink races can hit mid-open too
		await new Promise((r) => setTimeout(r, 2));
		return {
			input: { dispose: () => disposedFiles.push(file.name) },
			track: { displayWidth: 64, displayHeight: 64, rotation: 0 },
			alpha: false,
		};
	},
	reportDecodeFailure: () => {},
}));

const { VideoCache } = await import("../service");

function createBusySink(key: string, file: File) {
	return {
		key,
		file,
		input: { dispose: () => disposedFiles.push(`${key}:${file.name}`) },
		samples: {} as never,
		packets: {} as never,
		sourceWidth: 64,
		sourceHeight: 64,
		width: 64,
		height: 64,
		rotation: 0,
		alpha: false,
		pool: [null, null, null],
		poolIndex: 0,
		iterator: null,
		lastTime: -1,
		currentFrame: null,
		nextSample: null,
		prefetching: false,
		prefetchPromise: null,
		lastUsed: performance.now(),
		back: null,
	};
}

describe("PERF-01: queued decoders never revive an old file after relink", () => {
	test("100 randomized relink & slot-release permutations never revive redFile and always return greenFile", async () => {
		const redFile = new File(["red"], "red.mp4", { type: "video/mp4" });
		const greenFile = new File(["green"], "green.mp4", { type: "video/mp4" });

		// Deterministic PRNG for reproducible 100-run stress
		let seed = 0x1337c0de;
		const nextRand = () => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return seed / 0xffffffff;
		};

		for (let run = 0; run < 100; run++) {
			openedFiles.length = 0;
			const cache = new VideoCache();
			const internal = cache as unknown as {
				sinks: Map<string, ReturnType<typeof createBusySink>>;
				inFlight: Map<string, number>;
				resolveFrame: (args: { sinkData: { file?: File; key: string }; time: number }) => Promise<WrappedCanvas | null>;
			};

			// Return a frame tagged with the sink's actual file name
			internal.resolveFrame = async ({ sinkData, time }) => ({
				canvas: { width: 64, height: 64, __color: sinkData.file?.name ?? "unknown" } as unknown as OffscreenCanvas,
				timestamp: time,
				duration: 1 / 30,
			});

			// Occupy all decoder slots (default budget >= 6; fill 8 busy in-flight slots to force admission wait)
			const busyKeys = Array.from({ length: 8 }, (_, i) => `busy-${i}`);
			for (const k of busyKeys) {
				internal.sinks.set(k, createBusySink(k, new File([k], `${k}.mp4`)));
				internal.inFlight.set(k, 1);
			}

			// Queue redFile on primary key AND alternate lane (#b)
			const redPrimary = cache.getFrameResult({ mediaId: "m", file: redFile, time: 1 });
			const redLaneB = cache.getFrameResult({ mediaId: "m#b", file: redFile, time: 1 });

			// Randomized delay before relink + slot release
			const relinkDelay = Math.floor(nextRand() * 4);
			const releaseDelay = Math.floor(nextRand() * 4);
			if (relinkDelay > 0) await new Promise((r) => setTimeout(r, relinkDelay));

			// Relink mediaId "m" -> clearVideo BEFORE/ON relink
			cache.clearVideo({ mediaId: "m" });

			if (releaseDelay > 0) await new Promise((r) => setTimeout(r, releaseDelay));
			// Release busy slots
			for (const k of busyKeys) {
				internal.inFlight.delete(k);
				internal.sinks.delete(k);
			}

			// Request same timestamp with replacement greenFile
			const greenPrimary = cache.getFrameResult({ mediaId: "m", file: greenFile, time: 1 });
			const greenLaneB = cache.getFrameResult({ mediaId: "m#b", file: greenFile, time: 1 });

			const [oldA, oldB, newA, newB] = await Promise.all([redPrimary, redLaneB, greenPrimary, greenLaneB]);

			// Every obsolete waiter must cancel/resolve empty (never return red)
			expect(oldA.frame).toBeNull();
			expect(oldB.frame).toBeNull();
			expect(oldA.status).toBe("cancelled");
			expect(oldB.status).toBe("cancelled");

			// Every replacement request must receive green
			expect(newA.status).toBe("ok");
			expect(newB.status).toBe("ok");
			expect((newA.frame?.canvas as unknown as { __color: string }).__color).toBe("green.mp4");
			expect((newB.frame?.canvas as unknown as { __color: string }).__color).toBe("green.mp4");

			// No stale red sink in cache
			expect(internal.sinks.get("m")?.file).toBe(greenFile);
			expect(internal.sinks.get("m#b")?.file).toBe(greenFile);
			expect(openedFiles).not.toContain("red.mp4");

			// All in-flight reservations return to baseline
			const stats = cache.getStats();
			expect(stats.inFlight).toBe(0);
			expect(stats.pendingInits).toBe(0);
			expect(stats.queuedWaiters).toBe(0);
		}
	});

	test("clearAll aborts queued admission waiters cleanly on project close and returns reservations to zero", async () => {
		const cache = new VideoCache();
		const internal = cache as unknown as {
			sinks: Map<string, ReturnType<typeof createBusySink>>;
			inFlight: Map<string, number>;
		};
		for (let i = 0; i < 8; i++) {
			const k = `busy-${i}`;
			internal.sinks.set(k, createBusySink(k, new File([k], `${k}.mp4`)));
			internal.inFlight.set(k, 1);
		}
		const queued = cache.getFrameResult({
			mediaId: "closing-clip",
			file: new File(["old"], "closing.mp4"),
			time: 2,
		});
		await new Promise((r) => setTimeout(r, 5));
		expect(cache.getStats().queuedWaiters).toBeGreaterThan(0);

		cache.clearAll();
		const result = await queued;
		expect(result.status).toBe("cancelled");
		expect(result.frame).toBeNull();
		expect(cache.getStats().queuedWaiters).toBe(0);
		expect(cache.getStats().pendingInits).toBe(0);
	});

	test("AbortSignal cancels a queued request immediately", async () => {
		const cache = new VideoCache();
		const controller = new AbortController();
		controller.abort();
		const res = await cache.getFrameResult({
			mediaId: "aborted",
			file: new File(["x"], "x.mp4"),
			time: 0,
			signal: controller.signal,
		});
		expect(res.status).toBe("cancelled");
		expect(res.frame).toBeNull();
	});
});
