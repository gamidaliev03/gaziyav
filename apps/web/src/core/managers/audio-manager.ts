// Safari up to 18 has no AudioDecoder for pages: AAC goes through the system decoder there (a no-op elsewhere)
import "@/media/aac-fallback";
import type { EditorCore } from "@/core";
import { playbackTracks } from "@/montage/compositions";
import { TICKS_PER_SECOND } from "@/wasm";
import { LruBytes } from "@/platform/lru-bytes";
import { joinBudget, noteUse, type BudgetMember } from "@/platform/memory-budget";
import { clampRetimeRate, shouldMaintainPitch } from "@/retime/rate";
import type { AudioClipSource } from "@/media/audio";
import { audioFxPlaybackKey, createAudioContext, collectAudioClips, prepareSpeech, subscribeFxRendered, syncAudioFxPreview } from "@/media/audio";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks } from "@/timeline/types";
import { stereoChannel } from "@/media/audio-gather";
import { fileSource } from "@/media/file-source";
import {
	buildAudioGainAutomation,
	hasAnimatedVolume,
	isElementMuted,
	resolveEffectiveAudioGain,
	type AudioCapableElement,
} from "@/timeline/audio-state";
import { readMixSettings } from "@/sounds/mix/fades";
import { createAudioMasteringChain } from "@/media/audio-mastering";
import { buildEnvelopeAutomation, envelopeGainAt, scheduleEnvelopeOnGain } from "@/sounds/mix/envelope";
import { buildPanAutomation, hasAnimatedPan, PAN_PATH, readPan } from "@/sounds/mix/pan";
import { createPanStage, type PanStage, schedulePanStage, setPanStage } from "@/sounds/mix/pan-stage";
import { masterOf } from "@/sound/master";
import { type LoudnessBlock, type LoudnessTap, type MasterStage, MAX_COMPENSATION_SECONDS, type StripMessage, type StripStage, acquireLoudnessTap, createMasterStage, createStripStage, glideDelay } from "@/sound/player";
import { MASTER_STRIP, NO_CHAIN, type ResolvedMix, busOf, isDefaultBus, resolveMix, stripOf } from "@/sound/console/model";
import { chainLatency } from "@/sound/console/kernel";
import { LIMITER_LOOKAHEAD_MS } from "@/sound/dsp/offline";
import { isTrackSilent, ownTrackOf, setSoloScope, silencedBySolo } from "@/sound/solo";
import {
	getClipTimeAtSourceTime,
	getSourceTimeAtClipTime,
	renderRetimedBuffer,
} from "@/retime";
import {
	ALL_FORMATS,
	AudioBufferSink,
	Input,
	type WrappedAudioBuffer,
} from "mediabunny";

/** ~43 ms at 48 kHz: longer than a frame even at 30 fps, so no sample peak falls between reads. */
const METER_WINDOW_SAMPLES = 2048;

interface MeterTapNodes {
	input: GainNode;
	splitter: ChannelSplitterNode;
	analysers: [AnalyserNode, AnalyserNode];
}

export interface MeterTap {
	/** Left and right channel of the mix bus. */
	analysers: readonly [AnalyserNode, AnalyserNode];
	release: () => void;
}

/** One track's sum (its clips after their own gain and pan), for the mixer's meters. */
interface TrackBus {
	gain: GainNode;
	tap: MeterTapNodes | null;
	users: number;
	/** The mixer's strip on this bus (only while the timeline has mixer state). */
	stage?: StripStage | null;
	/** Its sends, by bus id. */
	sends?: Map<string, MixerSend>;
}

/** One send of a strip: a gain from the strip into a bus's input. */
interface MixerSend {
	node: GainNode;
	from: AudioNode;
	to: AudioNode;
}

/** A bus strip of the mixer (Reverb, Delay, a group): its input sums what is sent and routed to it. */
interface BusStage {
	input: GainNode;
	stage: StripStage;
	tap: MeterTapNodes | null;
	users: number;
}

/** The limiter's look-ahead plus its interpolation filter (dsp/core.ts makeLimiter), samples at `rate`. */
const limiterLatency = (rate: number) => Math.round((LIMITER_LOOKAHEAD_MS / 1000) * rate) + 12;

/** A scheduled piece of a clip and its gain: a volume or fade change during playback retunes it in place. */
interface LiveGain {
	gain: GainNode;
	contextTime: number;
	fromLocal: number;
	toLocal: number;
	prepared: boolean;
}

/** Fade in/out of the whole mix on start/stop: a cut in the middle of a wave is the click heard on Play. */
const BUS_FADE_SECONDS = 0.012;
/** Paused this long, the audio context is suspended (see suspendWhenIdle). */
const IDLE_SUSPEND_MS = 3000;
/** Edits quiet this long before the speech analysis warms up (see warmUpSpeechSoon). */
const SPEECH_WARM_UP_DELAY_MS = 400;
/**
 * How far ahead of the playhead a clip's sound is decoded and queued. The decoding loop runs on the page's thread:
 * with only 1 s queued, any moment the page was busy longer than that (a heavy frame, a save) ran the queue dry and
 * the video went silent for the rest of it. 4 s of queued sound is ~1.5 MB per clip.
 */
const AUDIO_AHEAD_SECONDS = 4;
/** How much sound the decoder adds in one go once the queue ahead is down by this much (perf, 13.11). */
const AUDIO_REFILL_SECONDS = 0.5;
/** The longest a wait for the playback to catch up goes without looking (a pause is seen within it). */
const CATCH_UP_CHECK_MS = 600;

/** A gain change on a sounding piece glides this long (no zipper or click while a slider moves). */
const RETUNE_GLIDE_SECONDS = 0.03;

/**
 * Freezes a param at what is heard now (mid-ramp too): the next ramp starts here. Always an explicit value at `time`:
 * cancelAndHoldAtTime inserts nothing once the last ramp has ended, so the next ramp started back at that old event
 * and the gain fell at once (the click on Pause).
 */
function holdAt(param: AudioParam, time: number): void {
	const value = param.value;
	param.cancelScheduledValues(time);
	param.setValueAtTime(value, time);
}

/**
 * Moves a param to `value` from whatever is heard now, called as often as a slider moves. setTarget starts from the
 * live value by itself; a hold + ramp per move dropped to silence and faded back (the crackle under a dragged slider).
 */
function glideTo(param: AudioParam, value: number, now: number): void {
	param.cancelScheduledValues(now);
	param.setTargetAtTime(value, now, RETUNE_GLIDE_SECONDS / 3);
}

/**
 * Starts a clip's buffer so it is read at whole samples (1.0.74): the start on the context's sample grid and the offset
 * on the buffer's, moved together (at most half a sample). Started between two samples, Chromium reads the whole buffer
 * by linear interpolation — a fraction of a sample late and duller than the export, which reads whole samples: the
 * mixer test heard each clip 0.4 sample off its export (a −25 dB difference). The helper (sound/player.ts onSampleGrid)
 * was written for this and never called. A retimed buffer (playbackRate ≠ 1) or one at another rate starts as asked.
 */
function startOnGrid(node: AudioBufferSourceNode, when: number, offset: number): void {
	const rate = node.context.sampleRate;
	const bufferRate = node.buffer?.sampleRate ?? rate;
	if (node.playbackRate.value !== 1 || bufferRate !== rate) {
		node.start(when, offset);
		return;
	}
	const at = Math.round(when * rate) / rate;
	const from = Math.max(0, Math.round((offset + (at - when)) * rate) / rate);
	node.start(at, from);
}

