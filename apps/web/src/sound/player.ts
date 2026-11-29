// The player's side of the sound department, as pieces the audio manager (core/managers/audio-manager.ts) puts into
// its graph:
//
//   clips → per-track bus → mix bus → MASTER (fader → limiter when on) → [meters tap here] → preview volume → out
//
// The master is the same fader and the same limiter arithmetic the export applies to its buffer (sound/master.ts,
// dsp/core.ts). With no master set the stage is two gains at exactly 1: the sound is the mix, bit for bit.
//
// The mixer (sound/console/model.ts) adds, only while a timeline has mixer state:
//
//   track bus → STRIP (inserts → compensation delay → fader → balance) → its output: the master, or a bus
//                       └ pre-fader sends ┘                           └ post-fader sends
//   bus input → STRIP (the same) → the mix bus;   mix bus → MASTER (inserts → fader → limiter)
//
// The inserts run in ONE kernel node per strip (dsp/worklet.ts «gz-strip», the text of dsp/chain.ts): made when the
// strip first has an insert, kept for the strip's life (an empty chain passes the sound), so adding, removing or
// switching an insert never re-wires the graph — the kernel cross-fades inside. A setting moved while it plays is a
// message to the node ({set}), heard at once.
import type { ChainSpec } from "./dsp/chain";
import { LIMITER_LOOKAHEAD_MS, LIMITER_RELEASE_MS, fromDb } from "./dsp/offline";
import { LIMITER_PROCESSOR, METER_PROCESSOR, loadSoundWorklet } from "./dsp/worklet";
import { type MasterMix, NO_MASTER, sameMaster } from "./master";
import { createPanStage, setPanStage } from "@/sounds/mix/pan-stage";

/** A fader moved while the sound plays glides this long (a jump is a click). */
const GLIDE_SECONDS = 0.03;

/** The strip processor's name in the worklet (dsp/worklet.ts registers it from dsp/chain.ts). */
export const STRIP_PROCESSOR = "gz-strip";
/** The longest compensation delay a strip can carry, seconds (the mixer refuses more: design §8). */
export const MAX_COMPENSATION_SECONDS = 0.05;

/** What a strip's kernel node posts (about 30 times a second; a spectrum only while it is probed). */
export interface StripMessage {
	peak?: [number, number];
	rms?: [number, number];
	/** By insert id: the deepest gain reduction since the last message, dB ≤ 0. */
	gr?: Record<string, number>;
	/** By insert id: the highest detector level, dB. */
	level?: Record<string, number>;
	corr?: number;
	/** dB per bin of the probed point. */
	spectrum?: Float32Array;
}

const sameShape = (a: ChainSpec, b: ChainSpec) => a.inserts.length === b.inserts.length && a.inserts.every((insert, i) => insert.id === b.inserts[i].id && insert.type === b.inserts[i].type && insert.on === b.inserts[i].on);

function changedParams(a: Record<string, number>, b: Record<string, number>): Record<string, number> | null {
	let out: Record<string, number> | null = null;
	for (const key in b) {
		if (a[key] === b[key]) continue;
		out ??= {};
		out[key] = b[key];
	}
	return out;
}

/** The kernel node between two nodes of a stage. */
export interface InsertHost {
	set(spec: ChainSpec): void;
	/** A setting moved and not stored yet (or a transient one, Listen): heard at once. */
	params(insertId: string, params: Record<string, number>): void;
	probe(insertId: string | null, post: boolean): void;
	/**
	 * The context frame where timeline sample 0 plays (null: none): the kernel's clock, so a time-varying insert (the
	 * plate's modulation) runs in the phase the export gives it (dsp/worklet.ts «origin»). Kept for a node made later.
	 */
	origin(frame: number | null): void;
	/** The node exists: the chain is heard (and its latency counts). */
	active(): boolean;
	spec(): ChainSpec;
	dispose(): void;
}

/**
 * Keeps the kernel node spliced between `before` and `after` once the chain has an insert. `onMessage` gets the
 * node's meters; `onReady` is called when the node comes alive (its latency now counts).
 */
