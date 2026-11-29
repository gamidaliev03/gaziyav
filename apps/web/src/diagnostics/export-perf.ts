/**
 * The export's clock (engine plan E0, docs/maps-1127/engine-plan.md; the shape is engine-bench.md §2.2): where the
 * time of one export went, always on, no word on screen. A handful of `performance.now()` a frame.
 *
 *   exportPerf.begin("page", { codec: "h264", width: 1920, height: 1080, fps: 30 }, frames);
 *   exportPerf.span("mix", ms);                       // a stage measured by its caller
 *   await exportPerf.time("finalize", () => output.finalize());
 *   exportPerf.frame({ decode, compose, handOver });  // once per frame, ms
 *   exportPerf.end("done");
 *
 * Read by tests as `window.__exportPerf` (refreshed every 30 frames and at the end; the last export stays there), by
 * the manifest as `exportPerf.forManifest()`, and as one `console.info` line at the end. Nothing here throws: a clock
 * must never break an export.
 */

/** Which way the frames went: page = WebCodecs in the page; raw = read back and encoded by the system encoder in
 * ffmpeg; reuse = stretches copied from the build cache; page+pass = page master + a second ffmpeg pass;
 * page+layers = page master + motion layers laid over afterwards. */
export type ExportPath = "page" | "raw" | "reuse" | "page+pass" | "page+layers";

export const EXPORT_SPANS = [
	"save",
	"mix",
	"decode",
	"compose",
	"readback",
	"ipc",
	"encodeWait",
	"encode",
	"write",
	"finalize",
	"layers",
	"pass",
	"place",
	"verify",
] as const;
export type ExportSpan = (typeof EXPORT_SPANS)[number];

export type ExportPerfState = "running" | "done" | "error" | "cancelled";

export interface ExportPerfTarget {
	codec?: string;
	container?: string;
	width?: number;
	height?: number;
	fps?: number;
	bitDepth?: number;
	color?: string;
	/** The encoder asked for the hardware (or the route is a hardware system encoder). */
	hardware?: boolean;
	encoder?: string;
}

export interface FrameStats {
	count: number;
	p50: number;
	p95: number;
	max: number;
	/** Sum of all samples, ms. */
	total: number;
}

export interface ExportPerfSnapshot {
	id: number;
	state: ExportPerfState;
	startedAt: number;
	endedAt: number | null;
	path: ExportPath;
	target: ExportPerfTarget;
	frames: { total: number; done: number };
	/** Milliseconds per stage, summed; `total` = from begin to end (or to now while running). */
	ms: Record<ExportSpan, number> & { total: number };
	perFrame: { decode: FrameStats; compose: FrameStats; handOver: FrameStats; encode: FrameStats };
	/** Frames per second from begin to now / end. */
	fps: number | null;
	bytes: number;
	/** Free counters a caller adds (packets, retries, stretches reused…). */
	counts: Record<string, number>;
	error?: string;
}

/**
 * Per-frame times in logarithmic buckets: p50 / p95 within about 3 %, constant memory for an hour of frames.
 * Buckets cover 0.001 ms … ~65 s.
 */
const BUCKETS = 400;
const LOG_MIN = Math.log(0.001);
const LOG_STEP = (Math.log(65_000) - LOG_MIN) / BUCKETS;

class Histogram {
	private counts = new Uint32Array(BUCKETS + 1);
	count = 0;
	max = 0;
	total = 0;

	add(ms: number): void {
		if (!Number.isFinite(ms) || ms < 0) return;
		this.count += 1;
		this.total += ms;
		if (ms > this.max) this.max = ms;
		const i = ms <= 0.001 ? 0 : Math.min(BUCKETS, Math.ceil((Math.log(ms) - LOG_MIN) / LOG_STEP));
		this.counts[i] += 1;
	}