export class AudioManager {
	private audioContext: AudioContext | null = null;
	private masterGain: GainNode | null = null;
	/** Sum of every clip, before the timeline's master. */
	private mixBus: GainNode | null = null;
	/** The timeline's master (sound/player.ts): fader and limiter, after the mix bus; the meters read its output. */
	private master: MasterStage | null = null;
	/** The mixer's per-track sums, by the open timeline's track id. */
	private trackBuses = new Map<string, TrackBus>();
	/** The mixer is in the graph (the timeline has mixer state, or a strip is being previewed). */
	private mixActive = false;
	private lastMix: ResolvedMix | null = null;
	/** The strips' sum on its way to the mix bus, delayed by the slowest bus chain (the buses are lined up to it). */
	private directDelay: DelayNode | null = null;
	private directDelayTarget = 0;
	private busStages = new Map<string, BusStage>();
	/** Strips being previewed (a fader dragged before the project holds it). */
	private stripPreviews = new Map<string, { gainDb?: number; pan?: number }>();
	private stripListeners = new Map<string, Set<(message: StripMessage) => void>>();
	private stripProbes = new Map<string, { id: string | null; post: boolean }>();
	/** How long the mixer's chains delay the programme, seconds: the sound is scheduled this much earlier. */
	private mixLatency = 0;
	/** The context frame where timeline sample 0 plays (null before a Play): the mixer kernels' clock (syncOrigin). */
	private mixOrigin: number | null = null;
	private meterTap: MeterTapNodes | null = null;
	private meterTapUsers = 0;
	private playbackStartTime = 0;
	private playbackStartContextTime = 0;
	private scheduleTimer: number | null = null;
	private lookaheadSeconds = AUDIO_AHEAD_SECONDS;
	private scheduleIntervalMs = 500;
	private clips: AudioClipSource[] = [];
	private sinks = new Map<string, AudioBufferSink>();
	private sinkGeneration = 0;
	private inputs = new Map<string, Input>();
	private activeClipIds = new Set<string>();
	private clipIterators = new Map<
		string,
		AsyncGenerator<WrappedAudioBuffer, void, unknown>
	>();
	private queuedSources = new Set<AudioBufferSourceNode>();
	// The memory budget («audio.prepared» / «audio.decoded»: 64 / 128 MB on an 8 GB Mac, 256 / 512 MB on 16 GB), least
	// recently used first. A piece already playing keeps its buffer; a dropped one is decoded again when next played.
	private preparedClipBuffers = new LruBytes<string, Promise<AudioBuffer | null>>();
	private decodedBuffers = new LruBytes<string, Promise<AudioBuffer | null>>();
	private readonly budgets: BudgetMember[] = [
		{ name: "audio.prepared", used: () => this.preparedClipBuffers.bytes, shrink: (limit) => void this.preparedClipBuffers.shrinkTo(limit) },
		{ name: "audio.decoded", used: () => this.decodedBuffers.bytes, shrink: (limit) => void this.decodedBuffers.shrinkTo(limit) },
	];
	private playbackSessionId = 0;
	private lastIsPlaying = false;
	private lastVolume = 1;
	private playbackLatencyCompensationSeconds = 0;
	private unsubscribers: Array<() => void> = [];
	private liveGains = new Map<string, Set<LiveGain>>();
	/** One gain per clip after its pieces: a volume change is one glide here, the pieces are not touched. */
	private clipTrims = new Map<string, GainNode>();
	/** After each trim: the clip's Pan (sounds/mix/pan.ts), a matrix of gains into the mix. */
	private clipPans = new Map<string, PanStage>();
	/** The newest version of a clip for its pan (a pan edit made before the clip's first piece is scheduled). */
	private panElements = new Map<string, AudioCapableElement>();
	/** The volume baked into a clip's pieces; its trim plays (new volume ÷ this). */
	private baseVolumes = new Map<string, number>();
	/** Sources, timing, speed and mute of the audio being played (not gain): only a change there restarts it. */
	private audioLayoutKey = "";
	private retuning: Promise<void> | null = null;
	private retunePending = false;
	/** The mix opens (fades in) with the first piece that starts on time, so late first pieces are never heard. */
	private busOpen = false;
	/** When the open mix fades in (context time). */
	private busOpenAt = 0;
	private busOpenTimer: number | null = null;
	private idleSuspendTimer: number | null = null;
	private speechWarmUpTimer: number | null = null;
	private fxTracks: SceneTracks | null = null;
	private fxAssets: MediaAsset[] | null = null;

	constructor(private editor: EditorCore) {
		this.lastVolume = this.editor.playback.getVolume();

		this.unsubscribers.push(
			...this.budgets.map(joinBudget),
			this.editor.playback.subscribe(this.handlePlaybackChange),
			this.editor.timeline.subscribe(this.handleTimelineChange),
			this.editor.media.subscribe(this.handleMediaChange),
			// a clip's effects rendered again (a setting changed): its new sound replaces the one playing
			subscribeFxRendered(this.handleTimelineChange),
			this.editor.playback.onSeek(this.handleSeek),
			// another timeline opened: its own master
			this.editor.scenes.subscribe(this.syncMaster),
			this.editor.scenes.subscribe(this.syncAudioFx),
		);
		// Solo is asked about the open timeline's own tracks (sound/solo.ts)
		setSoloScope(() => ({ own: this.editor.scenes.getActiveSceneOrNull()?.tracks ?? null, scenes: this.editor.scenes.getScenes() }));
		this.warmUpAudioContext();
	}

	/** The open timeline's master onto the player's stage (a glide when the fader moved; nothing when it is the same). */
	private syncMaster = (): void => {
		if (!this.master) return;
		this.master.set(masterOf(this.editor.scenes.getActiveSceneOrNull()?.tracks));
		this.syncStrips();
	};

	// ───────── the mixer's strips (sound/console/model.ts): only in the graph while the timeline has mixer state ─────────

	private emitStrip(stripId: string, message: StripMessage): void {
		const listeners = this.stripListeners.get(stripId);
		if (listeners) for (const listener of listeners) listener(message);
	}

	private stripHooks(stripId: string) {
		return { onMessage: (message: StripMessage) => this.emitStrip(stripId, message), onReady: () => this.compensate() };
	}

	/**
	 * The open timeline's mixer onto the graph. With no mixer state (and nothing previewed) nothing is built and the
	 * graph is node for node what it was before the mixer; when the last of it goes, the strips leave again.
	 */
	private syncStrips(): void {
		const ctx = this.audioContext;
		if (!ctx || !this.mixBus || !this.master) return;
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks ?? null;
		const mix = tracks ? resolveMix(tracks) : null;
		this.master.inserts.set(mix?.master ?? NO_CHAIN);
		if (!mix || (!mix.active && this.stripPreviews.size === 0)) {
			if (this.mixActive) this.dropStrips();
			return;
		}
		this.mixActive = true;
		this.lastMix = mix;
		if (!this.directDelay) {
			const delay = ctx.createDelay(MAX_COMPENSATION_SECONDS * 2);
			delay.delayTime.value = 0;
			delay.connect(this.mixBus);
			this.directDelay = delay;
			this.directDelayTarget = 0;
		}
		// the buses first: the strips route and send into their inputs
		const wanted = new Set<string>();
		for (const bus of mix.buses) {
			if (!bus.used) continue;
			wanted.add(bus.id);
			let entry = this.busStages.get(bus.id);
			if (!entry) {
				const input = ctx.createGain();
				entry = { input, stage: createStripStage(ctx, input, this.mixBus, this.stripHooks(bus.id)), tap: null, users: 0 };
				this.busStages.set(bus.id, entry);
				const probe = this.stripProbes.get(bus.id);
				if (probe) entry.stage.inserts.probe(probe.id, probe.post);
			}
			entry.stage.set({ gain: bus.muted ? 0 : bus.gain, pan: bus.pan, chain: bus.chain });
			const preview = this.stripPreviews.get(bus.id);
			if (preview) entry.stage.preview(preview);
		}
		for (const [id, entry] of this.busStages) {
			if (wanted.has(id) || entry.users > 0) continue;
			entry.stage.dispose();
			entry.input.disconnect();
			this.busStages.delete(id);
		}
		for (const [id, bus] of this.trackBuses) this.attachStrip(id, bus, mix);
		this.compensate();
		this.syncOrigin();
	}

	/**
	 * Every mixer kernel's clock to the frame where timeline sample 0 plays — the frame startOnGrid starts a clip at
	 * timeline time 0 — so a kernel's time-varying insert (the plate's modulation) is in the export's phase whenever its
	 * node was made (1.0.75: the reverb send was −23 dB off the export, a free-running modulation).
	 */
	private syncOrigin(): void {
		const frame = this.mixOrigin;
		this.master?.inserts.origin(frame);
		for (const bus of this.trackBuses.values()) bus.stage?.inserts.origin(frame);
		for (const entry of this.busStages.values()) entry.stage.inserts.origin(frame);
	}

	private setMixOrigin(): void {
		const ctx = this.audioContext;
		if (!ctx) return;
		this.mixOrigin = Math.round((this.playbackStartContextTime + this.playbackLatencyCompensationSeconds - this.playbackStartTime) * ctx.sampleRate);
		this.syncOrigin();
	}

	/** Where a track's meter reads: after its strip when it has one. */
	private meterSourceOf(bus: TrackBus): AudioNode {
		return bus.stage?.output ?? bus.gain;
	}

	private moveTap(bus: TrackBus, from: AudioNode, to: AudioNode): void {
		if (!bus.tap || from === to) return;
		try {
			from.disconnect(bus.tap.input);
		} catch {}
		to.connect(bus.tap.input);
	}

	private attachStrip(id: string, bus: TrackBus, mix: ResolvedMix): void {
		const ctx = this.audioContext;
		if (!ctx || !this.mixBus || !this.directDelay) return;
		const strip = stripOf(mix, id);
		if (!bus.stage) {
			try {
				bus.gain.disconnect(this.mixBus);
			} catch {}
			const before = this.meterSourceOf(bus);
			bus.stage = createStripStage(ctx, bus.gain, this.directDelay, this.stripHooks(id));
			this.moveTap(bus, before, bus.stage.output);
			const probe = this.stripProbes.get(id);
			if (probe) bus.stage.inserts.probe(probe.id, probe.post);
		}
		const stage = bus.stage;
		stage.set({ gain: strip.gain, pan: strip.pan, chain: strip.chain });
		const preview = this.stripPreviews.get(id);
		if (preview) stage.preview(preview);
		stage.route(strip.out !== MASTER_STRIP ? (this.busStages.get(strip.out)?.input ?? this.directDelay) : this.directDelay);
		const sends = (bus.sends ??= new Map());
		const now = ctx.currentTime;
		const keep = new Set<string>();
		for (const send of strip.sends) {
			const target = this.busStages.get(send.bus);
			if (!target) continue;
			keep.add(send.bus);
			const from = send.pre ? stage.pre : stage.output;
			let entry = sends.get(send.bus);
			if (!entry) {
				const node = ctx.createGain();
				node.gain.value = 0;
				from.connect(node);
				node.connect(target.input);
				entry = { node, from, to: target.input };
				sends.set(send.bus, entry);
			} else {
				if (entry.from !== from) {
					try {
						entry.from.disconnect(entry.node);
					} catch {}
					from.connect(entry.node);
					entry.from = from;
				}
				if (entry.to !== target.input) {
					try {
						entry.node.disconnect(entry.to);
					} catch {}
					entry.node.connect(target.input);
					entry.to = target.input;
				}
			}
			glideTo(entry.node.gain, send.gain, now);
		}
		for (const [busId, entry] of sends) {
			if (keep.has(busId)) continue;
			this.dropSend(entry);
			sends.delete(busId);
		}
	}