export function createInsertHost(context: AudioContext, before: AudioNode, after: AudioNode, hooks: { onMessage?: (message: StripMessage) => void; onReady?: () => void } = {}): InsertHost {
	const EMPTY: ChainSpec = { inserts: [] };
	let current: ChainSpec = EMPTY;
	let node: AudioWorkletNode | null = null;
	let loading = false;
	let disposed = false;
	let probed: { id: string; post: boolean } | null = null;
	let originFrame: number | null = null;

	const post = (message: unknown) => {
		try {
			node?.port.postMessage(message);
		} catch {}
	};
	const sendProbe = () => post({ probe: probed ? { id: probed.id, post: probed.post, side: probed.post ? "post" : "pre" } : null });

	const make = () => {
		if (node || loading || disposed) return;
		loading = true;
		void loadSoundWorklet(context).then((ok) => {
			loading = false;
			if (!ok || disposed || node || current.inserts.length === 0) return;
			let made: AudioWorkletNode;
			try {
				made = new AudioWorkletNode(context, STRIP_PROCESSOR, {
					numberOfInputs: 1,
					numberOfOutputs: 1,
					outputChannelCount: [2],
					channelCount: 2,
					channelCountMode: "explicit",
					channelInterpretation: "speakers",
					processorOptions: { chain: current },
				});
			} catch (error) {
				// a build without the strip processor, or a device without worklets: the strip plays without its inserts
				console.warn("The mixer's strip processor could not start:", error);
				return;
			}
			made.port.onmessage = (event: MessageEvent<StripMessage>) => {
				if (event.data && typeof event.data === "object") hooks.onMessage?.(event.data);
			};
			// the splice is one task: both changes reach the audio thread at the same quantum
			try {
				before.disconnect(after);
			} catch {}
			before.connect(made);
			made.connect(after);
			node = made;
			post({ chain: current });
			if (originFrame !== null) post({ origin: originFrame });
			if (probed) sendProbe();
			hooks.onReady?.();
		});
	};

	return {
		set(spec) {
			if (spec === current) return;
			const was = current;
			current = spec;
			if (!node) {
				if (spec.inserts.length > 0) make();
				return;
			}
			if (sameShape(was, spec)) {
				spec.inserts.forEach((insert, i) => {
					const changed = changedParams(was.inserts[i].params, insert.params);
					if (changed) post({ set: { id: insert.id, params: changed } });
				});
				return;
			}
			post({ chain: spec });
		},
		params(insertId, params) {
			post({ set: { id: insertId, params } });
		},
		origin(frame) {
			if (frame === originFrame) return;
			originFrame = frame;
			post({ origin: frame });
		},
		probe(insertId, postSide) {
			probed = insertId === null ? null : { id: insertId, post: postSide };
			sendProbe();
		},
		active: () => node !== null,
		spec: () => current,
		dispose() {
			disposed = true;
			if (!node) return;
			const was = node;
			node = null;
			try {
				before.disconnect(was);
				was.disconnect();
				was.port.postMessage("stop");
			} catch {}
			before.connect(after);
		},
	};
}

/** A compensation delay moved while the sound plays slides there (a jump of the delay is a click). */
const DELAY_GLIDE_SECONDS = 0.02;

/** A delay time to `value`: at once while the context rests, a short ramp while it plays. */
export function glideDelay(context: BaseAudioContext, param: AudioParam, value: number): void {
	const now = context.currentTime;
	param.cancelScheduledValues(now);
	if (context.state !== "running") {
		param.setValueAtTime(value, now);
		return;
	}
	param.setValueAtTime(param.value, now);
	param.linearRampToValueAtTime(value, now + DELAY_GLIDE_SECONDS);
}

export interface StripSettings {
	/** The fader as a plain gain (0 = the bottom). */
	gain: number;
	/** −100 … 100. */
	pan: number;
	chain: ChainSpec;
}

