import {
	EncodedPacketSink,
	VideoSampleSink,
	type Input,
	type Rotation,
	type VideoSample,
	type WrappedCanvas,
} from "mediabunny";
import { openVideoForDecoding, reportDecodeFailure } from "./decoder-config";
import { byTier } from "@/platform/hardware-client";
import { budgetLimit, joinBudget, noteUse, type BudgetMember } from "@/platform/memory-budget";
import { backCapacity, findBackFrame, isReverseStep } from "./back-frames";
import { forgetThumbnails } from "./thumbnails";

export type VideoDecodeStatus = "ok" | "inactive" | "no-sample" | "pending" | "cancelled" | "failed";

export type VideoFrameResult =
	| { status: "ok"; frame: WrappedCanvas }
	| { status: "no-sample" | "pending" | "cancelled" | "failed"; frame: null; reason?: string; error?: unknown };

interface RevisionSnapshot {
	keyGen: number;
	allEpoch: number;
	mediaRevs: ReadonlyArray<readonly [string, number]>;
}

interface VideoSinkData {
	/** The decoder key (failures are reported under it). */
	key: string;
	/** File identity this sink was opened for (prevents stale reuse across relinks). */
	file?: File;
	input: Input;
	samples: VideoSampleSink;
	/** Key-frame lookups (sample table only, no data read) to choose between decoding on and seeking. */
	packets: EncodedPacketSink;
	/** The track's display size; width/height are the frame canvases' (capped by maxDecodeSize). */
	sourceWidth: number;
	sourceHeight: number;
	width: number;
	height: number;
	rotation: Rotation;
	alpha: boolean;
	/** Canvases the frames are drawn into, reused in turn (the compositor uploads them right away). */
	pool: Array<HTMLCanvasElement | OffscreenCanvas | null>;
	poolIndex: number;
	iterator: AsyncGenerator<VideoSample, void, unknown> | null;
	/** Timestamp of the last sample taken from the iterator: where the decoder stands. */
	lastTime: number;
	currentFrame: WrappedCanvas | null;
	/** The sample after currentFrame, decoded ahead and not drawn yet (drawn only if it is shown). */
	nextSample: VideoSample | null;
	prefetching: boolean;
	prefetchPromise: Promise<void> | null;
	lastUsed: number;
	/** Playing backwards (back-frames.ts): the frames of the group just behind, drawn, in time order. */
	back: WrappedCanvas[] | null;
	/** Most recent decode error observed during resolveFrame (cleared on each attempt). */
	lastDecodeError?: unknown;
}

/** Decoders not used for this long are closed (VideoToolbox sessions are scarce). */
const IDLE_SINK_TTL_MS = 10_000;
/** An 8 GB Mac (platform/hardware.ts "base") keeps fewer decoders open, and not as long: each holds frames in memory. */
const idleSinkTtlMs = () => byTier({ base: 5_000, standard: IDLE_SINK_TTL_MS, pro: IDLE_SINK_TTL_MS });
/** At most this many live decoders (platform/memory-budget.ts «video.decoders»: 3 on an 8 GB Mac, 6 on 16 GB); the least
 * recently used idle one is closed first. */
const maxLiveSinks = () => budgetLimit("video.decoders");
/** A sink used within this window is considered busy and never evicted. */
const BUSY_WINDOW_MS = 1_000;
/** Over the memory budget, a decoder not drawn for this long may close too (the frames on screen keep theirs). */
const RECENT_FRAME_MS = 150;
/** Over the decoder budget, how long a new decoder waits for a busy one to free. */
const OPEN_WAIT_MS = 400;
/**
 * A target this close ahead of the decoder is reached by decoding on. Farther ahead, the decoder decodes on only
 * when the target's key frame is behind it (same group of pictures); otherwise it seeks to that key frame and skips
 * everything in between (decoding on through 2 s of 4K frames, each one drawn, froze the preview for up to 300 ms).
 */
const DECODE_ON_MAX_S = 0.25;
/** Timestamps closer than this are the same moment (container rounding). */
const TIME_EPS = 1e-4;
/** Memory the frames kept for playing backwards may take, all decoders together («video.back»: an 8 GB Mac keeps a third). */
const backBudgetBytes = () => budgetLimit("video.back");

export class VideoCache {
	private sinks = new Map<string, VideoSinkData>();
	private initPromises = new Map<string, Promise<void>>();
	private initFiles = new Map<string, File>();
	/** The latest File identity for a key while requests are in flight, including before admission starts. */
	private requestFiles = new Map<string, File>();
	private frameChain = new Map<string, Promise<unknown>>();
	private seekGenerations = new Map<string, number>();
	/** Bumped when a decoder of a key is closed: the one opening meanwhile is of a file that is gone — it does not come back. */
	private generations = new Map<string, number>();
	/** Per-mediaId revision bumped on clearVideo so even queued/unregistered lane waiters are invalidated. */
	private mediaRevisions = new Map<string, number>();
	/** Global epoch bumped on clearAll to invalidate every queued waiter across all keys. */
	private clearAllEpoch = 0;
	/** Waiters sleeping in decoder admission, aborted immediately on invalidation. */
	private admissionWaiters = new Map<string, Set<AbortController>>();
	/**
	 * Frame requests in flight per decoder (polish3, 11.11). An eviction must never close a decoder a frame is being
	 * read from: the main clip's request closed the B-roll's decoder (idle > 10 s) between the B-roll's own ensureSink
	 * and its read, the B-roll's request came back empty and the paused preview showed the picture without the B-roll.
	 */
	private inFlight = new Map<string, number>();
	private lastEvictionCheck = 0;
	private maxDecodeSize: { width: number; height: number } | null = null;
	private readonly prefetchEnabled: boolean;