	private dropSend(entry: MixerSend): void {
		try {
			entry.from.disconnect(entry.node);
		} catch {}
		entry.node.disconnect();
	}

	private detachStrip(bus: TrackBus): void {
		if (!bus.stage) return;
		for (const entry of bus.sends?.values() ?? []) this.dropSend(entry);
		bus.sends?.clear();
		const stage = bus.stage;
		bus.stage = null;
		this.moveTap(bus, stage.output, bus.gain);
		stage.dispose();
		if (this.mixBus) bus.gain.connect(this.mixBus);
	}

	/** Back to the graph without the mixer. */
	private dropStrips(): void {
		for (const bus of this.trackBuses.values()) this.detachStrip(bus);
		for (const entry of this.busStages.values()) {
			entry.stage.dispose();
			entry.input.disconnect();
		}
		this.busStages.clear();
		this.directDelay?.disconnect();
		this.directDelay = null;
		this.directDelayTarget = 0;
		this.mixActive = false;
		this.lastMix = null;
		this.mixLatency = 0;
	}

	/**
	 * Delay compensation (design §5, §8): every track strip is lined up with the slowest track chain, every bus with
	 * the slowest bus chain (the direct sum waits as long), and the whole programme's delay — those two, the master's
	 * inserts and its limiter — is how much earlier the sound is scheduled.
	 */
	private compensate(): void {
		const ctx = this.audioContext;
		if (!ctx || !this.mixActive || !this.directDelay || !this.master) return;
		const rate = ctx.sampleRate;
		const own = (stage: StripStage) => (stage.inserts.active() ? chainLatency(stage.inserts.spec(), rate) : 0);
		let tracksMax = 0;
		for (const bus of this.trackBuses.values()) if (bus.stage) tracksMax = Math.max(tracksMax, own(bus.stage));
		let busesMax = 0;
		for (const entry of this.busStages.values()) busesMax = Math.max(busesMax, own(entry.stage));
		for (const bus of this.trackBuses.values()) if (bus.stage) bus.stage.setDelay((tracksMax - own(bus.stage)) / rate);
		for (const entry of this.busStages.values()) entry.stage.setDelay((busesMax - own(entry.stage)) / rate);
		const direct = Math.min(MAX_COMPENSATION_SECONDS, busesMax / rate);
		if (Math.abs(this.directDelayTarget - direct) > 1e-7) {
			this.directDelayTarget = direct;
			glideDelay(ctx, this.directDelay.delayTime, direct);
		}
		const master = (this.master.inserts.active() ? chainLatency(this.master.inserts.spec(), rate) : 0) + (this.master.limiterOn() ? limiterLatency(rate) : 0);
		this.mixLatency = (tracksMax + busesMax + master) / rate;
	}

	/**
	 * A strip's fader or balance while it is dragged (a track's, a bus's or MASTER_STRIP's): heard at once, stored
	 * by the release. Null: back to what the project holds.
	 */
	previewStrip(stripId: string, patch: { gainDb?: number; pan?: number } | null): void {
		this.ensureAudioContext();
		if (stripId === MASTER_STRIP) {
			this.master?.preview(patch?.gainDb ?? null);
			return;
		}
		if (patch) this.stripPreviews.set(stripId, patch);
		else this.stripPreviews.delete(stripId);
		const wasActive = this.mixActive;
		if (patch && !wasActive) this.syncStrips();
		const stage = this.trackBuses.get(stripId)?.stage ?? this.busStages.get(stripId)?.stage;
		stage?.preview(patch);
		if (!patch) this.syncStrips();
	}

	/** A processor's setting moved and not stored yet (or a transient one, Listen): kernel numbers, heard at once. */
	previewInsert(stripId: string, insertId: string, params: Record<string, number>): void {
		const host = stripId === MASTER_STRIP ? this.master?.inserts : (this.trackBuses.get(stripId)?.stage ?? this.busStages.get(stripId)?.stage)?.inserts;
		host?.params(insertId, params);
	}

	/**
	 * A send's level while its knob turns (dB; null: back to what the project holds). Heard at once when the send is
	 * already in the graph; a send that does not exist yet is heard from the release, which stores it.
	 */
	previewSend(trackId: string, busId: string, db: number | null): void {
		const ctx = this.audioContext;
		const entry = this.trackBuses.get(trackId)?.sends?.get(busId);
		if (!ctx || !entry) return;
		const stored = this.lastMix ? stripOf(this.lastMix, trackId).sends.find((send) => send.bus === busId)?.gain : undefined;
		const gain = db === null ? (stored ?? 0) : db <= -60 ? 0 : 10 ** (db / 20);
		glideTo(entry.node.gain, gain, ctx.currentTime);
	}

	/** Which point of a strip's chain posts its spectrum (null: none). */
	probeStrip(stripId: string, insertId: string | null, post = true): void {
		if (insertId === null) this.stripProbes.delete(stripId);
		else this.stripProbes.set(stripId, { id: insertId, post });
		const host = stripId === MASTER_STRIP ? this.master?.inserts : (this.trackBuses.get(stripId)?.stage ?? this.busStages.get(stripId)?.stage)?.inserts;
		host?.probe(insertId, post);
	}

	/** What a strip's kernel node reports (meters, reductions, the probed spectrum). Returns the release. */
	listenStrip(stripId: string, listener: (message: StripMessage) => void): () => void {
		let set = this.stripListeners.get(stripId);
		if (!set) this.stripListeners.set(stripId, (set = new Set()));
		set.add(listener);
		return () => {
			set.delete(listener);
			if (set.size === 0) this.stripListeners.delete(stripId);
		};
	}

	/** The player's sample rate (the device's; 48 kHz before the context exists). */
	getSampleRate(): number {
		return this.audioContext?.sampleRate ?? 48000;
	}

	/** How long the mixer's chains delay the programme now, seconds (0 without mixer state). */
	getMixLatency(): number {
		return this.mixLatency;
	}

	/** The meter of any strip: a track's (after its strip), a bus's, or the master's. Null while it is not in the graph. */
	acquireStripMeter(stripId: string): MeterTap | null {
		if (stripId === MASTER_STRIP) return this.acquireMeterTap();
		const ctx = this.ensureAudioContext();
		const entry = this.busStages.get(stripId);
		if (entry && ctx) {
			if (!entry.tap) entry.tap = this.makeTap(ctx, entry.stage.output);
			entry.users++;
			const tap = entry.tap;
			let released = false;
			return {
				analysers: tap.analysers,
				release: () => {
					if (released) return;
					released = true;
					entry.users = Math.max(0, entry.users - 1);
					if (entry.users > 0 || entry.tap !== tap) return;
					try {
						entry.stage.output.disconnect(tap.input);
					} catch {}
					tap.input.disconnect();
					tap.splitter.disconnect();
					entry.tap = null;
				},
			};
		}
		// a bus that nothing feeds yet has no meter (and must not become a track's bus by being asked for one)
		if (isDefaultBus(stripId) || this.lastMix?.buses.some((bus) => bus.id === stripId) || busOf(this.editor.scenes.getActiveSceneOrNull()?.tracks ?? null, stripId)) return null;
		return this.acquireTrackMeter(stripId);
	}

	/** The master fader while it is dragged: heard at once, stored by the release (null: back to the stored one). */
	previewMaster(gainDb: number | null): void {
		this.ensureAudioContext();
		this.master?.preview(gainDb);
	}

	/** How deep the player's limiter went since the last ask, dB ≤ 0. */
	takeLimiterReduction(): number {
		return this.master?.takeReduction() ?? 0;
	}

	/**
	 * Loudness of the programme (after the master) by BS.1770, measured on the audio thread: `onBlocks` gets every
	 * finished 100 ms. Null when this device cannot run it.
	 */
	async acquireLoudnessTap(onBlocks: (blocks: LoudnessBlock[]) => void): Promise<LoudnessTap | null> {
		const audioContext = this.ensureAudioContext();
		if (!audioContext || !this.master) return null;
		return acquireLoudnessTap(audioContext, this.master.output, onBlocks);
	}