/** One strip of the mixer in the player's graph. */
export interface StripStage {
	/** After the inserts and the compensation delay: where pre-fader sends are taken. */
	readonly pre: AudioNode;
	/** After fader and balance: the strip's sound (post-fader sends and the meters take it here). */
	readonly output: GainNode;
	readonly inserts: InsertHost;
	set(settings: StripSettings): void;
	/** The fader or balance while dragged: heard at once, not stored (null: back to the stored values). */
	preview(patch: { gainDb?: number; pan?: number } | null): void;
	/** The delay that lines this strip up with the slowest one, seconds. */
	setDelay(seconds: number): void;
	/** Where the strip's sound goes. */
	route(destination: AudioNode): void;
	dispose(): void;
}

/** `input` (owned by the caller: it stays connected to whatever else listens to it) → strip → `destination`. */
export function createStripStage(context: AudioContext, input: AudioNode, destination: AudioNode, hooks: { onMessage?: (message: StripMessage) => void; onReady?: () => void } = {}): StripStage {
	const delay = context.createDelay(MAX_COMPENSATION_SECONDS * 2);
	delay.delayTime.value = 0;
	const fader = context.createGain();
	const output = context.createGain();
	input.connect(delay);
	delay.connect(fader);
	const pan = createPanStage(context, fader, output);
	output.connect(destination);
	let target: AudioNode = destination;
	const inserts = createInsertHost(context, input, delay, hooks);
	let stored: StripSettings | null = null;
	let previewing: { gainDb?: number; pan?: number } | null = null;
	let shownPan = 0;
	let first = true;
	let delayTarget = 0;

	const glideGain = (gain: number) => {
		const now = context.currentTime;
		fader.gain.cancelScheduledValues(now);
		if (first || context.state !== "running") fader.gain.setValueAtTime(gain, now);
		else fader.gain.setTargetAtTime(gain, now, GLIDE_SECONDS / 3);
	};
	const glidePan = (value: number) => {
		if (value === shownPan && !first) return;
		shownPan = value;
		setPanStage(pan, value, context.currentTime, first || context.state !== "running" ? 0 : GLIDE_SECONDS);
	};
	const apply = () => {
		if (!stored) return;
		const gain = previewing?.gainDb !== undefined ? (previewing.gainDb <= -60 ? 0 : fromDb(previewing.gainDb)) : stored.gain;
		glideGain(gain);
		glidePan(previewing?.pan ?? stored.pan);
		first = false;
	};

	return {
		pre: delay,
		output,
		inserts,
		set(settings) {
			const was = stored;
			stored = settings;
			inserts.set(settings.chain);
			if (!was || was.gain !== settings.gain || was.pan !== settings.pan || first) apply();
		},
		preview(patch) {
			previewing = patch;
			apply();
		},
		setDelay(seconds) {
			const value = Math.max(0, Math.min(MAX_COMPENSATION_SECONDS, seconds));
			if (Math.abs(delayTarget - value) < 1e-7) return;
			delayTarget = value;
			glideDelay(context, delay.delayTime, value);
		},
		route(next) {
			if (next === target) return;
			try {
				output.disconnect(target);
			} catch {}
			output.connect(next);
			target = next;
		},
		dispose() {
			inserts.dispose();
			try {
				input.disconnect(delay);
			} catch {}
			try {
				delay.disconnect();
				pan.dispose();
				output.disconnect();
			} catch {}
		},
	};
}

/**
 * A start time on the context's sample grid, so the buffer is read at whole samples — as the export reads it.
 * Started between two samples, Chromium reads the WHOLE buffer by linear interpolation: white noise came out 3.4 dB
 * quieter at half a sample, 2.3 dB at a quarter (this app's Chromium, 11.11), and every Play had its own fraction —
 * the player sounded duller than the export, pink noise read 0.95 LU low. `offset`: where in the buffer it starts
 * (seconds); the shift is at most half a sample (10 µs at 48 kHz).
 */
export const onSampleGrid = (when: number, rate: number, offset = 0) => offset + Math.round((when - offset) * rate) / rate;