	quantile(q: number): number {
		if (!this.count) return 0;
		const want = Math.max(1, Math.ceil(q * this.count));
		let seen = 0;
		for (let i = 0; i <= BUCKETS; i++) {
			seen += this.counts[i];
			if (seen >= want) return Math.min(this.max, Math.exp(LOG_MIN + i * LOG_STEP));
		}
		return this.max;
	}

	stats(): FrameStats {
		return { count: this.count, p50: round(this.quantile(0.5)), p95: round(this.quantile(0.95)), max: round(this.max), total: round(this.total) };
	}
}

const round = (x: number) => Math.round(x * 100) / 100;
const zeroMs = (): Record<ExportSpan, number> => Object.fromEntries(EXPORT_SPANS.map((name) => [name, 0])) as Record<ExportSpan, number>;

export interface ExportPerfDeps {
	now?: () => number;
	/** Where the snapshot goes (default: `window.__exportPerf`). */
	publish?: (snapshot: ExportPerfSnapshot) => void;
	/** The one line at the end (default: console.info). */
	say?: (line: string) => void;
	/** Every this many frames the snapshot is published (default 30). */
	every?: number;
}

export interface ExportPerf {
	begin(path: ExportPath, target?: ExportPerfTarget, totalFrames?: number): void;
	/** The way changed after begin (a second pass was added, the build cache took over). */
	setPath(path: ExportPath): void;
	setTarget(patch: ExportPerfTarget): void;
	setTotal(frames: number): void;
	span(name: ExportSpan, ms: number): void;
	/** Times `fn` into `name` (sync or async); the result and any error pass through untouched. */
	time<T>(name: ExportSpan, fn: () => T): T;
	frame(times: { decode?: number; compose?: number; handOver?: number; encode?: number }): void;
	/** Per-frame encode latency only (a packet came back), without counting a frame done. */
	encoded(ms: number): void;
	count(name: string, by?: number): void;
	bytes(n: number): void;
	end(state?: Exclude<ExportPerfState, "running">, error?: unknown): void;
	snapshot(): ExportPerfSnapshot | null;
	/** The compact form for the export's manifest JSON (`perf` key). */
	forManifest(): Record<string, unknown> | null;
	readonly running: boolean;
}