	/** The mixer's meter of one track: the sum of its clips after their gain and pan. Released like the master's tap. */
	acquireTrackMeter(trackId: string): MeterTap | null {
		const audioContext = this.ensureAudioContext();
		if (!audioContext) return null;
		const bus = this.trackBus(trackId);
		if (!bus) return null;
		if (!bus.tap) bus.tap = this.makeTap(audioContext, this.meterSourceOf(bus));
		bus.users++;
		const tap = bus.tap;
		let released = false;
		return {
			analysers: tap.analysers,
			release: () => {
				if (released) return;
				released = true;
				bus.users = Math.max(0, bus.users - 1);
				if (bus.users > 0 || bus.tap !== tap) return;
				try {
					this.meterSourceOf(bus).disconnect(tap.input);
				} catch {}
				tap.input.disconnect();
				tap.splitter.disconnect();
				bus.tap = null;
			},
		};
	}

	/** Explicit stereo with "speakers" up-mix: a mono clip lights both bars, like it plays. */
	private makeTap(audioContext: AudioContext, source: AudioNode): MeterTapNodes {
		const input = audioContext.createGain();
		input.channelCount = 2;
		input.channelCountMode = "explicit";
		input.channelInterpretation = "speakers";
		const splitter = audioContext.createChannelSplitter(2);
		const analysers = [0, 1].map(() => {
			const analyser = audioContext.createAnalyser();
			analyser.fftSize = METER_WINDOW_SAMPLES;
			analyser.smoothingTimeConstant = 0;
			return analyser;
		}) as [AnalyserNode, AnalyserNode];
		source.connect(input);
		input.connect(splitter);
		splitter.connect(analysers[0], 0);
		splitter.connect(analysers[1], 1);
		return { input, splitter, analysers };
	}

	/** The bus of a track of the open timeline (a compound clip's inner tracks sum into their clip's track). */
	private trackBus(trackId: string): TrackBus | null {
		const audioContext = this.audioContext;
		if (!audioContext || !this.mixBus) return null;
		const id = ownTrackOf(trackId);
		let bus = this.trackBuses.get(id);
		if (!bus) {
			const gain = audioContext.createGain();
			gain.connect(this.mixBus);
			bus = { gain, tap: null, users: 0 };
			this.trackBuses.set(id, bus);
			// a track that sounds for the first time while the mixer is in the graph gets its strip at once
			if (this.mixActive && this.lastMix) {
				this.attachStrip(id, bus, this.lastMix);
				this.compensate();
			}
		}
		return bus;
	}

	/** Buses of tracks that are gone (and that no meter reads) leave the graph. */
	private pruneTrackBuses(): void {
		const tracks = this.editor.scenes.getActiveSceneOrNull()?.tracks;
		if (!tracks || this.trackBuses.size === 0) return;
		const alive = new Set([tracks.main.id, ...tracks.overlay.map((t) => t.id), ...tracks.audio.map((t) => t.id)]);
		for (const [id, bus] of this.trackBuses) {
			if (alive.has(id) || bus.users > 0) continue;
			this.detachStrip(bus);
			bus.gain.disconnect();
			this.trackBuses.delete(id);
		}
	}

	/**
	 * The first AudioContext of the app blocks the main thread for ~110 ms while macOS opens the audio device
	 * (the next ones are free). Made at the first Play, that delayed the first picture by as much: it is made
	 * ahead, when the app is idle, and suspended until Play (resume costs nothing).
	 */
	private warmUpAudioContext(): void {
		if (typeof window === "undefined") return;
		const warm = () => {
			if (this.audioContext || this.editor.playback.getIsPlaying()) return;
			const context = this.ensureAudioContext();
			if (context && context.state === "running") void context.suspend().catch(() => {});
		};
		if (typeof window.requestIdleCallback === "function") {
			window.requestIdleCallback(warm, { timeout: 4000 });
		} else {
			window.setTimeout(warm, 1500);
		}
	}

	dispose(): void {
		this.stopPlayback();
		for (const unsub of this.unsubscribers) {
			unsub();
		}
		this.unsubscribers = [];
		this.disposeSinks();
		this.preparedClipBuffers.clear();
		this.decodedBuffers.clear();
		if (this.audioContext) {
			void this.audioContext.close();
			this.audioContext = null;
			this.masterGain = null;
			this.mixBus = null;
			this.master = null;
			this.trackBuses.clear();
			this.busStages.clear();
			this.directDelay = null;
			this.directDelayTarget = 0;
			this.mixActive = false;
			this.lastMix = null;
			this.mixLatency = 0;
			this.meterTap = null;
			this.meterTapUsers = 0;
		}
		setSoloScope(null);
	}

	/**
	 * Level-meter tap after the timeline's master: the program before preview volume and the safety limiter, so
	 * the meter shows what the export carries, overs above 0 dBFS included. Nothing is connected
	 * until a meter asks; `release()` disconnects it again when the last meter lets go.
	 */
	acquireMeterTap(): MeterTap | null {
		const audioContext = this.ensureAudioContext();
		const source = this.master?.output ?? this.mixBus;
		if (!audioContext || !source) return null;
		if (!this.meterTap) this.meterTap = this.makeTap(audioContext, source);
		this.meterTapUsers++;
		const tap = this.meterTap;
		let released = false;
		return {
			analysers: tap.analysers,
			release: () => {
				if (released) return;
				released = true;
				this.meterTapUsers = Math.max(0, this.meterTapUsers - 1);
				if (this.meterTapUsers > 0 || this.meterTap !== tap) return;
				try {
					source.disconnect(tap.input);
				} catch {}
				tap.input.disconnect();
				tap.splitter.disconnect();
				this.meterTap = null;
			},
		};
	}

	private handlePlaybackChange = (): void => {
		const isPlaying = this.editor.playback.getIsPlaying();
		const volume = this.editor.playback.getVolume();

		if (volume !== this.lastVolume) {
			this.lastVolume = volume;
			this.updateGain();
		}

		if (isPlaying !== this.lastIsPlaying) {
			this.lastIsPlaying = isPlaying;
			if (isPlaying) {
				void this.startPlayback({
					time: this.editor.playback.getCurrentTime() / TICKS_PER_SECOND,
				});
			} else {
				this.stopPlayback();
				this.suspendWhenIdle();
			}
		}
	};

	private handleSeek = (time: number): void => {
		if (this.editor.playback.getIsScrubbing()) {
			this.stopPlayback();
			return;
		}

		if (this.editor.playback.getIsPlaying()) {
			void this.startPlayback({ time: time / TICKS_PER_SECOND });
			return;
		}

		this.stopPlayback();
	};

	private handleMediaChange = (): void => {
		this.decodedBuffers.clear();
		this.handleTimelineChange();
	};

	private handleTimelineChange = (): void => {
		this.syncAudioFx();
		this.warmUpSpeechSoon();
		this.syncMaster();

		// Volume, fades, ducking changed while playing (a slider being dragged sends dozens of these a second):
		// the playing pieces change their gain in place. Restarting dropped and re-decoded everything each time —
		// the crackle and stutter heard while dragging. The layout is read from the committed tracks, so a clip
		// being dragged (a preview) restarts the sound once, on release, not on every move.
		if (this.editor.playback.getIsPlaying() && this.audioLayoutKey && this.layoutKey() === this.audioLayoutKey) {
			this.retuneGains();
			return;
		}
		this.disposeSinks();
		this.preparedClipBuffers.clear();
		// Decoded sound is per file (sourceKey) and stays valid across edits.

		if (!this.editor.playback.getIsPlaying()) return;

		void this.startPlayback({
			time: this.editor.playback.getCurrentTime() / TICKS_PER_SECOND,
		});
	};

	private syncAudioFx = (): void => {
		if (typeof window === "undefined") return;
		const scene = this.editor.scenes.getActiveSceneOrNull();
		const tracks = scene ? playbackTracks(this.editor, scene.tracks) : null;
		const assets = this.editor.media.getAssets();
		if (tracks === this.fxTracks && assets === this.fxAssets) return;
		this.fxTracks = tracks;
		this.fxAssets = assets;
		syncAudioFxPreview(tracks, assets);
	};

	/** Everything the scheduled audio depends on except gain. */
	private layoutKey(): string {
		const t = playbackTracks(this.editor);
		const parts: string[] = [];
		// not heard: muted, or silenced by another track's Solo
		const silenced = silencedBySolo(t);
		for (const track of [t.main, ...t.overlay, ...t.audio]) {
			parts.push(`${track.id}:${isTrackSilent(track, silenced) ? 1 : 0}`);
			for (const el of track.elements as Array<Record<string, any>>) {
				if (el.type !== "video" && el.type !== "audio") continue;
				parts.push(
					[el.id, el.type, el.mediaId ?? el.sourceUrl ?? "", el.startTime, el.duration, el.trimStart, el.trimEnd, isElementMuted({ element: el as AudioCapableElement }) ? 1 : 0, el.isSourceAudioEnabled === false ? 0 : 1, el.retime ? JSON.stringify(el.retime) : "", audioFxPlaybackKey(el.id)].join(","),
				);
			}
		}
		return parts.join("|");
	}