	constructor(options?: { prefetch?: boolean }) {
		this.prefetchEnabled = options?.prefetch ?? true;
	}

	private snapshotRevision(key: string): RevisionSnapshot {
		return {
			keyGen: this.generations.get(key) ?? 0,
			allEpoch: this.clearAllEpoch,
			mediaRevs: mediaIdsForKey(key).map((id) => [id, this.mediaRevisions.get(id) ?? 0] as const),
		};
	}

	private isRevisionStale(key: string, snap: RevisionSnapshot): boolean {
		if (this.clearAllEpoch !== snap.allEpoch) return true;
		if ((this.generations.get(key) ?? 0) !== snap.keyGen) return true;
		for (const [id, rev] of snap.mediaRevs) {
			if ((this.mediaRevisions.get(id) ?? 0) !== rev) return true;
		}
		return false;
	}

	private registerAdmissionWaiter(key: string, externalSignal?: AbortSignal): { controller: AbortController; detach: () => void } {
		const controller = new AbortController();
		let set = this.admissionWaiters.get(key);
		if (!set) {
			set = new Set();
			this.admissionWaiters.set(key, set);
		}
		set.add(controller);
		const onExternalAbort = () => controller.abort();
		if (externalSignal) {
			if (externalSignal.aborted) controller.abort();
			else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
		}
		return {
			controller,
			detach: () => {
				externalSignal?.removeEventListener("abort", onExternalAbort);
				const current = this.admissionWaiters.get(key);
				if (current) {
					current.delete(controller);
					if (current.size === 0) this.admissionWaiters.delete(key);
				}
			},
		};
	}

	private abortAdmissionWaiters(key: string): void {
		const waiters = this.admissionWaiters.get(key);
		if (!waiters) return;
		this.admissionWaiters.delete(key);
		for (const waiter of waiters) waiter.abort();
	}

	/**
	 * Frames no larger than needed to cover this size (the preview's picture on screen).
	 * A 4K phone clip in a 1080x1920 project is drawn at 1080x1920: 4x fewer
	 * pixels to draw, copy and upload every frame. Export keeps full size.
	 * Decoders stay open: only the frame canvases change size (the next frame is decoded anew).
	 */
	setMaxDecodeSize(size: { width: number; height: number } | null): boolean {
		const same =
			size === this.maxDecodeSize ||
			(size &&
				this.maxDecodeSize &&
				size.width === this.maxDecodeSize.width &&
				size.height === this.maxDecodeSize.height);
		if (same) return false;
		this.maxDecodeSize = size;
		let resized = false;
		for (const sinkData of this.sinks.values()) {
			const next = this.getFrameSize(sinkData.sourceWidth, sinkData.sourceHeight);
			if (next.width === sinkData.width && next.height === sinkData.height) continue;
			sinkData.width = next.width;
			sinkData.height = next.height;
			sinkData.pool = [null, null, null];
			sinkData.poolIndex = 0;
			// The shown frame has the old size: the next request decodes it again.
			sinkData.currentFrame = null;
			sinkData.nextSample?.close();
			sinkData.nextSample = null;
			sinkData.back = null;
			resized = true;
		}
		return resized;
	}

	/**
	 * Pre-roll: open the decoder of a clip that starts soon and decode its first
	 * frame, so the cut doesn't stall playback. Errors are ignored here; the
	 * real render reports them.
	 */
	preroll({
		mediaId,
		file,
		time,
	}: {
		mediaId: string;
		file: File;
		time: number;
	}): void {
		const existing = this.sinks.get(mediaId);
		if (existing?.file === file && existing.currentFrame && this.isFrameValid({ frame: existing.currentFrame, time })) {
			// Ready for the cut: keep it from being closed as idle (after a long pause it was, and the cut froze).
			existing.lastUsed = performance.now();
			return;
		}
		// Speculative work must not join or supersede a real frame request. A slow
		// decode can span several 250ms preroll checks; the next check will try
		// again after it finishes, without filling the same decoder's seek queue.
		if (this.initPromises.has(mediaId) || this.inFlight.has(mediaId)) return;
		void this.getFrameAt({ mediaId, file, time }).catch(() => {});
	}

	/** The frame this decoder shows now (its last decoded one), without decoding: null when it has none yet or file mismatches. */
	shownFrame(mediaId: string, expectedFile?: File): WrappedCanvas | null {
		const sink = this.sinks.get(mediaId);
		if (!sink) return null;
		if (expectedFile !== undefined && sink.file !== undefined && sink.file !== expectedFile) {
			return null;
		}
		return sink.currentFrame ?? null;
	}