export interface MasterStage {
	/** What the meters read: the programme as the export carries it. */
	readonly output: GainNode;
	/** Follows the timeline's master (called on every timeline change; nothing happens when it is the same). */
	set(master: MasterMix): void;
	/** A fader being dragged: heard at once, not stored (the release stores it as one step). */
	preview(gainDb: number | null): void;
	/** The limiter's deepest reduction since the last read, dB ≤ 0 (0 when it is off or idle). */
	takeReduction(): number;
	/** The master's own inserts (before its fader): no node is made while the chain is empty. */
	readonly inserts: InsertHost;
	/** The limiter is in the path (its look-ahead delays the programme). */
	limiterOn(): boolean;
	dispose(): void;
}

export function createMasterStage(context: AudioContext, input: AudioNode, destination: AudioNode, hooks: { onMessage?: (message: StripMessage) => void; onReady?: () => void } = {}): MasterStage {
	const fader = context.createGain();
	const output = context.createGain();
	input.connect(fader);
	fader.connect(output);
	output.connect(destination);
	const inserts = createInsertHost(context, input, fader, hooks);
	let current: MasterMix = NO_MASTER;
	let previewing: number | null = null;
	let limiter: AudioWorkletNode | null = null;
	let wanted: number | undefined;
	let reduction = 1;
	let disposed = false;

	const glide = (db: number) => {
		const now = context.currentTime;
		fader.gain.cancelScheduledValues(now);
		if (context.state === "running") fader.gain.setTargetAtTime(fromDb(db), now, GLIDE_SECONDS / 3);
		else fader.gain.setValueAtTime(fromDb(db), now);
	};

	const dropLimiter = () => {
		if (!limiter) return;
		const node = limiter;
		limiter = null;
		try {
			fader.disconnect(node);
			node.disconnect();
			node.port.postMessage("stop");
		} catch {}
		fader.connect(output);
	};

	const wantLimiter = (ceilingDb: number | undefined) => {
		wanted = ceilingDb;
		if (ceilingDb === undefined) {
			dropLimiter();
			return;
		}
		if (limiter) {
			limiter.port.postMessage({ ceilingDb });
			return;
		}
		void loadSoundWorklet(context).then((ok) => {
			// the answer may come after the master changed again, or the limiter was made meanwhile
			if (!ok || disposed || limiter || wanted === undefined) return;
			try {
				const node = new AudioWorkletNode(context, LIMITER_PROCESSOR, {
					numberOfInputs: 1,
					numberOfOutputs: 1,
					outputChannelCount: [2],
					channelCount: 2,
					channelCountMode: "explicit",
					channelInterpretation: "speakers",
					processorOptions: { ceilingDb: wanted, lookaheadMs: LIMITER_LOOKAHEAD_MS, releaseMs: LIMITER_RELEASE_MS },
				});
				node.port.onmessage = (event: MessageEvent<{ minGain?: number }>) => {
					const g = event.data?.minGain;
					if (typeof g === "number" && g < reduction) reduction = g;
				};
				fader.disconnect(output);
				fader.connect(node);
				node.connect(output);
				limiter = node;
			} catch (error) {
				console.warn("The player's limiter could not start:", error);
			}
		});
	};

	return {
		output,
		set(master) {
			if (sameMaster(master, current)) return;
			const gainChanged = master.gainDb !== current.gainDb;
			const limiterChanged = master.ceilingDb !== current.ceilingDb;
			current = master;
			if (gainChanged && previewing === null) glide(master.gainDb);
			if (limiterChanged) wantLimiter(master.ceilingDb);
		},
		preview(gainDb) {
			previewing = gainDb;
			glide(gainDb ?? current.gainDb);
		},
		takeReduction() {
			const g = reduction;
			reduction = 1;
			return g < 1 ? 20 * Math.log10(g) : 0;
		},
		inserts,
		limiterOn: () => limiter !== null,
		dispose() {
			disposed = true;
			dropLimiter();
			inserts.dispose();
			try {
				input.disconnect(fader);
				fader.disconnect();
				output.disconnect();
			} catch {}
		},
	};
}

/** What the loudness worklet reports for each finished 100 ms. */
export interface LoudnessBlock {
	energy: number;
	truePeak: number;
	samplePeak: number;
}

export interface LoudnessTap {
	/** Starts the measure again from nothing (filters, the current block). */
	reset(): void;
	/** The proofs' ear: the next `seconds` of the programme's own samples. */
	capture(seconds: number): Promise<{ sampleRate: number; channels: [Float32Array, Float32Array] }>;
	release(): void;
}