	/**
	 * Gain changes while playing, read straight from the (preview) tracks — no clip collection, no decoding (that ran
	 * 50 times a second under a dragged slider and starved the audio). A volume change glides the clip's trim; a
	 * fade or keyframe change re-schedules its pieces' envelopes. Turning ducking on needs the voice analysis: the
	 * slower path.
	 */
	private retuneGains(): void {
		const ctx = this.audioContext;
		if (!ctx) return;
		const tracks = playbackTracks(this.editor, this.editor.timeline.getPreviewTracks() ?? undefined);
		const byId = new Map<string, AudioCapableElement>();
		for (const t of [tracks.main, ...tracks.overlay, ...tracks.audio]) for (const e of t.elements) byId.set(e.id, e as AudioCapableElement);
		const now = ctx.currentTime;
		for (const clip of this.clips) {
			const element = byId.get(clip.id);
			if (!element) continue;
			this.panElements.set(clip.id, element);
			const stage = this.clipPans.get(clip.id);
			if (stage) this.schedulePan(clip, stage, element, RETUNE_GLIDE_SECONDS);
		}
		for (const clip of this.clips) {
			const element = byId.get(clip.id);
			const old = clip.envelope;
			if (!element || !old) continue;
			const volume = resolveEffectiveAudioGain({ element, trackMuted: false, localTime: 0 });
			const settings = readMixSettings(element);
			if (settings.duck && !old.settings.duck) {
				this.retuneGainsFromClips();
				return;
			}
			const base = this.baseVolumes.get(clip.id) ?? clip.volume;
			const sameShape =
				settings.fadeIn === old.settings.fadeIn &&
				settings.fadeOut === old.settings.fadeOut &&
				settings.duck === old.settings.duck &&
				!hasAnimatedVolume({ element }) &&
				!hasAnimatedVolume({ element: old.element });
			const trim = this.clipTrims.get(clip.id);
			if (sameShape && base > 0 && trim) {
				glideTo(trim.gain, volume / base, now);
				continue;
			}
			if (sameShape && !trim) {
				// Nothing of it scheduled yet (it starts later): its pieces are made with the new volume.
				clip.volume = volume;
				clip.timelineElement = element;
				clip.envelope = { ...old, element };
				this.baseVolumes.set(clip.id, volume);
				continue;
			}
			// The shape changed: new envelopes on the pieces (the new volume baked in), the trim back to 1.
			clip.volume = volume;
			clip.timelineElement = element;
			clip.envelope = { ...old, element, settings, duckRanges: settings.duck ? old.duckRanges : [] };
			this.baseVolumes.set(clip.id, volume);
			if (trim) glideTo(trim.gain, 1, now);
			for (const live of this.liveGains.get(clip.id) ?? []) this.retune(clip, live);
		}
	}

	/** The slower path (ducking turned on: voice ranges needed): clips collected again, then retuned. */
	private retuneGainsFromClips(): void {
		if (this.retuning) {
			this.retunePending = true;
			return;
		}
		const session = this.playbackSessionId;
		this.retuning = (async () => {
			try {
				const preview = this.editor.timeline.getPreviewTracks();
				const fresh = await collectAudioClips({ tracks: playbackTracks(this.editor, preview ?? undefined), mediaAssets: this.editor.media.getAssets() });
				if (session !== this.playbackSessionId || !this.audioContext) return;
				const byId = new Map(fresh.map((c) => [c.id, c]));
				const now = this.audioContext.currentTime;
				for (const clip of this.clips) {
					const next = byId.get(clip.id);
					if (!next) continue;
					// The clip object is the one the schedulers hold: later pieces get the new gain too.
					clip.volume = next.volume;
					clip.envelope = next.envelope;
					clip.timelineElement = next.timelineElement;
					this.baseVolumes.set(clip.id, next.volume);
					const trim = this.clipTrims.get(clip.id);
					if (trim) glideTo(trim.gain, 1, now);
					for (const live of this.liveGains.get(clip.id) ?? []) this.retune(clip, live);
				}
			} catch {}
		})().finally(() => {
			this.retuning = null;
			if (this.retunePending) {
				this.retunePending = false;
				this.retuneGainsFromClips();
			}
		});
	}

	/** The clip's trim (created on its first piece), into the mix. */
	private clipOut(clip: AudioClipSource): AudioNode {
		const ctx = this.audioContext!;
		let trim = this.clipTrims.get(clip.id);
		if (!trim) {
			trim = ctx.createGain();
			// into its track's bus (the mixer's meter reads it), which sums into the mix
			const stage = createPanStage(ctx, trim, (clip.trackId ? this.trackBus(clip.trackId)?.gain : null) ?? this.mixBus ?? this.masterGain ?? ctx.destination);
			this.clipPans.set(clip.id, stage);
			this.schedulePan(clip, stage, this.panElements.get(clip.id) ?? clip.timelineElement, 0);
			this.clipTrims.set(clip.id, trim);
			if (!this.baseVolumes.has(clip.id)) this.baseVolumes.set(clip.id, clip.volume);
		}
		return trim;
	}

	/**
	 * The clip's pan on its stage: a fixed one set (glided while it sounds), a keyframed one scheduled from now to
	 * the clip's end in context time (timeline time → context time as the pieces are). Unchanged pan: nothing to do.
	 */
	private schedulePan(clip: AudioClipSource, stage: PanStage, element: AudioCapableElement, glide: number): void {
		const ctx = this.audioContext;
		if (!ctx) return;
		const animated = hasAnimatedPan(element);
		const key = animated ? `k${JSON.stringify((element.animations as Record<string, unknown> | undefined)?.[PAN_PATH] ?? null)}|${clip.startTime}` : `p${readPan(element)}`;
		if (stage.key === key) return;
		stage.key = key;
		const now = ctx.currentTime;
		if (!animated) {
			setPanStage(stage, readPan(element), now, glide);
			return;
		}
		const toContext = (local: number) => this.playbackStartContextTime + (clip.startTime + local - this.playbackStartTime);
		const fromLocal = Math.max(0, this.getPlaybackTime() - clip.startTime);
		const points = buildPanAutomation(element, fromLocal, clip.duration).map((p) => ({ at: toContext(p.localTime), pan: p.pan }));
		schedulePanStage(stage, points, now);
	}

	private retune(clip: AudioClipSource, live: LiveGain): void {
		const audioContext = this.audioContext;
		if (!audioContext) return;
		const now = audioContext.currentTime;
		// Not sounding yet: schedule it fresh, as if it had been made with the new values.
		if (live.contextTime > now + RETUNE_GLIDE_SECONDS) {
			if (live.prepared) this.scheduleClipGainAutomation({ audioContext, clip, clipGain: live.gain, startTimestamp: live.contextTime, startLocalTime: live.fromLocal });
			else if (clip.envelope) scheduleEnvelopeOnGain({ gain: live.gain.gain, env: clip.envelope, contextTime: live.contextTime, fromLocal: live.fromLocal, toLocal: live.toLocal, now });
			else {
				live.gain.gain.cancelScheduledValues(0);
				live.gain.gain.setValueAtTime(clip.volume, live.contextTime);
			}
			return;
		}
		// Sounding: glide from where it is to the new level (a jump in gain is a click), then follow the new envelope.
		const g = live.gain.gain;
		const at = now + RETUNE_GLIDE_SECONDS;
		const local = live.fromLocal + (at - live.contextTime);
		const env = clip.envelope;
		holdAt(g, now);
		g.linearRampToValueAtTime(env ? envelopeGainAt(env, local) : clip.volume, at);
		if (env) {
			for (const p of buildEnvelopeAutomation(env, live.fromLocal, live.toLocal)) {
				const when = live.contextTime + (p.localTime - live.fromLocal);
				if (when > at) g.linearRampToValueAtTime(p.gain, when);
			}
		}
	}

	private trackGain(clipId: string, live: LiveGain, node: AudioBufferSourceNode): void {
		let set = this.liveGains.get(clipId);
		if (!set) this.liveGains.set(clipId, (set = new Set()));
		set.add(live);
		node.addEventListener("ended", () => set.delete(live));
	}

	/**
	 * Opens the mix with a short fade at `at` (context time), once per playback, or sooner when a piece that starts
	 * earlier turns up. The next clip's first piece is scheduled seconds ahead and could come first: the mix then
	 * stayed shut until that cut, the sound "dropping out" for up to the look-ahead after Play, undo or redo.
	 */
	private openBus(at: number): void {
		if (!this.mixBus || !this.audioContext) return;
		const start = Math.max(at, this.audioContext.currentTime);
		if (this.busOpen && this.busOpenAt <= start) return;
		this.busOpen = true;
		this.busOpenAt = start;
		const g = this.mixBus.gain;
		g.cancelScheduledValues(start);
		g.setValueAtTime(0, start);
		g.linearRampToValueAtTime(1, start + BUS_FADE_SECONDS);
	}

	private ensureAudioContext(): AudioContext | null {
		if (this.audioContext) return this.audioContext;
		if (typeof window === "undefined") return null;

		this.audioContext = createAudioContext();
		const { input } = createAudioMasteringChain({
			audioContext: this.audioContext,
			destination: this.audioContext.destination,
		});
		this.masterGain = input;
		this.masterGain.gain.value = this.lastVolume;
		this.mixBus = this.audioContext.createGain();
		// Closed until the first on-time piece opens it with a fade: a late first piece (its seam with the next one
		// ticks) stays under the closed bus, on the very first Play too.
		this.mixBus.gain.value = 0;
		// mix → the timeline's master (fader, limiter) → preview volume
		this.master = createMasterStage(this.audioContext, this.mixBus, this.masterGain, this.stripHooks(MASTER_STRIP));
		const probe = this.stripProbes.get(MASTER_STRIP);
		if (probe) this.master.inserts.probe(probe.id, probe.post);
		this.syncMaster();
		return this.audioContext;
	}