	async getFrameResult({
		mediaId,
		file,
		time,
		signal,
	}: {
		mediaId: string;
		file: File;
		time: number;
		signal?: AbortSignal;
	}): Promise<VideoFrameResult> {
		if (signal?.aborted) {
			return { status: "cancelled", frame: null, reason: "aborted" };
		}
		// Claim this File before any await, even when its decoder is only queued for admission. A replacement
		// must invalidate the old opening/waiting request before either can publish a sink for this same key.
		const previousFile = this.requestFiles.get(mediaId) ?? this.sinks.get(mediaId)?.file;
		if (previousFile !== undefined && previousFile !== file) this.closeSink({ key: mediaId });
		this.requestFiles.set(mediaId, file);
		// In flight from the first line (before any await): a parallel request's eviction leaves this decoder alone.
		this.inFlight.set(mediaId, (this.inFlight.get(mediaId) ?? 0) + 1);
		// The decoder's revision when the request started: one closed/relinked since then is not revived for this request.
		const revision = this.snapshotRevision(mediaId);
		try {
			return await this.frameResultAt({ mediaId, file, time, revision, signal });
		} catch (error) {
			return { status: "failed", frame: null, reason: "open", error };
		} finally {
			const left = (this.inFlight.get(mediaId) ?? 1) - 1;
			if (left > 0) this.inFlight.set(mediaId, left);
			else {
				this.inFlight.delete(mediaId);
				this.requestFiles.delete(mediaId);
			}
		}
	}

	async getFrameAt({
		mediaId,
		file,
		time,
		signal,
	}: {
		mediaId: string;
		file: File;
		time: number;
		signal?: AbortSignal;
	}): Promise<WrappedCanvas | null> {
		const result = await this.getFrameResult({ mediaId, file, time, signal });
		if (result.status === "failed" && result.reason === "open" && result.error !== undefined) {
			throw result.error;
		}
		return result.frame;
	}

	private async frameResultAt({
		mediaId,
		file,
		time,
		revision,
		signal,
	}: {
		mediaId: string;
		file: File;
		time: number;
		revision: RevisionSnapshot;
		signal?: AbortSignal;
	}): Promise<VideoFrameResult> {
		const activeRevision = revision;

		const ensured = await this.ensureSink({ mediaId, file, revision: activeRevision, signal });
		if (!ensured || signal?.aborted || this.isRevisionStale(mediaId, activeRevision)) {
			return { status: "cancelled", frame: null, reason: signal?.aborted ? "aborted" : "invalidated" };
		}

		let sinkData = this.sinks.get(mediaId);
		// Closed between its opening and this read (memory pressure): opened again, once — unless it was
		// invalidated (file replaced / media gone): then nothing is opened for it.
		if (!sinkData) {
			if (signal?.aborted || this.isRevisionStale(mediaId, activeRevision)) {
				return { status: "cancelled", frame: null, reason: "invalidated" };
			}
			const reopened = await this.ensureSink({ mediaId, file, revision: activeRevision, signal });
			if (!reopened || signal?.aborted || this.isRevisionStale(mediaId, activeRevision)) {
				return { status: "cancelled", frame: null, reason: "invalidated" };
			}
			sinkData = this.sinks.get(mediaId);
		}
		if (!sinkData) {
			return { status: "cancelled", frame: null, reason: "missing-sink" };
		}
		if (sinkData.file !== undefined && sinkData.file !== file) {
			return { status: "cancelled", frame: null, reason: "file-mismatch" };
		}
		sinkData.lastUsed = performance.now();
		this.evictIdleSinks({ keep: mediaId });

		const generation = (this.seekGenerations.get(mediaId) ?? 0) + 1;
		this.seekGenerations.set(mediaId, generation);

		const ownedSink = sinkData;
		const previous = this.frameChain.get(mediaId) ?? Promise.resolve();
		const current: Promise<VideoFrameResult> = previous.then(async (): Promise<VideoFrameResult> => {
			if (
				signal?.aborted ||
				this.isRevisionStale(mediaId, activeRevision) ||
				this.sinks.get(mediaId) !== ownedSink ||
				(ownedSink.file !== undefined && ownedSink.file !== file)
			) {
				return { status: "cancelled", frame: null, reason: signal?.aborted ? "aborted" : "invalidated" };
			}
			if (this.seekGenerations.get(mediaId) !== generation) {
				return ownedSink.currentFrame
					? { status: "ok", frame: ownedSink.currentFrame }
					: { status: "cancelled", frame: null, reason: "superseded-seek" };
			}
			ownedSink.lastDecodeError = undefined;
			const frame = await this.resolveFrame({ sinkData: ownedSink, time });
			if (
				signal?.aborted ||
				this.isRevisionStale(mediaId, activeRevision) ||
				this.sinks.get(mediaId) !== ownedSink ||
				(ownedSink.file !== undefined && ownedSink.file !== file)
			) {
				return { status: "cancelled", frame: null, reason: signal?.aborted ? "aborted" : "invalidated" };
			}
			if (frame) {
				return { status: "ok", frame };
			}
			if (ownedSink.lastDecodeError !== undefined) {
				return { status: "failed", frame: null, reason: "decode", error: ownedSink.lastDecodeError };
			}
			return { status: "no-sample", frame: null, reason: "empty" };
		});
		const chained = current.catch(() => {});
		this.frameChain.set(mediaId, chained);
		return current;
	}