interface LoudnessNode {
	node: AudioWorkletNode;
	sink: GainNode;
	/** Resets asked and not yet answered: blocks that arrive meanwhile belong to the measure that was reset. */
	resetting: number;
	users: Set<(blocks: LoudnessBlock[]) => void>;
	captures: Array<{ left: Float32Array[]; right: Float32Array[]; need: number; got: number; done: (value: { sampleRate: number; channels: [Float32Array, Float32Array] }) => void }>;
}

const loudnessNodes = new WeakMap<AudioNode, LoudnessNode>();

/**
 * Loudness of what `source` carries, measured on the audio thread for every sample (an analyser only sees
 * snapshots). Null when this device has no worklets: the caller shows the numbers as not available.
 */
export async function acquireLoudnessTap(context: AudioContext, source: AudioNode, onBlocks: (blocks: LoudnessBlock[]) => void): Promise<LoudnessTap | null> {
	if (!(await loadSoundWorklet(context))) return null;
	let shared = loudnessNodes.get(source);
	if (!shared) {
		let node: AudioWorkletNode;
		try {
			node = new AudioWorkletNode(context, METER_PROCESSOR, {
				numberOfInputs: 1,
				numberOfOutputs: 1,
				outputChannelCount: [2],
				channelCount: 2,
				channelCountMode: "explicit",
				channelInterpretation: "speakers",
			});
		} catch (error) {
			console.warn("The loudness meter could not start:", error);
			return null;
		}
		// pulled by the output through a closed gain: it is processed every block, and adds nothing to the sound
		const sink = context.createGain();
		sink.gain.value = 0;
		node.connect(sink);
		sink.connect(context.destination);
		const made: LoudnessNode = { node, sink, resetting: 0, users: new Set(), captures: [] };
		node.port.onmessage = (event: MessageEvent<{ blocks?: Float64Array; capture?: Float32Array[]; frames?: number; reset?: boolean }>) => {
			const data = event.data;
			if (data.reset) {
				made.resetting = Math.max(0, made.resetting - 1);
			} else if (data.blocks) {
				if (made.resetting > 0) return;
				const blocks: LoudnessBlock[] = [];
				for (let i = 0; i + 2 < data.blocks.length; i += 3) blocks.push({ energy: data.blocks[i], truePeak: data.blocks[i + 1], samplePeak: data.blocks[i + 2] });
				for (const user of made.users) user(blocks);
			} else if (data.capture) {
				const job = made.captures[0];
				if (!job) return;
				job.left.push(data.capture[0]);
				job.right.push(data.capture[1]);
				job.got += data.frames ?? data.capture[0].length;
				if (job.got >= job.need) {
					made.captures.shift();
					const join = (parts: Float32Array[]) => {
						const out = new Float32Array(job.got);
						let at = 0;
						for (const part of parts) {
							out.set(part, at);
							at += part.length;
						}
						return out;
					};
					job.done({ sampleRate: context.sampleRate, channels: [join(job.left), join(job.right)] });
				}
			}
		};
		shared = made;
		loudnessNodes.set(source, made);
	}
	const node = shared;
	const user = (blocks: LoudnessBlock[]) => onBlocks(blocks);
	const reset = () => {
		node.resetting++;
		node.node.port.postMessage("reset");
	};
	if (node.users.size === 0) {
		source.connect(node.node);
		reset();
		node.node.port.postMessage("on");
	}
	node.users.add(user);
	let released = false;
	return {
		reset,
		capture: (seconds) =>
			new Promise((done) => {
				const need = Math.max(1, Math.round(seconds * context.sampleRate));
				node.captures.push({ left: [], right: [], need, got: 0, done });
				node.node.port.postMessage({ capture: need });
			}),
		release: () => {
			if (released) return;
			released = true;
			node.users.delete(user);
			if (node.users.size > 0) return;
			node.node.port.postMessage("off");
			try {
				source.disconnect(node.node);
			} catch {}
		},
	};
}