	private updateGain(): void {
		if (!this.masterGain || !this.audioContext) return;
		// A glide, not a jump (a jump clicks).
		glideTo(this.masterGain.gain, this.lastVolume, this.audioContext.currentTime);
	}

	private getPlaybackTime(): number {
		if (!this.audioContext) return this.playbackStartTime;
		const elapsed =
			this.audioContext.currentTime - this.playbackStartContextTime;
		return this.playbackStartTime + elapsed;
	}

	/**
	 * Context time at which timeline `time` (seconds) must be heard so audio
	 * lines up with the video clock (PlaybackManager runs on performance.now()).
	 * Setup awaits (resume, clip collection) no longer delay the audio: clips
	 * that should already be playing start late with an offset instead.
	 */
	private getContextTimeForTimelineTime({
		audioContext,
		time,
	}: {
		audioContext: AudioContext;
		time: number;
	}): number {
		const clock = this.editor.playback.getPlaybackClock();
		if (!clock || typeof audioContext.getOutputTimestamp !== "function") {
			return audioContext.currentTime;
		}
		const timestamp = audioContext.getOutputTimestamp();
		const wallTimeForTime =
			clock.wallTime + (time - clock.time / TICKS_PER_SECOND) * 1000;
		// Right after resume() (first play) the output timestamp is still 0:
		// map through currentTime ~ now instead of giving up on the anchor.
		const hasOutputTimestamp =
			timestamp.contextTime !== undefined &&
			timestamp.performanceTime !== undefined &&
			timestamp.performanceTime > 0;
		const contextNow = hasOutputTimestamp
			? (timestamp.contextTime as number)
			: audioContext.currentTime;
		const performanceNow = hasOutputTimestamp
			? (timestamp.performanceTime as number)
			: performance.now();
		// The output timestamp already maps context time to when it is heard
		// (spec: performanceTime is when contextTime reaches the output), so no
		// extra outputLatency here: subtracting it made later plays ~28 ms early.
		const latency = hasOutputTimestamp ? 0 : audioContext.outputLatency || 0;
		return contextNow + (wallTimeForTime - performanceNow) / 1000 - latency;
	}

	/**
	 * Warm up voice-activity analysis so ducking follows speech from the first Play — once the edits have paused:
	 * run on every edit it cost ~1.1 ms of each delete/undo on a 264-clip timeline.
	 */
	private warmUpSpeechSoon(): void {
		if (typeof window === "undefined") return;
		if (this.speechWarmUpTimer) window.clearTimeout(this.speechWarmUpTimer);
		this.speechWarmUpTimer = window.setTimeout(() => {
			this.speechWarmUpTimer = null;
			try {
				void prepareSpeech({
					tracks: this.editor.scenes.getActiveScene().tracks,
					mediaAssets: this.editor.media.getAssets(),
				}).catch(() => {});
			} catch {}
		}, SPEECH_WARM_UP_DELAY_MS);
	}

	/**
	 * A running context keeps the Mac's audio device busy doing nothing: the idle editor used ~30 % more CPU
	 * after the first Play. Paused for a few seconds, it is suspended; Play resumes it (that costs nothing).
	 */
	private suspendWhenIdle(): void {
		if (typeof window === "undefined") return;
		if (this.idleSuspendTimer) window.clearTimeout(this.idleSuspendTimer);
		this.idleSuspendTimer = window.setTimeout(() => {
			this.idleSuspendTimer = null;
			if (!this.editor.playback.getIsPlaying() && this.audioContext?.state === "running") {
				void this.audioContext.suspend().catch(() => {});
			}
		}, IDLE_SUSPEND_MS);
	}

	private async startPlayback({ time }: { time: number }): Promise<void> {
		const audioContext = this.ensureAudioContext();
		if (!audioContext) return;
		if (this.idleSuspendTimer && typeof window !== "undefined") {
			window.clearTimeout(this.idleSuspendTimer);
			this.idleSuspendTimer = null;
		}

		this.stopPlayback();
		const session = ++this.playbackSessionId;
		this.playbackLatencyCompensationSeconds = 0;
		this.audioLayoutKey = this.layoutKey();
		this.syncMaster();
		this.pruneTrackBuses();

		const tracks = playbackTracks(this.editor);
		const mediaAssets = this.editor.media.getAssets();
		const duration = this.editor.timeline.getTotalDuration();

		if (duration <= 0) return;

		if (audioContext.state === "suspended") {
			await audioContext.resume();
		}
		// First play: the output clock needs a moment after resume() before
		// getOutputTimestamp() is valid; anchoring earlier was ~130-290 ms off.
		await waitForOutputClock(audioContext);

		const clips = await collectAudioClips({ tracks, mediaAssets });
		// A newer start (an undo right after a redo) owns the sound now: this one's clips and timers are stale.
		if (!this.editor.playback.getIsPlaying() || session !== this.playbackSessionId) return;
		this.clips = clips;

		this.playbackStartTime = time;
		// the mixer's chains delay what they are fed: it is fed that much earlier (0 without mixer state)
		this.syncStrips();
		this.playbackStartContextTime =
			this.getContextTimeForTimelineTime({
				audioContext,
				time,
			}) - (this.mixActive ? this.mixLatency : 0);
		this.setMixOrigin();

		this.scheduleUpcomingClips();

		if (typeof window !== "undefined") {
			this.scheduleTimer = window.setInterval(() => {
				this.scheduleUpcomingClips();
			}, this.scheduleIntervalMs);
			// Nothing started on time yet (slow first decode), or only a later clip has: open now, faded, rather than
			// stay silent until then.
			this.busOpenTimer = window.setTimeout(() => {
				if (session === this.playbackSessionId && this.audioContext) this.openBus(this.audioContext.currentTime);
			}, 350);
		}
	}

	private scheduleUpcomingClips(): void {
		if (!this.editor.playback.getIsPlaying()) return;

		const currentTime = this.getPlaybackTime();
		const windowEnd = currentTime + this.lookaheadSeconds;

		for (const clip of this.clips) {
			if (clip.muted) continue;
			if (this.activeClipIds.has(clip.id)) continue;

			const clipEnd = clip.startTime + clip.duration;
			if (clipEnd <= currentTime) continue;
			if (clip.startTime > windowEnd) continue;

			this.activeClipIds.add(clip.id);
			if (this.shouldUsePreparedClipBuffer({ clip })) {
				void this.schedulePreparedClip({
					clip,
					startTime: currentTime,
					sessionId: this.playbackSessionId,
				});
			} else {
				void this.runClipIterator({
					clip,
					startTime: currentTime,
					sessionId: this.playbackSessionId,
				});
			}
		}
	}

	private stopPlayback(): void {
		if (this.scheduleTimer && typeof window !== "undefined") {
			window.clearInterval(this.scheduleTimer);
		}
		this.scheduleTimer = null;
		if (this.busOpenTimer && typeof window !== "undefined") window.clearTimeout(this.busOpenTimer);
		this.busOpenTimer = null;
		this.busOpen = false;
		this.liveGains.clear();
		const trims = [...this.clipTrims.values()];
		const pans = [...this.clipPans.values()];
		this.clipTrims.clear();
		this.clipPans.clear();
		this.panElements.clear();
		this.baseVolumes.clear();
		if (typeof window !== "undefined") window.setTimeout(() => { for (const t of trims) t.disconnect(); for (const p of pans) p.dispose(); }, 100);
		// Fade the mix out instead of cutting the waves (the click on Pause / seek).
		const ctx = this.audioContext;
		const stopAt = ctx ? ctx.currentTime + BUS_FADE_SECONDS : 0;
		if (ctx && this.mixBus) {
			const g = this.mixBus.gain;
			holdAt(g, ctx.currentTime);
			g.linearRampToValueAtTime(0, stopAt);
		}

		for (const iterator of this.clipIterators.values()) {
			void iterator.return();
		}
		this.clipIterators.clear();
		this.activeClipIds.clear();

		for (const source of this.queuedSources) {
			try {
				source.stop(stopAt);
			} catch {}
			// Disconnected when it has stopped (after the fade), not now.
			source.addEventListener("ended", () => source.disconnect());
		}
		this.queuedSources.clear();
	}