	private async resolveFrame({
		sinkData,
		time,
	}: {
		sinkData: VideoSinkData;
		time: number;
	}): Promise<WrappedCanvas | null> {
		if (sinkData.prefetching && sinkData.prefetchPromise) {
			await sinkData.prefetchPromise;
		}

		const next = sinkData.nextSample;
		if (next && this.isSampleValid({ sample: next, time })) {
			sinkData.nextSample = null;
			sinkData.currentFrame = this.draw({ sinkData, sample: next });
			this.startPrefetch({ sinkData });
			return sinkData.currentFrame;
		}

		const current = sinkData.currentFrame;
		// The shown frame is still right: inside its duration, or before the next one (variable frame rate gaps).
		if (
			current &&
			(this.isFrameValid({ frame: current, time }) ||
				(next && time >= current.timestamp - TIME_EPS && time < next.timestamp - TIME_EPS))
		) {
			this.startPrefetch({ sinkData });
			return current;
		}

		const backward = await this.backwardFrame({ sinkData, time });
		if (backward) return backward;

		if (sinkData.iterator && (await this.shouldDecodeOn({ sinkData, time }))) {
			const frame = await this.decodeOnTo({ sinkData, time });
			if (frame) {
				this.startPrefetch({ sinkData });
				return frame;
			}
		}

		const frame = await this.seekToTime({ sinkData, time });
		if (frame) this.startPrefetch({ sinkData });
		return frame;
	}

	/**
	 * Playing backwards: the frame from the kept group, or — a step just behind the frame on screen — the group decoded
	 * once from its key frame up to that frame and kept (back-frames.ts). Null: not a backward step; any other request
	 * lets the kept frames go.
	 */
	private async backwardFrame({ sinkData, time }: { sinkData: VideoSinkData; time: number }): Promise<WrappedCanvas | null> {
		const kept = sinkData.back ? findBackFrame(sinkData.back, time, TIME_EPS) : null;
		if (kept) {
			sinkData.currentFrame = kept;
			return kept;
		}
		const shown = sinkData.currentFrame?.timestamp ?? null;
		const frameDuration = sinkData.currentFrame?.duration ?? 0;
		if (!isReverseStep({ shown, frameDuration, time, eps: TIME_EPS }) || shown === null) {
			sinkData.back = null;
			return null;
		}
		let start = time;
		try {
			const key = await sinkData.packets.getKeyPacket(time, { metadataOnly: true });
			if (key) start = key.timestamp;
		} catch {}
		if (sinkData.prefetching && sinkData.prefetchPromise) await sinkData.prefetchPromise;
		// The decoder goes back to the key frame: the forward iterator and its frame decoded ahead are dropped.
		await this.dropIterator({ sinkData });
		const capacity = backCapacity({ width: sinkData.width, height: sinkData.height, budgetBytes: backBudgetBytes() });
		const onScreen = sinkData.currentFrame?.canvas;
		const spare = (sinkData.back ?? []).map((f) => f.canvas).filter((c) => c !== onScreen && c.width === sinkData.width && c.height === sinkData.height);
		const frames: WrappedCanvas[] = [];
		const iterator = sinkData.samples.samples(start, shown);
		try {
			for await (const sample of iterator) {
				if (sample.timestamp >= shown - TIME_EPS) {
					sample.close();
					break;
				}
				// a group longer than the memory allows: only its last frames (the next ones played) are kept
				if (frames.length >= capacity) {
					const old = frames.shift();
					if (old && old.canvas !== onScreen) spare.push(old.canvas);
				}
				frames.push(this.drawInto({ sinkData, sample, canvas: spare.pop() ?? null }));
			}
		} catch (error) {
			reportDecodeFailure({ mediaId: sinkData.key, time, stage: "decode", error });
		} finally {
			await iterator.return().catch(() => {});
		}
		sinkData.back = frames.length ? frames : null;
		sinkData.lastTime = -1;
		// the others' stores give way first (least recently used decoder first)
		this.backMember.shrink(backBudgetBytes(), sinkData);
		noteUse(this.backMember);
		const frame = findBackFrame(frames, time, TIME_EPS);
		if (frame) sinkData.currentFrame = frame;
		return frame;
	}

	private isFrameValid({
		frame,
		time,
	}: {
		frame: WrappedCanvas;
		time: number;
	}): boolean {
		return time >= frame.timestamp - TIME_EPS && time < frame.timestamp + frame.duration - TIME_EPS;
	}

	private isSampleValid({ sample, time }: { sample: VideoSample; time: number }): boolean {
		return time >= sample.timestamp - TIME_EPS && time < sample.timestamp + sample.duration - TIME_EPS;
	}

	/** Decode on (ahead, same group of pictures) or seek (behind, or a key frame lies between). */
	private async shouldDecodeOn({ sinkData, time }: { sinkData: VideoSinkData; time: number }): Promise<boolean> {
		const position = sinkData.nextSample?.timestamp ?? sinkData.lastTime;
		if (time < position - TIME_EPS) return false;
		if (time - position <= DECODE_ON_MAX_S) return true;
		try {
			const key = await sinkData.packets.getKeyPacket(time, { metadataOnly: true });
			return !key || key.timestamp <= position + TIME_EPS;
		} catch {
			return false;
		}
	}