export function createExportPerf(deps: ExportPerfDeps = {}): ExportPerf {
	const now = deps.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
	const wall = () => Date.now();
	const every = Math.max(1, deps.every ?? 30);
	const publish =
		deps.publish ??
		((s: ExportPerfSnapshot) => {
			if (typeof window !== "undefined") (window as unknown as { __exportPerf?: ExportPerfSnapshot }).__exportPerf = s;
		});
	const say = deps.say ?? ((line: string) => console.info(line));

	let id = 0;
	let live = false;
	let state: ExportPerfState = "done";
	let path: ExportPath = "page";
	let target: ExportPerfTarget = {};
	let total = 0;
	let done = 0;
	let t0 = 0;
	let startedAt = 0;
	let endedAt: number | null = null;
	let endT = 0;
	let ms = zeroMs();
	let byteCount = 0;
	let counts: Record<string, number> = {};
	let error: string | undefined;
	let hist = { decode: new Histogram(), compose: new Histogram(), handOver: new Histogram(), encode: new Histogram() };
	let any = false;

	const snapshot = (): ExportPerfSnapshot | null => {
		if (!any) return null;
		const elapsed = (live ? now() : endT) - t0;
		return {
			id,
			state,
			startedAt,
			endedAt,
			path,
			target: { ...target },
			frames: { total, done },
			ms: { ...Object.fromEntries(EXPORT_SPANS.map((n) => [n, round(ms[n])])), total: round(elapsed) } as ExportPerfSnapshot["ms"],
			perFrame: { decode: hist.decode.stats(), compose: hist.compose.stats(), handOver: hist.handOver.stats(), encode: hist.encode.stats() },
			fps: elapsed > 0 && done > 0 ? round((done * 1000) / elapsed) : null,
			bytes: byteCount,
			counts: { ...counts },
			...(error ? { error } : {}),
		};
	};
	const push = () => {
		try {
			const s = snapshot();
			if (s) publish(s);
		} catch {}
	};
	const safe = (fn: () => void) => {
		try {
			fn();
		} catch {}
	};

	const perf: ExportPerf = {
		get running() {
			return live;
		},
		begin(p, t = {}, frames = 0) {
			safe(() => {
				id += 1;
				any = true;
				live = true;
				state = "running";
				path = p;
				target = { ...t };
				total = Math.max(0, Math.round(frames) || 0);
				done = 0;
				t0 = now();
				startedAt = wall();
				endedAt = null;
				ms = zeroMs();
				byteCount = 0;
				counts = {};
				error = undefined;
				hist = { decode: new Histogram(), compose: new Histogram(), handOver: new Histogram(), encode: new Histogram() };
				push();
			});
		},
		setPath(p) {
			safe(() => {
				path = p;
			});
		},
		setTarget(patch) {
			safe(() => {
				target = { ...target, ...patch };
			});
		},
		setTotal(frames) {
			safe(() => {
				total = Math.max(0, Math.round(frames) || 0);
			});
		},
		span(name, value) {
			if (!live || !(value >= 0) || !(name in ms)) return;
			ms[name] += value;
		},
		time(name, fn) {
			const start = now();
			const result = fn();
			if (result && typeof (result as { then?: unknown }).then === "function") {
				return (result as unknown as Promise<unknown>).finally(() => perf.span(name, now() - start)) as unknown as ReturnType<typeof fn>;
			}
			perf.span(name, now() - start);
			return result;
		},
		frame(times) {
			if (!live) return;
			safe(() => {
				done += 1;
				if (times.decode !== undefined) {
					hist.decode.add(times.decode);
					ms.decode += times.decode;
				}
				if (times.compose !== undefined) {
					hist.compose.add(times.compose);
					ms.compose += times.compose;
				}
				if (times.handOver !== undefined) {
					hist.handOver.add(times.handOver);
					ms.encodeWait += times.handOver;
				}
				if (times.encode !== undefined) hist.encode.add(times.encode);
				if (done % every === 0) push();
			});
		},
		encoded(value) {
			if (!live) return;
			safe(() => hist.encode.add(value));
		},
		count(name, by = 1) {
			if (!live) return;
			counts[name] = (counts[name] ?? 0) + by;
		},
		bytes(n) {
			if (live && n > 0) byteCount += n;
		},
		end(s = "done", e) {
			if (!live) return;
			safe(() => {
				live = false;
				state = s;
				endT = now();
				endedAt = wall();
				if (e !== undefined && e !== null) error = String((e as { message?: unknown })?.message ?? e).slice(0, 300);
				push();
				const snap = snapshot();
				if (snap) {
					const top = EXPORT_SPANS.filter((n) => snap.ms[n] > 0)
						.sort((a, b) => snap.ms[b] - snap.ms[a])
						.slice(0, 6)
						.map((n) => `${n} ${Math.round(snap.ms[n])}`)
						.join(", ");
					say(`[export-perf] #${snap.id} ${snap.state} ${snap.path} ${snap.target.codec ?? "?"} ${snap.target.width ?? "?"}×${snap.target.height ?? "?"}: ${snap.frames.done}/${snap.frames.total} frames in ${Math.round(snap.ms.total)} ms (${snap.fps ?? "?"} fps); ${top}`);
				}
			});
		},
		snapshot,
		forManifest() {
			const s = snapshot();
			if (!s) return null;
			return { path: s.path, fps: s.fps, frames: s.frames.done, ms: s.ms, perFrame: { decode: s.perFrame.decode.p95, compose: s.perFrame.compose.p95, handOver: s.perFrame.handOver.p95, encode: s.perFrame.encode.p95 } };
		},
	};
	return perf;
}

/** The app's one clock (one export runs at a time). */
export const exportPerf: ExportPerf = createExportPerf();