	private async runClipIterator({
		clip,
		startTime,
		sessionId,
	}: {
		clip: AudioClipSource;
		startTime: number;
		sessionId: number;
	}): Promise<void> {
		const audioContext = this.ensureAudioContext();
		if (!audioContext) return;

		const sink = await this.getAudioSink({ clip });
		if (!sink || !this.editor.playback.getIsPlaying()) return;
		if (sessionId !== this.playbackSessionId) return;

		const clipStart = clip.startTime;
		const clipEnd = clip.startTime + clip.duration;
		const playbackTimeAfterSinkReady = this.getPlaybackTime();
		const iteratorStartTime = Math.max(
			startTime,
			clipStart,
			playbackTimeAfterSinkReady,
		);
		if (iteratorStartTime >= clipEnd) {
			return;
		}
		const sourceStartTime =
			clip.trimStart +
			getSourceTimeAtClipTime({
				clipTime: iteratorStartTime - clip.startTime,
				retime: clip.retime,
				duration: clip.duration,
			});

		let iterator: AsyncGenerator<WrappedAudioBuffer, void, unknown> | undefined;
		let consecutiveDroppedBufferCount = 0;

		try {
		iterator = sink.buffers(sourceStartTime);
		this.clipIterators.set(clip.id, iterator);
		for await (const { buffer, timestamp } of iterator) {
			if (!this.editor.playback.getIsPlaying()) return;
			if (sessionId !== this.playbackSessionId) return;

			const timelineTime =
				clip.startTime +
				getClipTimeAtSourceTime({
					sourceTime: timestamp - clip.trimStart,
					retime: clip.retime,
					duration: clip.duration,
				});
			if (timelineTime >= clipEnd) break;

			const startTimestamp =
				this.playbackStartContextTime +
				this.playbackLatencyCompensationSeconds +
				(timelineTime - this.playbackStartTime);
			const rate = clip.retime ? clampRetimeRate({ rate: clip.retime.rate }) : 1;
			const now = audioContext.currentTime;
			const offset = now - startTimestamp;
			// Fully elapsed pieces cannot make sound. Don't allocate or connect nodes
			// for discarded decode output, including the pieces before a resync.
			if (offset > 0 && offset * rate >= buffer.duration) {
				consecutiveDroppedBufferCount += 1;
				if (consecutiveDroppedBufferCount >= 5) {
					const nextCompensationSeconds = Math.max(
						this.playbackLatencyCompensationSeconds,
						Math.min(0.25, offset + 0.01),
					);
					if (
						nextCompensationSeconds >
						this.playbackLatencyCompensationSeconds + 0.001
					) {
						this.playbackLatencyCompensationSeconds = nextCompensationSeconds;
						this.setMixOrigin();
					}
					const resyncStartTime = this.getPlaybackTime();
					if (this.clipIterators.get(clip.id) === iterator) this.clipIterators.delete(clip.id);
					void this.runClipIterator({ clip, startTime: resyncStartTime, sessionId });
					return;
				}
				continue;
			}
			const node = audioContext.createBufferSource();
			node.buffer = buffer;
			if (clip.retime) node.playbackRate.value = rate;
			const clipGain = audioContext.createGain();
			clipGain.gain.value = clip.volume;
			node.connect(clipGain);
			clipGain.connect(this.clipOut(clip));
			if (offset <= 0) {
				startOnGrid(node, startTimestamp, 0);
				this.openBus(startTimestamp);
			} else {
				// A late piece ends where it would have ended on time. Don't overlap the next piece.
				node.start(now, offset * rate);
				node.stop(startTimestamp + buffer.duration / rate);
			}
			consecutiveDroppedBufferCount = 0;

			if (clip.envelope) {
				// Fades / ducking / keyframed volume for this piece of the clip.
				const fromLocal = timelineTime - clip.startTime;
				scheduleEnvelopeOnGain({
					gain: clipGain.gain,
					env: clip.envelope,
					contextTime: startTimestamp,
					fromLocal,
					toLocal: fromLocal + buffer.duration / node.playbackRate.value,
					now: audioContext.currentTime,
				});
			}

			const fromLocal = timelineTime - clip.startTime;
			this.trackGain(clip.id, { gain: clipGain, contextTime: startTimestamp, fromLocal, toLocal: fromLocal + buffer.duration / node.playbackRate.value, prepared: false }, node);
			this.queuedSources.add(node);
			node.addEventListener("ended", () => {
				node.disconnect();
				clipGain.disconnect();
				this.queuedSources.delete(node);
			});

			const aheadTime = timelineTime - this.getPlaybackTime();
			if (aheadTime >= AUDIO_AHEAD_SECONDS) {
				// perf, 13.11: decoding resumes when the sound queued ahead is down to AUDIO_AHEAD_SECONDS − AUDIO_REFILL_SECONDS,
				// then fills it in one go: one wait per half second of sound, not one per decoded buffer (~21 ms each).
				await this.waitUntilCaughtUp({ timelineTime, targetAhead: AUDIO_AHEAD_SECONDS - AUDIO_REFILL_SECONDS });
				if (sessionId !== this.playbackSessionId) return;
			}
		}

		} catch (error) {
			// An edit, seek or stop during playback disposes the decoder this loop was reading
			// (InputDisposedError): that session is over and a new one already took its place.
			if (sessionId === this.playbackSessionId && this.editor.playback.getIsPlaying()) {
				console.warn("Audio clip playback stopped:", error);
			}
			// A rejected next() need not close an async iterator itself. Release only our decoder read.
			try { await iterator?.return(); } catch {}
		} finally {
			// A seek can already have installed another iterator with the same clip ID.
			if (iterator && this.clipIterators.get(clip.id) === iterator) this.clipIterators.delete(clip.id);
		}

		// don't remove from activeClipIds - prevents scheduler from restarting this clip
		// the set is cleared on stopPlayback anyway
	}

	private async schedulePreparedClip({
		clip,
		startTime,
		sessionId,
	}: {
		clip: AudioClipSource;
		startTime: number;
		sessionId: number;
	}): Promise<void> {
		const audioContext = this.ensureAudioContext();
		if (!audioContext) return;

		let buffer: AudioBuffer | null;
		try {
			buffer = await this.getPreparedClipBuffer({ clip });
		} catch (error) {
			// Offline retime preparation can fail (for example under memory pressure).
			// The failed promise is evicted by keepSized; never let the detached
			// scheduler reject or substitute incorrectly retimed playback.
			if (sessionId === this.playbackSessionId && this.editor.playback.getIsPlaying()) {
				console.warn("Failed to prepare clip audio:", error);
			}
			return;
		}
		if (!buffer || !this.editor.playback.getIsPlaying()) return;
		if (sessionId !== this.playbackSessionId) return;

		const clipStart = clip.startTime;
		const clipEnd = clip.startTime + clip.duration;
		const playbackTimeAfterReady = this.getPlaybackTime();
		const effectiveStartTime = Math.max(
			startTime,
			clipStart,
			playbackTimeAfterReady,
		);
		if (effectiveStartTime >= clipEnd) {
			return;
		}

		const node = audioContext.createBufferSource();
		node.buffer = buffer;
		const clipGain = audioContext.createGain();
		node.connect(clipGain);
		clipGain.connect(this.clipOut(clip));

		const startTimestamp =
			this.playbackStartContextTime +
			this.playbackLatencyCompensationSeconds +
			(effectiveStartTime - this.playbackStartTime);
		const clipOffset = effectiveStartTime - clipStart;
		let actualStartTimestamp = startTimestamp;
		let actualClipOffset = clipOffset;

		if (startTimestamp >= audioContext.currentTime) {
			startOnGrid(node, startTimestamp, clipOffset);
			this.openBus(startTimestamp);
		} else {
			const lateOffset = audioContext.currentTime - startTimestamp;
			actualStartTimestamp = audioContext.currentTime;
			actualClipOffset = clipOffset + lateOffset;
			startOnGrid(node, actualStartTimestamp, actualClipOffset);
		}

		this.scheduleClipGainAutomation({
			audioContext,
			clip,
			clipGain,
			startTimestamp: actualStartTimestamp,
			startLocalTime: actualClipOffset,
		});
		this.trackGain(clip.id, { gain: clipGain, contextTime: actualStartTimestamp, fromLocal: actualClipOffset, toLocal: clip.duration, prepared: true }, node);

		this.queuedSources.add(node);
		node.addEventListener("ended", () => {
			node.disconnect();
			clipGain.disconnect();
			this.queuedSources.delete(node);
		});
	}

	private waitUntilCaughtUp({
		timelineTime,
		targetAhead,
	}: {
		timelineTime: number;
		targetAhead: number;
	}): Promise<void> {
		// perf, 13.11: one timer for the time the playback needs to catch up (the audio clock runs in real time), checked
		// again when it fires — not a 100 ms poll per wait (58 intervals were set in 3 s of playing a talk with music).
		// A pause is seen within CATCH_UP_CHECK_MS.
		return new Promise((resolve) => {
			const check = () => {
				if (!this.editor.playback.getIsPlaying()) {
					resolve();
					return;
				}
				const ahead = timelineTime - this.getPlaybackTime();
				if (ahead < targetAhead) {
					resolve();
					return;
				}
				setTimeout(check, Math.min(CATCH_UP_CHECK_MS, Math.max(10, (ahead - targetAhead) * 1000 + 5)));
			};
			check();
		});
	}

	private disposeSinks(): void {
		for (const iterator of this.clipIterators.values()) {
			void iterator.return();
		}
		this.clipIterators.clear();
		this.activeClipIds.clear();

		for (const input of this.inputs.values()) {
			input.dispose();
		}
		this.inputs.clear();
		this.sinks.clear();
		this.pendingSinks.clear();
		this.sinkGeneration++;
	}