	/** Takes samples from the iterator up to `time`; the skipped ones are closed undrawn. */
	private async decodeOnTo({
		sinkData,
		time,
	}: {
		sinkData: VideoSinkData;
		time: number;
	}): Promise<WrappedCanvas | null> {
		const iterator = sinkData.iterator;
		if (!iterator) return null;

		let best: VideoSample | null = null;
		try {
			while (true) {
				let sample = sinkData.nextSample;
				sinkData.nextSample = null;
				if (!sample) {
					const result = await iterator.next();
					if (result.done || !result.value) break;
					sample = result.value;
					if (sinkData.iterator !== iterator) {
						sample.close();
						best?.close();
						return null;
					}
					sinkData.lastTime = sample.timestamp;
				}

				if (sample.timestamp > time + TIME_EPS) {
					// Past `time` (a frame-rate gap): the previous sample is the picture; this one is kept for next.
					if (best) {
						sinkData.nextSample = sample;
					} else {
						best = sample;
					}
					break;
				}
				best?.close();
				best = sample;
				if (this.isSampleValid({ sample, time })) break;
			}
		} catch (error) {
			// The iterator is restarted (a seek) on the next request.
			sinkData.lastDecodeError = error;
			reportDecodeFailure({ mediaId: sinkData.key, time, stage: "decode", error });
			best?.close();
			await this.dropIterator({ sinkData });
			return null;
		}

		if (!best) return null;
		sinkData.currentFrame = this.draw({ sinkData, sample: best });
		return sinkData.currentFrame;
	}

	private async seekToTime({
		sinkData,
		time,
	}: {
		sinkData: VideoSinkData;
		time: number;
	}): Promise<WrappedCanvas | null> {
		try {
			if (sinkData.prefetching && sinkData.prefetchPromise) {
				await sinkData.prefetchPromise;
			}
			await this.dropIterator({ sinkData });

			// Single-frame callers (still frames, export cover thumbnails) disable prefetch: use getSample(time) so
			// mediabunny never buffers extra lookahead VideoSamples that get abandoned on immediate dispose.
			if (!this.prefetchEnabled) {
				const sample = await sinkData.samples.getSample(time);
				if (sample) {
					sinkData.lastTime = sample.timestamp;
					sinkData.currentFrame = this.draw({ sinkData, sample });
					return sinkData.currentFrame;
				}
				return null;
			}

			// Starts at the key frame before `time` and skips the samples before it without drawing them.
			const iterator = sinkData.samples.samples(time);
			sinkData.iterator = iterator;
			sinkData.lastTime = time;

			const { value: sample } = await iterator.next();
			if (sample) {
				if (sinkData.iterator !== iterator) {
					sample.close();
					return null;
				}
				sinkData.lastTime = sample.timestamp;
				sinkData.currentFrame = this.draw({ sinkData, sample });
				return sinkData.currentFrame;
			}
		} catch (error) {
			sinkData.lastDecodeError = error;
			reportDecodeFailure({ mediaId: sinkData.key, time, stage: "decode", error });
		}

		return null;
	}

	private releaseNextSample(sinkData: VideoSinkData): void {
		const sample = sinkData.nextSample;
		sinkData.nextSample = null;
		try { sample?.close(); } catch {}
	}

	private dropIterator({ sinkData }: { sinkData: VideoSinkData }): Promise<unknown> {
		this.releaseNextSample(sinkData);
		const iterator = sinkData.iterator;
		sinkData.iterator = null;
		if (!iterator) return Promise.resolve();
		try { return iterator.return().catch(() => {}); } catch { return Promise.resolve(); }
	}

	/** Draws a sample into the next pool canvas (contain fit, track rotation) and closes the sample. */
	private draw({ sinkData, sample }: { sinkData: VideoSinkData; sample: VideoSample }): WrappedCanvas {
		const index = sinkData.poolIndex;
		sinkData.poolIndex = (sinkData.poolIndex + 1) % sinkData.pool.length;
		const drawn = this.drawInto({ sinkData, sample, canvas: sinkData.pool[index] });
		sinkData.pool[index] = drawn.canvas;
		return drawn;
	}

	/** Draws a sample into `canvas` (a new one when null) and closes the sample. */
	private drawInto({
		sinkData,
		sample,
		canvas: given,
	}: {
		sinkData: VideoSinkData;
		sample: VideoSample;
		canvas: HTMLCanvasElement | OffscreenCanvas | null;
	}): WrappedCanvas {
		try {
			let canvas = given;
			if (!canvas) {
				if (typeof document !== "undefined") {
					canvas = document.createElement("canvas");
					canvas.width = sinkData.width;
					canvas.height = sinkData.height;
				} else {
					canvas = new OffscreenCanvas(sinkData.width, sinkData.height);
				}
			}

			const context = canvas.getContext("2d", { alpha: sinkData.alpha }) as
				| CanvasRenderingContext2D
				| OffscreenCanvasRenderingContext2D
				| null;
			if (!context) throw new Error("Failed to get a 2D context for a video frame");
			context.resetTransform();
			context.clearRect(0, 0, sinkData.width, sinkData.height);
			sample.drawWithFit(context, { fit: "contain", rotation: sinkData.rotation });
			return { canvas, timestamp: sample.timestamp, duration: sample.duration };
		} finally {
			sample.close();
		}
	}

	private startPrefetch({ sinkData }: { sinkData: VideoSinkData }): void {
		if (!this.prefetchEnabled || sinkData.prefetching || !sinkData.iterator || sinkData.nextSample) {
			return;
		}

		sinkData.prefetching = true;
		sinkData.prefetchPromise = this.prefetchNextFrame({ sinkData });
	}

	private async prefetchNextFrame({
		sinkData,
	}: {
		sinkData: VideoSinkData;
	}): Promise<void> {
		const iterator = sinkData.iterator;
		try {
			if (!iterator) return;
			const { value: sample, done } = await iterator.next();
			if (done || !sample) return;
			if (sinkData.iterator !== iterator) {
				sample.close();
				return;
			}
			sinkData.nextSample?.close();
			sinkData.nextSample = sample;
			sinkData.lastTime = sample.timestamp;
		} catch (error) {
			reportDecodeFailure({ mediaId: sinkData.key, time: sinkData.lastTime, stage: "decode", error });
			if (sinkData.iterator === iterator) sinkData.iterator = null;
		} finally {
			sinkData.prefetching = false;
			sinkData.prefetchPromise = null;
		}
	}

	private async ensureSink({
		mediaId,
		file,
		revision,
		signal,
	}: {
		mediaId: string;
		file: File;
		revision: RevisionSnapshot;
		signal?: AbortSignal;
	}): Promise<boolean> {
		if (signal?.aborted || this.isRevisionStale(mediaId, revision)) return false;

		const existing = this.sinks.get(mediaId);
		if (existing && (existing.file === undefined || existing.file === file)) return true;

		const pendingInit = this.initPromises.get(mediaId);
		if (pendingInit && this.initFiles.get(mediaId) === file) {
			await pendingInit;
			return !signal?.aborted && !this.isRevisionStale(mediaId, revision);
		}

		// Register waiter BEFORE sleeping so clearVideo / clearAll immediately aborts it and
		// prevents a superseded file from initializing after relink (PERF-01).
		const { controller: waiter, detach } = this.registerAdmissionWaiter(mediaId, signal);
		try {
			// The decoder budget (perfb): a fast scrub across sources asked for a new decoder while every open one was still
			// decoding — 7 open on an 8 GB Mac's 3. A new one now waits for a busy one to finish and close (≤ 400 ms; the
			// scrub's later positions replace this one meanwhile), then opens anyway: a frame is never refused.
			for (
				let waited = 0;
				this.sinks.size + this.initPromises.size >= maxLiveSinks() && waited < OPEN_WAIT_MS;
				waited += 20
			) {
				if (waiter.signal.aborted || this.isRevisionStale(mediaId, revision)) return false;
				this.shrinkDecoders(maxLiveSinks() - 1 - this.initPromises.size);
				if (this.sinks.size + this.initPromises.size < maxLiveSinks()) break;
				await sleepAbortable(20, waiter.signal);
			}
		} finally {
			detach();
		}

		if (signal?.aborted || this.isRevisionStale(mediaId, revision)) return false;

		const afterWait = this.sinks.get(mediaId);
		if (afterWait && (afterWait.file === undefined || afterWait.file === file)) return true;

		const pendingAfterWait = this.initPromises.get(mediaId);
		if (pendingAfterWait && this.initFiles.get(mediaId) === file) {
			await pendingAfterWait;
			return !signal?.aborted && !this.isRevisionStale(mediaId, revision);
		}

		const initPromise = this.initializeSink({ mediaId, file, revision });
		this.initPromises.set(mediaId, initPromise);
		this.initFiles.set(mediaId, file);

		try {
			await initPromise;
			return !signal?.aborted && !this.isRevisionStale(mediaId, revision);
		} finally {
			// Remove pending entry ONLY if this promise still owns the slot.
			if (this.initPromises.get(mediaId) === initPromise) {
				this.initPromises.delete(mediaId);
				this.initFiles.delete(mediaId);
			}
		}
	}

	private async initializeSink({
		mediaId,
		file,
		revision,
	}: {
		mediaId: string;
		file: File;
		revision?: RevisionSnapshot;
	}): Promise<void> {
		const effectiveRevision = revision ?? this.snapshotRevision(mediaId);
		if (this.isRevisionStale(mediaId, effectiveRevision)) {
			return;
		}
		let input: Input | null = null;
		try {
			const opened = await openVideoForDecoding(file);
			input = opened.input;
			const { track: videoTrack, alpha } = opened;
			// The decoder was closed or relinked while it opened (the file was replaced or the media is gone):
			// dispose immediately and never publish it into `sinks`.
			if (this.isRevisionStale(mediaId, effectiveRevision)) return;
			const size = this.getFrameSize(videoTrack.displayWidth, videoTrack.displayHeight);

			this.sinks.set(mediaId, {
				key: mediaId,
				file,
				input,
				samples: new VideoSampleSink(videoTrack),
				packets: new EncodedPacketSink(videoTrack),
				sourceWidth: videoTrack.displayWidth,
				sourceHeight: videoTrack.displayHeight,
				width: size.width,
				height: size.height,
				rotation: videoTrack.rotation,
				alpha,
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
			});
			// Once the sink is published the cache owns this input.
			input = null;
			this.evictIdleSinks({ keep: mediaId, force: true });
			noteUse(this.decodersMember);
		} catch (error) {
			if (this.isRevisionStale(mediaId, effectiveRevision)) {
				return;
			}
			reportDecodeFailure({ mediaId, stage: "open", error });
			throw error;
		} finally {
			// Opening can succeed but allocating/configuring the sink can fail.
			// Dispose only the input that was never handed to the cache.
			try { input?.dispose(); } catch {}
		}
	}