	private shouldUsePreparedClipBuffer({
		clip,
	}: {
		clip: AudioClipSource;
	}): boolean {
		return (
			this.hasCurveRetime({ clip }) ||
			hasAnimatedVolume({ element: clip.timelineElement }) ||
			shouldMaintainPitch({
				rate: clip.retime?.rate ?? 1,
				maintainPitch: clip.retime?.maintainPitch,
			})
		);
	}

	private hasCurveRetime({ clip }: { clip: AudioClipSource }): boolean {
		const mode = (clip.retime as { mode?: unknown } | undefined)?.mode;
		return mode === "curve";
	}

	private scheduleClipGainAutomation({
		audioContext,
		clip,
		clipGain,
		startTimestamp,
		startLocalTime,
	}: {
		audioContext: AudioContext;
		clip: AudioClipSource;
		clipGain: GainNode;
		startTimestamp: number;
		startLocalTime: number;
	}): void {
		if (clip.envelope) {
			scheduleEnvelopeOnGain({
				gain: clipGain.gain,
				env: clip.envelope,
				contextTime: startTimestamp,
				fromLocal: startLocalTime,
				toLocal: clip.duration,
				now: audioContext.currentTime,
			});
			return;
		}

		clipGain.gain.cancelScheduledValues(startTimestamp);
		clipGain.gain.setValueAtTime(clip.volume, startTimestamp);

		if (!hasAnimatedVolume({ element: clip.timelineElement })) {
			return;
		}

		const points = buildAudioGainAutomation({
			element: clip.timelineElement,
			fromLocalTime: startLocalTime,
			toLocalTime: clip.duration,
		});

		if (points.length === 0) {
			return;
		}

		clipGain.gain.setValueAtTime(points[0].gain, startTimestamp);
		for (let index = 1; index < points.length; index++) {
			const point = points[index];
			const pointTimestamp =
				startTimestamp + (point.localTime - startLocalTime);
			if (pointTimestamp < audioContext.currentTime) {
				continue;
			}

			clipGain.gain.linearRampToValueAtTime(point.gain, pointTimestamp);
		}
	}

	private buildPreparedClipCacheKey({
		clip,
	}: {
		clip: AudioClipSource;
	}): string {
		return JSON.stringify({
			id: clip.id,
			sourceKey: clip.sourceKey,
			startTime: clip.startTime,
			duration: clip.duration,
			trimStart: clip.trimStart,
			trimEnd: clip.trimEnd,
			retime: clip.retime ?? null,
		});
	}

	private async getPreparedClipBuffer({
		clip,
	}: {
		clip: AudioClipSource;
	}): Promise<AudioBuffer | null> {
		const cacheKey = this.buildPreparedClipCacheKey({ clip });
		const existing = this.preparedClipBuffers.get(cacheKey);
		if (existing) {
			return existing;
		}

		const promise = (async () => {
			const audioContext = this.ensureAudioContext();
			if (!audioContext) {
				return null;
			}

			const decodedBuffer = await this.getDecodedBuffer({ clip });
			if (!decodedBuffer) {
				return null;
			}

			return await renderRetimedBuffer({
				audioContext,
				sourceBuffer: decodedBuffer,
				trimStart: clip.trimStart,
				clipDuration: clip.duration,
				retime: clip.retime,
				maintainPitch: clip.retime?.maintainPitch === true,
			});
		})();

		this.keepSized(this.preparedClipBuffers, cacheKey, promise, this.budgets[0]);
		return promise;
	}

	private async getDecodedBuffer({
		clip,
	}: {
		clip: AudioClipSource;
	}): Promise<AudioBuffer | null> {
		const existing = this.decodedBuffers.get(clip.sourceKey);
		if (existing) {
			return existing;
		}

		const promise = this.decodeClipBuffer({ clip });
		this.keepSized(this.decodedBuffers, clip.sourceKey, promise, this.budgets[1]);
		return promise;
	}

	/** Kept with its size once decoded (the budget counts float samples: length × channels × 4 bytes). */
	private keepSized(cache: LruBytes<string, Promise<AudioBuffer | null>>, key: string, promise: Promise<AudioBuffer | null>, member: BudgetMember): void {
		cache.set(key, promise, 0);
		void promise.then(
			(buffer) => {
				// A prior decode can finish after a clear/replacement. It must not size
				// the new entry. A failed decode is not a cacheable audio result.
				if (cache.peek(key) !== promise) return;
				if (!buffer) { cache.delete(key); return; }
				cache.resize(key, buffer.length * buffer.numberOfChannels * 4);
				noteUse(member);
			},
			() => { if (cache.peek(key) === promise) cache.delete(key); },
		);
	}

	private async decodeClipBuffer({
		clip,
	}: {
		clip: AudioClipSource;
	}): Promise<AudioBuffer | null> {
		const audioContext = this.ensureAudioContext();
		if (!audioContext) {
			return null;
		}

		const input = new Input({
			source: fileSource(clip.file),
			formats: ALL_FORMATS,
		});

		try {
			const audioTrack = await input.getPrimaryAudioTrack();
			if (!audioTrack) {
				return null;
			}

			const sink = new AudioBufferSink(audioTrack);
			const chunks: AudioBuffer[] = [];
			let totalSamples = 0;

			for await (const { buffer } of sink.buffers(0)) {
				chunks.push(buffer);
				totalSamples += buffer.length;
			}

			if (chunks.length === 0) {
				return null;
			}

			const targetSampleRate = audioContext.sampleRate;
			const nativeSampleRate = chunks[0].sampleRate;
			const numChannels = Math.min(2, chunks[0].numberOfChannels);
			const nativeChannels = Array.from(
				{ length: numChannels },
				() => new Float32Array(totalSamples),
			);

			let offset = 0;
			for (const chunk of chunks) {
				for (let channel = 0; channel < numChannels; channel++) {
					// a 5.1 source heard in stereo (its centre kept), as the export mixes it (media/audio-gather.ts)
					nativeChannels[channel].set(
						numChannels === 2 ? stereoChannel(chunk, channel as 0 | 1) : chunk.getChannelData(Math.min(channel, chunk.numberOfChannels - 1)),
						offset,
					);
				}
				offset += chunk.length;
			}

			const outputSamples = Math.ceil(
				totalSamples * (targetSampleRate / nativeSampleRate),
			);
			const offlineContext = new OfflineAudioContext(
				numChannels,
				outputSamples,
				targetSampleRate,
			);
			const nativeBuffer = audioContext.createBuffer(
				numChannels,
				totalSamples,
				nativeSampleRate,
			);

			for (let channel = 0; channel < numChannels; channel++) {
				nativeBuffer.copyToChannel(nativeChannels[channel], channel);
			}

			const sourceNode = offlineContext.createBufferSource();
			sourceNode.buffer = nativeBuffer;
			sourceNode.connect(offlineContext.destination);
			sourceNode.start(0);

			return await offlineContext.startRendering();
		} catch (error) {
			console.warn("Failed to decode clip audio:", error);
			return null;
		} finally {
			input.dispose();
		}
	}

	private pendingSinks = new Map<string, Promise<AudioBufferSink | null>>();

	private async getAudioSink({
		clip,
	}: {
		clip: AudioClipSource;
	}): Promise<AudioBufferSink | null> {
		const existingSink = this.sinks.get(clip.sourceKey);
		if (existingSink) return existingSink;
		// Many clips of one source (a cut-up video) start together: they share one decoder
		// instead of each opening its own (the extra ones were never disposed).
		const pending = this.pendingSinks.get(clip.sourceKey);
		if (pending) return pending;
		const created = this.createAudioSink({ clip }).finally(() => {
			if (this.pendingSinks.get(clip.sourceKey) === created) this.pendingSinks.delete(clip.sourceKey);
		});
		this.pendingSinks.set(clip.sourceKey, created);
		return created;
	}

	private async createAudioSink({
		clip,
	}: {
		clip: AudioClipSource;
	}): Promise<AudioBufferSink | null> {
		const generation = this.sinkGeneration;
		let input: Input | null = null;
		try {
			input = new Input({
				source: fileSource(clip.file),
				formats: ALL_FORMATS,
			});
			const audioTrack = await input.getPrimaryAudioTrack();
			if (!audioTrack) return null;

			const sink = new AudioBufferSink(audioTrack);
			if (generation !== this.sinkGeneration) {
				// The timeline changed while this decoder opened: it belongs to a dead session.
				return null;
			}
			this.inputs.set(clip.sourceKey, input);
			this.sinks.set(clip.sourceKey, sink);
			// The manager now owns the input and will dispose it when the session closes.
			input = null;
			return sink;
		} catch (error) {
			console.warn("Failed to initialize audio sink:", error);
			return null;
		} finally {
			// Failed/obsolete opens must close the Input too, even if track discovery threw.
			try { input?.dispose(); } catch (error) {
				console.warn("Failed to dispose audio input:", error);
			}
		}
	}
}

/** Resolves once the context reports a real output timestamp (max ~300 ms). */
async function waitForOutputClock(audioContext: AudioContext): Promise<void> {
	if (typeof audioContext.getOutputTimestamp !== "function") return;
	const deadline = performance.now() + 300;
	while (performance.now() < deadline) {
		const { contextTime, performanceTime } = audioContext.getOutputTimestamp();
		if ((contextTime ?? 0) > 0 && (performanceTime ?? 0) > 0) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}