	/**
	 * LRU: close decoders idle for IDLE_SINK_TTL_MS, and keep at most
	 * MAX_LIVE_SINKS open (closing the least recently used idle ones). A closed
	 * sink is simply re-created on next use.
	 */
	private evictIdleSinks({
		keep,
		force = false,
	}: {
		keep: string;
		force?: boolean;
	}): void {
		const now = performance.now();
		if (!force && now - this.lastEvictionCheck < 1000) return;
		this.lastEvictionCheck = now;

		const idle = [...this.sinks.entries()]
			.filter(
				([mediaId, data]) =>
					mediaId !== keep &&
					!this.inFlight.has(mediaId) &&
					!data.prefetching &&
					now - data.lastUsed > BUSY_WINDOW_MS,
			)
			.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
		let live = this.sinks.size;
		for (const [mediaId, data] of idle) {
			if (now - data.lastUsed > idleSinkTtlMs() || live > maxLiveSinks()) {
				this.closeSink({ key: mediaId });
				live--;
			}
		}
	}

	/** Every decoder not in use right now closes, and the frames kept for playing backwards go. */
	trim(): number {
		this.backMember.shrink(0);
		return this.shrinkDecoders(0);
	}

	/**
	 * Closes the least recently used decoders until at most `limit` are open. Idle ones go first; then, still over
	 * (a scrub opens a decoder per source it crosses, each «busy» for a second: 9 open on an 8 GB budget of 3, perfb),
	 * any not decoding right now and not drawn in the last frames. A decoder in flight or prefetching always stays.
	 */
	shrinkDecoders(limit: number): number {
		const now = performance.now();
		let closed = 0;
		const free = [...this.sinks.entries()]
			.filter(([mediaId, data]) => !data.prefetching && !this.inFlight.has(mediaId))
			.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
		for (const recent of [BUSY_WINDOW_MS, RECENT_FRAME_MS]) {
			for (const [mediaId, data] of free) {
				if (this.sinks.size <= limit) return closed;
				if (!this.sinks.has(mediaId) || now - data.lastUsed <= recent) continue;
				this.closeSink({ key: mediaId });
				closed++;
			}
		}
		return closed;
	}

	/** Tests: each decoder's frame on screen, its time and its RGB at `points` (fractions of the frame). */
	readShown(points: Array<[number, number]>): Array<{ key: string; time: number; rgb: number[][] }> {
		const out: Array<{ key: string; time: number; rgb: number[][] }> = [];
		for (const [key, data] of this.sinks) {
			const frame = data.currentFrame;
			if (!frame) continue;
			const canvas = frame.canvas as HTMLCanvasElement | OffscreenCanvas;
			const context = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
			if (!context) continue;
			const rgb = points.map(([fx, fy]) => {
				const d = context.getImageData(Math.min(canvas.width - 1, Math.floor(fx * canvas.width)), Math.min(canvas.height - 1, Math.floor(fy * canvas.height)), 1, 1).data;
				return [d[0], d[1], d[2]];
			});
			out.push({ key, time: frame.timestamp, rgb });
		}
		return out;
	}

	/** Bytes of the frames kept for playing backwards, all decoders. */
	backBytes(): number {
		let bytes = 0;
		for (const data of this.sinks.values()) if (data.back) for (const f of data.back) bytes += f.canvas.width * f.canvas.height * 4;
		return bytes;
	}

	/** Bytes of every frame canvas the decoders hold (their pools and the backwards stores): the table's estimate. */
	frameBytes(): number {
		let bytes = this.backBytes();
		for (const data of this.sinks.values()) for (const c of data.pool) if (c) bytes += c.width * c.height * 4;
		return bytes;
	}

	/** platform/memory-budget.ts: the decoders («video.decoders», a count) and their backwards stores («video.back»). */
	readonly decodersMember: BudgetMember = { name: "video.decoders", used: () => this.sinks.size, shrink: (limit) => void this.shrinkDecoders(limit) };
	readonly backMember = {
		name: "video.back" as const,
		used: () => this.backBytes(),
		shrink: (limit: number, keep?: VideoSinkData) => {
			if (this.backBytes() <= limit) return;
			for (const data of [...this.sinks.values()].sort((a, b) => a.lastUsed - b.lastUsed)) {
				if (data === keep || !data.back) continue;
				data.back = null;
				if (this.backBytes() <= limit) return;
			}
			if (keep?.back && this.backBytes() > limit) keep.back = null;
		},
	};

	/** Display size of the frames (rotation applied), capped by maxDecodeSize. */
	private getFrameSize(width: number, height: number): { width: number; height: number } {
		return capFrameSize({ width, height, max: this.maxDecodeSize });
	}

	/**
	 * Closes the decoders of this media: its own key and the keys derived from it (decoder lanes `id#b`, per-track
	 * `id@track`, transitions `id#transition-in`, smooth-motion files `key~id`).
	 */
	clearVideo({ mediaId }: { mediaId: string }): void {
		// Bump media revision FIRST so any in-flight/queued waiter for this mediaId or any derived lane sees stale immediately.
		this.mediaRevisions.set(mediaId, (this.mediaRevisions.get(mediaId) ?? 0) + 1);
		const keys = new Set<string>([
			...this.sinks.keys(),
			...this.initPromises.keys(),
			...this.admissionWaiters.keys(),
			...this.inFlight.keys(),
			...this.frameChain.keys(),
			mediaId,
		]);
		for (const key of keys) {
			if (keyBelongsTo(key, mediaId)) this.closeSink({ key });
		}
		// the filmstrips of this media are of its old file too (the worker's decoder of it goes with them)
		forgetThumbnails(mediaId);
	}

	private closeSink({ key }: { key: string }): void {
		const sinkData = this.sinks.get(key);
		if (sinkData) {
			this.sinks.delete(key);
			const pendingPrefetch = sinkData.prefetchPromise;
			const returnPromise = this.dropIterator({ sinkData });
			const dispose = () => {
				// A late sample can arrive from prefetch while the iterator is closing.
				// Release the input even if that sample's close itself fails.
				this.releaseNextSample(sinkData);
				try { sinkData.input.dispose(); } catch {}
			};
			const settled = pendingPrefetch
				? pendingPrefetch.catch(() => {}).then(() => returnPromise)
				: returnPromise;
			void settled.then(dispose, dispose);
		}

		this.initPromises.delete(key);
		this.initFiles.delete(key);
		this.requestFiles.delete(key);
		this.frameChain.delete(key);
		this.seekGenerations.delete(key);
		// the decoder opening or waiting meanwhile is of the file that is gone
		this.generations.set(key, (this.generations.get(key) ?? 0) + 1);
		this.abortAdmissionWaiters(key);
	}

	clearAll(): void {
		this.clearAllEpoch += 1;
		// the ones opening or waiting in admission too (their file is gone as well)
		const keys = new Set<string>([
			...this.sinks.keys(),
			...this.initPromises.keys(),
			...this.admissionWaiters.keys(),
			...this.inFlight.keys(),
			...this.frameChain.keys(),
		]);
		for (const key of keys) {
			this.closeSink({ key });
		}
		// The global epoch already invalidates every previous revision snapshot,
		// even when the next project reuses an ID. Do not retain a per-media
		// tombstone for every decoder ever visited in an editing session.
		this.generations.clear();
		this.mediaRevisions.clear();
	}

	getStats() {
		let queuedWaiters = 0;
		for (const waiters of this.admissionWaiters.values()) queuedWaiters += waiters.size;
		return {
			totalSinks: this.sinks.size,
			activeSinks: Array.from(this.sinks.values()).filter((s) => s.iterator)
				.length,
			cachedFrames: Array.from(this.sinks.values()).filter(
				(s) => s.currentFrame,
			).length,
			frameBytes: this.frameBytes(),
			inFlight: this.inFlight.size,
			pendingInits: this.initPromises.size,
			queuedWaiters,
		};
	}
}

/**
 * Frame size of a `width`×`height` source drawn to cover `max` (untouched when it is close to the source already or
 * there is no cap). Cover, not contain: a landscape clip filling a portrait frame keeps detail.
 *
 * The frame keeps the source's proportions exactly wherever whole pixels allow it (1920×1080 at ⅜ is 720×405): the
 * layer is laid out from this size. Rounded to even numbers it was 720×406 — the picture was then drawn 0.25 %
 * narrower in the player, with black hairlines left and right and darkened top and bottom rows (found by the colour
 * scopes, 11.11: 0.9 % of a flat grey frame's pixels were not grey).
 */
export function capFrameSize({
	width,
	height,
	max,
}: {
	width: number;
	height: number;
	max: { width: number; height: number } | null;
}): { width: number; height: number } {
	if (!max || width <= 0 || height <= 0) return { width, height };
	const scale = Math.max(max.width / width, max.height / height);
	if (scale >= 0.9) return { width, height };
	// the nearest size with exactly the source's proportions, when one is within a tenth of the wanted scale
	if (Number.isInteger(width) && Number.isInteger(height)) {
		let a = width;
		let b = height;
		while (b) [a, b] = [b, a % b];
		// never smaller than asked for (the frame must cover the picture on screen)
		const steps = Math.ceil(a * scale - 1e-9);
		if (steps >= 1 && steps / a - scale <= scale * 0.1 && (width / a) * steps >= 2 && (height / a) * steps >= 2) {
			return { width: (width / a) * steps, height: (height / a) * steps };
		}
	}
	return {
		width: Math.max(2, Math.round(width * scale)),
		height: Math.max(2, Math.round(height * scale)),
	};
}

function keyBelongsTo(key: string, mediaId: string): boolean {
	return (
		key === mediaId ||
		key.startsWith(`${mediaId}#`) ||
		key.startsWith(`${mediaId}@`) ||
		key.startsWith(`${mediaId}~`) ||
		key.endsWith(`~${mediaId}`)
	);
}

function mediaIdsForKey(key: string): string[] {
	const ids: string[] = [];
	const sepMatch = key.search(/[#@~]/);
	const primary = sepMatch >= 0 ? key.slice(0, sepMatch) : key;
	if (primary) ids.push(primary);
	const tilde = key.lastIndexOf("~");
	if (tilde >= 0 && tilde + 1 < key.length) {
		const proxyId = key.slice(tilde + 1);
		if (proxyId && proxyId !== primary) ids.push(proxyId);
	}
	return ids;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
	if (signal.aborted) return Promise.resolve();
	return new Promise<void>((resolve) => {
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

export const videoCache = new VideoCache();
// The memory budget (platform/memory-budget.ts): on the pressure signal both drop to their floor at once (the decoders
// in use stay, the backwards stores go); a closed decoder opens again on its next frame.
joinBudget(videoCache.decodersMember);
joinBudget(videoCache.backMember);

if (typeof window !== "undefined") {
	// The app's self-tests (test/perf-memory.mjs): the decoders open and the frame each shows, read at given points
	// (fractions of the frame) — the right frame after the budget closed and reopened a decoder.
	(window as unknown as { __studioVideoCache: object }).__studioVideoCache = {
		stats: () => videoCache.getStats(),
		shown: (points: Array<[number, number]>) => videoCache.readShown(points),
	};
}
