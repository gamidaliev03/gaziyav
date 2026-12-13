import type {
	AudioElement,
	VideoElement,
	LibraryAudioElement,
	RetimeConfig,
	SceneTracks,
} from "@/timeline";
import { shouldMaintainPitch } from "@/retime/rate";
import { t } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { applyAudioMasteringToBuffer } from "@/media/audio-mastering";
import type { AudioCapableElement } from "@/timeline/audio-state";
import {
	isElementMuted,
	resolveEffectiveAudioGain,
} from "@/timeline/audio-state";
import { doesElementHaveEnabledAudio } from "@/timeline/audio-separation";
import { canElementHaveAudio, hasMediaId } from "@/timeline/element-utils";
import { canTrackHaveAudio } from "@/timeline";
import { mediaSupportsAudio } from "@/media/media-utils";
import { getSourceTimeAtClipTime, renderRetimedBuffer, sourceTimeMapper } from "@/retime";
import { Input, ALL_FORMATS, AudioBufferSink } from "mediabunny";
// Safari up to 18 has no AudioDecoder for pages: AAC goes through the system decoder there (a no-op elsewhere)
import "./aac-fallback";
import { fileSource } from "@/media/file-source";
import { gatherChunks, stereoSources, trackBase } from "@/media/audio-gather";
import { clipSampleSpan, clipTimeAtSample, smoothSpeechCut } from "@/media/clip-samples";
import { TICKS_PER_SECOND } from "@/wasm";
import {
	computeRmsBuckets,
	type SampleBucket,
} from "@/media/waveform-summary";
import {
	type ClipEnvelope,
	type DuckRange,
	collectVoiceElements,
	collectVoiceRanges,
	isVoiceElement,
	voiceSourceOf,
	isEnvelopeDynamic,
	makeClipEnvelope,
	renderEnvelopeGains,
} from "@/sounds/mix/envelope";
import { normalizeLoudness } from "@/sounds/mix/loudness";
import { analyseSpeech, speechIfReady } from "@/sounds/mix/speech";
import { fxSettingsKey, fxSettingsOf, readFxChain } from "@/sounds/mix/fx";
import { create } from "zustand";
import { CENTRE, isPanned, panMatrix, readPan, renderPanValues, writePanMatrix } from "@/sounds/mix/pan";
import { toast } from "sonner";
import { libraryCopy, useMissingLibrary } from "@/library/missing";
import { applyMasterToBuffer } from "@/sound/master";
import { isTrackSilent, ownTrackOf, silencedBySolo } from "@/sound/solo";
import { hasMixState } from "@/sound/console/model";
import { type ConsoleSource, renderConsoleMix } from "@/sound/engine/offline";
import { DEMO } from "@/demo/flag";
import { AudioFxPreview, type AudioFxRequest } from "@/media/audio-fx-preview";

// ---- Per-clip audio effects (sounds/mix/fx.ts) ----
// Each clip source + effect chain + settings is rendered once on this Mac (/api/audio/fx) into a WAV of exactly the
// same length. Preview, timeline waveforms, and export share each render.
const fxListeners = new Set<() => void>();
export function subscribeFxRendered(listener: () => void): () => void {
	fxListeners.add(listener);
	return () => fxListeners.delete(listener);
}

/** Clips whose effects are rendering now (the inspector's «Applying…»), and the last error per clip. */
export const useAudioFxStatus = create<{ applying: Record<string, boolean>; error: Record<string, string> }>(() => ({ applying: {}, error: {} }));
const fxPreview = new AudioFxPreview(
	({ elementId, name }, applying, error) => {
		const message = error === undefined ? "" : error instanceof Error ? error.message : String(error);
		useAudioFxStatus.setState((state) => {
			if (!!state.applying[elementId] === applying && (state.error[elementId] ?? "") === message) return state;
			const running = { ...state.applying };
			const errors = { ...state.error };
			if (applying) running[elementId] = true;
			else delete running[elementId];
			if (message) errors[elementId] = message;
			else delete errors[elementId];
			return { applying: running, error: errors };
		});
		if (message) toast.error(t("Audio effects on «{name}»: {message}", { name, message }));
	},
	() => {
		for (const listener of fxListeners) listener();
	},
);

// Relinking an asset retains its media id. Its replacement file needs its own source and render cache entries.
const fxSourceFiles = new WeakMap<File, number>();
let nextFxSourceFile = 0;
function fxSourceOf(asset: MediaAsset): string {
	let fileId = fxSourceFiles.get(asset.file);
	if (fileId === undefined) {
		fileId = ++nextFxSourceFile;
		fxSourceFiles.set(asset.file, fileId);
	}
	return `media:${asset.id}:${fileId}`;
}

function fxKey(element: AudioCapableElement, mediaAsset: MediaAsset | null): { key: string; chain: string; settings: string; source: string } | null {
	if (DEMO) return null;
	const chain = readFxChain(element);
	if (chain.length === 0) return null;
	const source =
		element.type === "audio" && element.sourceType === "library"
			? `library:${element.sourceUrl}`
			: mediaAsset
				? fxSourceOf(mediaAsset)
				: null;
	if (!source) return null;
	const settings = fxSettingsOf(element);
	const settingsKey = fxSettingsKey(settings);
	return {
		key: `${source}|${chain.join(",")}${settingsKey ? `|${settingsKey}` : ""}`,
		chain: chain.join(","),
		settings: Object.keys(settings).length ? JSON.stringify(settings) : "",
		source,
	};
}

function encodeWav(buffer: AudioBuffer): Blob {
	const channels = Math.min(MAX_AUDIO_CHANNELS, buffer.numberOfChannels);
	const frames = buffer.length;
	const data = new DataView(new ArrayBuffer(44 + frames * channels * 2));
	const text = (at: number, s: string) => {
		for (let i = 0; i < s.length; i++) data.setUint8(at + i, s.charCodeAt(i));
	};
	text(0, "RIFF");
	data.setUint32(4, 36 + frames * channels * 2, true);
	text(8, "WAVE");
	text(12, "fmt ");
	data.setUint32(16, 16, true);
	data.setUint16(20, 1, true);
	data.setUint16(22, channels, true);
	data.setUint32(24, buffer.sampleRate, true);
	data.setUint32(28, buffer.sampleRate * channels * 2, true);
	data.setUint16(32, channels * 2, true);
	data.setUint16(34, 16, true);
	text(36, "data");
	data.setUint32(40, frames * channels * 2, true);
	const chans = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
	let o = 44;
	for (let i = 0; i < frames; i++) {
		for (const ch of chans) {
			const v = Math.max(-1, Math.min(1, ch[i]));
			data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
			o += 2;
		}
	}
	return new Blob([data.buffer], { type: "audio/wav" });
}

async function decodeSourceForFx(element: AudioCapableElement, mediaAsset: MediaAsset | null): Promise<AudioBuffer> {
	const context = createAudioContext({ sampleRate: EXPORT_SAMPLE_RATE });
	try {
		let buffer: AudioBuffer | null = null;
		if (element.type === "audio" && element.sourceType === "library") {
			const file = await loadLibraryFile(element.sourceUrl, element.name);
			buffer = await context.decodeAudioData(await file.arrayBuffer());
		} else if (mediaAsset) {
			buffer = await resolveAudioBufferForAsset({ asset: mediaAsset, audioContext: context });
		}
		if (!buffer) throw new Error("This clip has no readable audio.");
		return buffer;
	} finally {
		void context.close();
	}
}

/** The decoded source as WAV, kept for the clip's next renders (a slider moved again re-renders from it). */
const fxSources = new Map<string, Promise<Blob>>();

function fxRequest(element: AudioCapableElement, mediaAsset: MediaAsset | null): AudioFxRequest | null {
	const id = fxKey(element, mediaAsset);
	if (!id) return null;
	return {
		...id,
		elementId: element.id,
		name: element.name,
		render: async () => {
			let wav = fxSources.get(id.source);
			if (!wav) {
				wav = decodeSourceForFx(element, mediaAsset).then(encodeWav);
				fxSources.set(id.source, wav);
				wav.catch(() => fxSources.delete(id.source));
			}
			const query = new URLSearchParams({ chain: id.chain });
			if (id.settings) query.set("settings", id.settings);
			const r = await fetch(`/api/audio/fx?${query}`, {
				method: "POST",
				headers: { "Content-Type": "audio/wav", "X-Studio": "1" },
				body: await wav,
			});
			if (!r.ok) {
				const data = await r.json().catch(() => null);
				throw new Error(data?.error ?? t("Audio effects failed (HTTP {status}).", { status: r.status }));
			}
			return new File([await r.blob()], `${element.name} (effects).wav`, { type: "audio/wav" });
		},
	};
}

/** Export always waits for the exact render of its snapshot. */
export function processedAudio(element: AudioCapableElement, mediaAsset: MediaAsset | null): Promise<File> | null {
	const request = fxRequest(element, mediaAsset);
	return request ? fxPreview.render(request).then(({ file }) => file) : null;
}

/** Playback and the timeline waveform use the same ready sound, including the previous settings while rendering. */
export function audioFxForPlayback(element: AudioCapableElement, mediaAsset: MediaAsset | null) {
	const id = fxKey(element, mediaAsset);
	return id ? fxPreview.playing(element.id, id.key) : null;
}

export const audioFxPlaybackKey = (elementId: string) => fxPreview.playing(elementId)?.key ?? "";

/** Only committed edits in the active timeline may replace the clip's preview request. */
export function syncAudioFxPreview(tracks: SceneTracks | null, mediaAssets: MediaAsset[]): void {
	const requests: AudioFxRequest[] = [];
	if (tracks && !DEMO) {
		const media = new Map(mediaAssets.map((asset) => [asset.id, asset]));
		for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
			for (const element of track.elements) {
				if (!canElementHaveAudio(element)) continue;
				const asset = hasMediaId(element) ? media.get(element.mediaId) ?? null : null;
				if (!doesElementHaveEnabledAudio({ element, mediaAsset: asset })) continue;
				const request = fxRequest(element, asset);
				if (request) requests.push(request);
			}
		}
	}
	fxPreview.sync(requests);
}

/** Diagnostics (e2e): the processed audio of a clip as the export takes it. */
if (typeof window !== "undefined") {
	(window as unknown as { __gzAudioFx?: unknown }).__gzAudioFx = {
		render: async (element: AudioCapableElement, mediaAsset: MediaAsset | null) => {
			const file = await processedAudio(element, mediaAsset);
			return file ? new Uint8Array(await file.arrayBuffer()) : null;
		},
		key: (element: AudioCapableElement, mediaAsset: MediaAsset | null) => fxKey(element, mediaAsset)?.key ?? null,
		ready: (element: AudioCapableElement, mediaAsset: MediaAsset | null) => {
			const id = fxKey(element, mediaAsset);
			return !!id && fxPreview.isReady(id.key);
		},
		/** The export's own mix (collectAudioElements → processedAudio) of these tracks, as a 16-bit WAV. */
		exportMix: async (tracks: SceneTracks, mediaAssets: MediaAsset[], duration: number) => {
			const buffer = await createTimelineAudioBuffer({ tracks, mediaAssets, duration, normalize: false });
			return buffer ? new Uint8Array(await encodeWav(buffer).arrayBuffer()) : null;
		},
	};
}

/** Runs voice-activity analysis for every voice clip (export waits for it; preview warms it up). */
export async function prepareSpeech({
	tracks,
	mediaAssets,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
}): Promise<void> {
	const jobs: Array<Promise<unknown>> = [];
	for (const voice of collectVoiceElements({ tracks, mediaAssets })) {
		const source = voiceSourceOf(voice);
		if (source) jobs.push(analyseSpeech(source));
	}
	await Promise.all(jobs);
}

const MAX_AUDIO_CHANNELS = 2;
const EXPORT_SAMPLE_RATE = 48000;

export interface AudioDecodeFailureDetail {
	clipId: string;
	clipName?: string;
	assetId?: string;
	interval?: { from: number; to: number };
	cause?: unknown;
}

/** Raised when an unmuted audio source (or one of its windows) fails to decode during export mixing. */
export class AudioDecodeError extends Error {
	readonly clipId: string;
	readonly clipName?: string;
	readonly assetId?: string;
	readonly interval?: { from: number; to: number };
	readonly cause?: unknown;

	constructor(detail: AudioDecodeFailureDetail, message?: string) {
		const target = detail.clipName ? `«${detail.clipName}» (${detail.clipId})` : detail.clipId;
		const assetPart = detail.assetId ? ` [asset ${detail.assetId}]` : "";
		const spanPart = detail.interval
			? ` at ${detail.interval.from.toFixed(2)}s–${detail.interval.to.toFixed(2)}s`
			: "";
		const reason = detail.cause instanceof Error ? detail.cause.message : typeof detail.cause === "string" && detail.cause ? detail.cause : "";
		super(message ?? `Failed to decode audio for ${target}${assetPart}${spanPart}${reason ? `: ${reason}` : ""}`);
		this.name = "AudioDecodeError";
		this.clipId = detail.clipId;
		this.clipName = detail.clipName;
		this.assetId = detail.assetId;
		this.interval = detail.interval;
		this.cause = detail.cause;
	}
}

export interface AudioMixWarning {
	clipId: string;
	clipName?: string;
	assetId?: string;
	interval?: { from: number; to: number };
	message: string;
}

export interface AudibleInputManifestEntry {
	elementId: string;
	elementName?: string;
	trackId?: string;
	kind: "audio" | "video" | "library";
	assetId?: string;
	startTime: number;
	duration: number;
	muted: boolean;
	expectsAudio: boolean;
}

export function isAudioAbortError(error: unknown): boolean {
	return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}

function throwIfAborted(signal?: AbortSignal): void {
	if (!signal?.aborted) return;
	if (signal.reason instanceof Error) {
		if (signal.reason.name === "AbortError") throw signal.reason;
		const err = new DOMException(signal.reason.message || "Audio mix cancelled", "AbortError");
		throw err;
	}
	throw new DOMException("Audio mix cancelled", "AbortError");
}

function disconnectBufferSource(node: AudioBufferSourceNode): void {
	try {
		node.stop();
	} catch {}
	try {
		node.disconnect();
	} catch {}
}

async function resampleAudioBuffer({
	buffer,
	written,
	targetSampleRate,
	signal,
}: {
	buffer: AudioBuffer;
	written: number;
	targetSampleRate: number;
	signal?: AbortSignal;
}): Promise<AudioBuffer> {
	throwIfAborted(signal);
	const offlineContext = new OfflineAudioContext(
		buffer.numberOfChannels,
		Math.max(1, Math.ceil(written * (targetSampleRate / buffer.sampleRate))),
		targetSampleRate,
	);
	const sourceNode = offlineContext.createBufferSource();
	sourceNode.buffer = buffer;
	sourceNode.connect(offlineContext.destination);
	sourceNode.start(0);
	const onAbort = () => disconnectBufferSource(sourceNode);
	signal?.addEventListener("abort", onAbort, { once: true });
	try {
		const rendered = await offlineContext.startRendering();
		throwIfAborted(signal);
		return rendered;
	} finally {
		signal?.removeEventListener("abort", onAbort);
		disconnectBufferSource(sourceNode);
	}
}

async function closeAudioContextOnce(context: AudioContext): Promise<void> {
	if (typeof context.close !== "function") return;
	if ("state" in context && context.state === "closed") return;
	await Promise.resolve(context.close()).catch(() => {});
}

export interface CollectedAudioElement {
	timelineElement: AudioCapableElement;
	/** Null for a video's own sound: only the part this clip plays is decoded, when it is mixed. */
	buffer: AudioBuffer | null;
	asset?: MediaAsset;
	startTime: number;
	duration: number;
	trimStart: number;
	trimEnd: number;
	volume: number;
	muted: boolean;
	retime?: RetimeConfig;
	/** Volume × fades × ducking, shared with preview playback. */
	envelope: ClipEnvelope;
	/** The track it plays on (the mixer's strips are per track). */
	trackId?: string;
}

const envelopeFor = (
	element: AudioCapableElement,
	voiceRanges: readonly DuckRange[],
	trackMuted = false,
): ClipEnvelope =>
	makeClipEnvelope({
		element,
		startTime: element.startTime / TICKS_PER_SECOND,
		duration: element.duration / TICKS_PER_SECOND,
		voiceRanges,
		trackMuted,
	});

export function createAudioContext({
	sampleRate,
}: {
	sampleRate?: number;
} = {}): AudioContext {
	const AudioContextConstructor =
		window.AudioContext ||
		(window as typeof window & { webkitAudioContext?: typeof AudioContext })
			.webkitAudioContext;

	return new AudioContextConstructor(sampleRate ? { sampleRate } : undefined);
}

export interface DecodedAudio {
	samples: Float32Array;
	sampleRate: number;
}

export async function decodeAudioToFloat32({
	audioBlob,
	sampleRate,
}: {
	audioBlob: Blob;
	sampleRate?: number;
}): Promise<DecodedAudio> {
	const arrayBuffer = await audioBlob.arrayBuffer();
	const audioContext = createAudioContext({ sampleRate });
	let audioBuffer: AudioBuffer;
	try {
		audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
	} finally {
		await audioContext.close().catch(() => {});
	}

	// mix down to mono
	const numChannels = audioBuffer.numberOfChannels;
	const length = audioBuffer.length;
	const samples = new Float32Array(length);
	const channels = Array.from({ length: numChannels }, (_, index) => audioBuffer.getChannelData(index));

	for (let i = 0; i < length; i++) {
		let sum = 0;
		for (const channel of channels) sum += channel[i];
		samples[i] = sum / numChannels;
	}

	return { samples, sampleRate: audioBuffer.sampleRate };
}

export interface AudibleElementCandidate {
	element: AudioElement | VideoElement;
	mediaAsset: MediaAsset | null;
	/** The track it is on. */
	trackId?: string;
}

export function collectAudibleCandidates({
	tracks,
	mediaAssets,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
}): AudibleElementCandidate[] {
	const allTracks = [...tracks.overlay, tracks.main, ...tracks.audio];
	const mediaMap = new Map(mediaAssets.map((a) => [a.id, a]));
	const candidates: AudibleElementCandidate[] = [];
	// muted, or silenced by another track's Solo (sound/solo.ts): the same answer the player gets
	const silenced = silencedBySolo(tracks);

	for (const track of allTracks) {
		if (isTrackSilent(track, silenced)) continue;

		for (const element of track.elements) {
			if (!canElementHaveAudio(element)) continue;
			if (element.duration <= 0) continue;

			const mediaAsset = hasMediaId(element)
				? (mediaMap.get(element.mediaId) ?? null)
				: null;
			if (!doesElementHaveEnabledAudio({ element, mediaAsset })) continue;

			candidates.push({ element, mediaAsset, trackId: track.id });
		}
	}

	return candidates;
}

/** Builds an explicit manifest of audible inputs after range, track mute, solo, and element audio resolution. */
export function buildAudibleInputManifest({
	tracks,
	mediaAssets,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
}): AudibleInputManifestEntry[] {
	const candidates = collectAudibleCandidates({ tracks, mediaAssets });
	return candidates.map(({ element, mediaAsset, trackId }) => {
		const muted = isElementMuted({ element });
		const kind: AudibleInputManifestEntry["kind"] =
			element.type === "video"
				? "video"
				: element.sourceType === "library"
					? "library"
					: "audio";
		const expectsAudio =
			!muted &&
			(kind !== "video" || (mediaAsset != null && mediaSupportsAudio({ media: mediaAsset })));
		return {
			elementId: element.id,
			elementName: element.name,
			trackId,
			kind,
			assetId: mediaAsset?.id,
			startTime: element.startTime / TICKS_PER_SECOND,
			duration: element.duration / TICKS_PER_SECOND,
			muted,
			expectsAudio,
		};
	});
}

export function timelineHasAudio({
	tracks,
	mediaAssets,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
}): boolean {
	return collectAudibleCandidates({ tracks, mediaAssets }).some(
		({ element }) => !isElementMuted({ element }),
	);
}

/** Sound the export is meant to carry, even if mixing or encoding that sound later fails. */
export async function timelineExpectsExportAudio({ tracks, mediaAssets }: { tracks: SceneTracks; mediaAssets: MediaAsset[] }): Promise<boolean> {
	const unknownVideos = new Set<File>();
	for (const { element, mediaAsset } of collectAudibleCandidates({ tracks, mediaAssets })) {
		if (isElementMuted({ element })) continue;
		if (element.type === "audio" || mediaAsset?.hasAudio === true) return true;
		if (mediaAsset) unknownVideos.add(mediaAsset.file);
	}
	// Older imports may lack the audio metadata. Read their container headers without decoding samples.
	for (const file of unknownVideos) {
		const input = new Input({ source: fileSource(file), formats: ALL_FORMATS });
		try {
			if (await input.getPrimaryAudioTrack()) return true;
		} catch {
			return true; // Unreadable media cannot establish that the export is intentionally silent.
		} finally {
			input.dispose();
		}
	}
	return false;
}

export async function collectAudioElements({
	tracks,
	mediaAssets,
	audioContext,
	allowPartial = false,
	signal,
	onWarning,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	audioContext: AudioContext;
	/** Explicit opt-in bypass to continue with a warning when an unmuted source fails to decode. */
	allowPartial?: boolean;
	signal?: AbortSignal;
	onWarning?: (warning: AudioMixWarning) => void;
}): Promise<CollectedAudioElement[]> {
	throwIfAborted(signal);
	const candidates = collectAudibleCandidates({ tracks, mediaAssets });
	await prepareSpeech({ tracks, mediaAssets });
	throwIfAborted(signal);
	const voiceRanges = collectVoiceRanges({ tracks, mediaAssets, speech: speechIfReady });
	const mediaMap = new Map<string, MediaAsset>(
		mediaAssets.map((media) => [media.id, media]),
	);
	const pendingElements: Array<Promise<CollectedAudioElement | null>> = [];
	// A long video cut into 50 clips is one source: decoded once, one source at a time. Each clip used to decode the
	// whole file at once, in parallel, which filled the memory ("Array buffer allocation failed") and froze the Mac.
	const decoded = new Map<string, Promise<AudioBuffer | null>>();
	let queue: Promise<unknown> = Promise.resolve();
	const decodeOnce = (key: string, decode: () => Promise<AudioBuffer | null>) => {
		let pending = decoded.get(key);
		if (!pending) {
			const run = () => {
				throwIfAborted(signal);
				return decode();
			};
			pending = queue.then(run, run);
			decoded.set(key, pending);
			queue = pending.catch(() => {});
		}
		return pending;
	};

	const reportOrThrow = (detail: AudioDecodeFailureDetail): null => {
		const error = new AudioDecodeError(detail);
		if (!allowPartial) throw error;
		onWarning?.({
			clipId: error.clipId,
			clipName: error.clipName,
			assetId: error.assetId,
			interval: error.interval,
			message: error.message,
		});
		return null;
	};

	for (const { element, mediaAsset, trackId } of candidates) {
		throwIfAborted(signal);
		const muted = isElementMuted({ element });
		// Explicitly muted elements are intentionally silent and never need decoding or fail the mix.
		if (muted) continue;

		if (element.type === "audio") {
			const clipStart = element.startTime / TICKS_PER_SECOND;
			const clipDuration = element.duration / TICKS_PER_SECOND;
			const assetId = element.sourceType === "upload" ? element.mediaId : undefined;
			const sourceKey = element.sourceType === "upload" ? `asset:${element.mediaId}` : `library:${element.sourceUrl}`;
			pendingElements.push(
				decodeOnce(sourceKey, () =>
					resolveAudioBufferForElement({
						element,
						mediaMap,
						audioContext,
						strict: true,
						signal,
					}),
				).then(
					(audioBuffer) => {
						throwIfAborted(signal);
						if (!audioBuffer) {
							return reportOrThrow({
								clipId: element.id,
								clipName: element.name,
								assetId,
								interval: { from: clipStart, to: clipStart + clipDuration },
								cause: new Error("Audio source decoded to an empty buffer"),
							});
						}
						return {
							timelineElement: element,
							buffer: audioBuffer,
							startTime: clipStart,
							duration: clipDuration,
							trimStart: element.trimStart / TICKS_PER_SECOND,
							trimEnd: element.trimEnd / TICKS_PER_SECOND,
							volume: resolveEffectiveAudioGain({
								element,
								trackMuted: false,
								localTime: 0,
							}),
							muted: false,
							retime: element.retime,
							envelope: envelopeFor(element, voiceRanges),
							trackId,
						};
					},
					(error) => {
						if (isAudioAbortError(error) || signal?.aborted) throw error;
						return reportOrThrow({
							clipId: element.id,
							clipName: element.name,
							assetId,
							interval: { from: clipStart, to: clipStart + clipDuration },
							cause: error,
						});
					},
				),
			);
			continue;
		}

		if (element.type === "video") {
			if (!mediaAsset || !mediaSupportsAudio({ media: mediaAsset })) continue;

			pendingElements.push(
				Promise.resolve({
					timelineElement: element,
					buffer: null,
					asset: mediaAsset,
					startTime: element.startTime / TICKS_PER_SECOND,
					duration: element.duration / TICKS_PER_SECOND,
					trimStart: element.trimStart / TICKS_PER_SECOND,
					trimEnd: element.trimEnd / TICKS_PER_SECOND,
					volume: resolveEffectiveAudioGain({
						element,
						trackMuted: false,
						localTime: 0,
					}),
					muted: false,
					retime: element.retime,
					envelope: envelopeFor(element, voiceRanges),
					trackId,
				}),
			);
		}
	}

	const resolvedElements = await Promise.all(pendingElements);
	throwIfAborted(signal);
	const audioElements: CollectedAudioElement[] = [];
	for (const element of resolvedElements) {
		if (element) audioElements.push(element);
	}
	// Clips with effects export their processed audio (same file the preview plays).
	const processed = new Map<File, AudioBuffer>();
	for (const collected of audioElements) {
		throwIfAborted(signal);
		const el = collected.timelineElement;
		const asset = hasMediaId(el) ? (mediaMap.get(el.mediaId) ?? null) : null;
		const pending = processedAudio(el, asset);
		if (!pending) continue;
		const file = await pending;
		throwIfAborted(signal);
		let buffer = processed.get(file);
		if (!buffer) {
			buffer = await audioContext.decodeAudioData(await file.arrayBuffer());
			throwIfAborted(signal);
			processed.set(file, buffer);
		}
		collected.buffer = buffer;
	}
	return audioElements;
}

async function resolveAudioBufferForElement({
	element,
	mediaMap,
	audioContext,
	strict = false,
	signal,
}: {
	element: AudioElement;
	mediaMap: Map<string, MediaAsset>;
	audioContext: AudioContext;
	strict?: boolean;
	signal?: AbortSignal;
}): Promise<AudioBuffer | null> {
	try {
		throwIfAborted(signal);
		if (element.sourceType === "upload") {
			const asset = mediaMap.get(element.mediaId);
			if (!asset) {
				if (strict) throw new Error(`Missing media asset ${element.mediaId}`);
				return null;
			}
			return await resolveAudioBufferForAsset({ asset, audioContext, strict, signal });
		}

		if (element.buffer) return element.buffer;

		const file = await loadLibraryFile(element.sourceUrl, element.name);
		throwIfAborted(signal);
		const arrayBuffer = await file.arrayBuffer();
		throwIfAborted(signal);
		return await audioContext.decodeAudioData(arrayBuffer.slice(0));
	} catch (error) {
		if (strict || isAudioAbortError(error) || signal?.aborted) throw error;
		console.warn("Failed to decode audio:", error);
		return null;
	}
}

async function resolveAudioBufferForAsset({
	asset,
	audioContext,
	strict = false,
	signal,
}: {
	asset: MediaAsset;
	audioContext: AudioContext;
	strict?: boolean;
	signal?: AbortSignal;
}): Promise<AudioBuffer | null> {
	throwIfAborted(signal);
	if (asset.type === "audio") {
		try {
			const arrayBuffer = await asset.file.arrayBuffer();
			throwIfAborted(signal);
			return await audioContext.decodeAudioData(arrayBuffer.slice(0));
		} catch (error) {
			if (strict || isAudioAbortError(error) || signal?.aborted) throw error;
			console.warn("Failed to decode audio asset:", error);
			return null;
		}
	}

	const input = new Input({
		source: fileSource(asset.file),
		formats: ALL_FORMATS,
	});

	try {
		throwIfAborted(signal);
		const audioTrack = await input.getPrimaryAudioTrack();
		throwIfAborted(signal);
		if (!audioTrack) {
			if (strict && asset.hasAudio === true) throw new Error("Expected audio track is missing from media file");
			return null;
		}

		const sink = new AudioBufferSink(audioTrack);
		const targetSampleRate = audioContext.sampleRate;
		const seconds = await audioTrack.computeDuration();
		throwIfAborted(signal);

		// Straight into one buffer sized for the whole track: an hour is 700 MB once, not four times. Placed from the same
		// zero as the mixdown's windowed reader (audio-gather.ts): a sound that starts late keeps its silence.
		const base = await trackBase(sink.buffers(0, 0.001));
		throwIfAborted(signal);
		const got = await gatherChunks(abortableChunks(sink.buffers(0), signal), { context: audioContext, base, from: 0, to: seconds, maxChannels: MAX_AUDIO_CHANNELS });
		throwIfAborted(signal);
		if (!got) return null;
		const nativeBuffer = got.buffer;
		const nativeSampleRate = nativeBuffer.sampleRate;
		if (nativeSampleRate === targetSampleRate) return nativeBuffer;

		return await resampleAudioBuffer({
			buffer: nativeBuffer,
			written: got.written,
			targetSampleRate,
			signal,
		});
	} catch (error) {
		if (strict || isAudioAbortError(error) || signal?.aborted) throw error;
		console.warn("Failed to decode asset audio:", error);
		return null;
	} finally {
		input.dispose();
	}
}

async function* abortableChunks<T>(chunks: AsyncIterable<T>, signal?: AbortSignal): AsyncGenerator<T> {
	throwIfAborted(signal);
	for await (const chunk of chunks) {
		throwIfAborted(signal);
		yield chunk;
	}
}

export interface AudioClipSource {
	timelineElement: AudioCapableElement;
	id: string;
	/** The track the clip plays on (the mixer's meters are per track). */
	trackId?: string;
	sourceKey: string;
	file: File;
	startTime: number;
	duration: number;
	trimStart: number;
	trimEnd: number;
	volume: number;
	muted: boolean;
	retime?: RetimeConfig;
	/** Volume × fades × ducking for preview; same function the export uses. */
	envelope?: ClipEnvelope;
}

// Library sounds are downloaded once per session, not on every Play. When the library can't give one (a build without
// that catalog, a sound taken off it, offline for a remote one), the project's own copy plays; with none either, the
// clip is marked missing (the timeline says so, with Replace) and the export goes on without it.
const libraryFiles = new Map<string, Promise<File>>();

function loadLibraryFile(url: string, name: string): Promise<File> {
	let file = libraryFiles.get(url);
	if (!file) {
		file = fetch(url)
			.then(async (response) => {
				if (!response.ok) throw new Error(`Library audio fetch failed: ${response.status}`);
				const type = response.headers.get("content-type") || "audio/mpeg";
				useMissingLibrary.getState().markFound(url);
				return new File([await response.blob()], name, { type });
			})
			.catch(async (error) => {
				const copy = await libraryCopy(url);
				if (copy) {
					useMissingLibrary.getState().markFound(url);
					return copy;
				}
				useMissingLibrary.getState().markMissing(url);
				throw error;
			});
		libraryFiles.set(url, file);
		file.catch(() => libraryFiles.delete(url));
	}
	return file;
}

async function fetchLibraryAudioClip({
	element,
	muted,
	volume,
}: {
	element: LibraryAudioElement;
	muted: boolean;
	volume: number;
}): Promise<AudioClipSource | null> {
	try {
		// Shared per-session file cache; times in seconds like every other clip source
		// (they used to be raw ticks here, so library sounds never played in preview).
		const file = await loadLibraryFile(element.sourceUrl, element.name);

		return {
			timelineElement: element,
			id: element.id,
			sourceKey: `library:${element.sourceUrl}`,
			file,
			startTime: element.startTime / TICKS_PER_SECOND,
			duration: element.duration / TICKS_PER_SECOND,
			trimStart: element.trimStart / TICKS_PER_SECOND,
			trimEnd: element.trimEnd / TICKS_PER_SECOND,
			volume,
			muted,
			retime: element.retime,
		};
	} catch (error) {
		console.warn("Failed to fetch library audio:", error);
		return null;
	}
}

function collectMediaAudioClip({
	element,
	mediaAsset,
	muted,
	volume,
}: {
	element: AudioCapableElement;
	mediaAsset: MediaAsset;
	muted: boolean;
	volume: number;
}): AudioClipSource {
	return {
		timelineElement: element,
		id: element.id,
		sourceKey: mediaAsset.id,
		file: mediaAsset.file,
		startTime: element.startTime / TICKS_PER_SECOND,
		duration: element.duration / TICKS_PER_SECOND,
		trimStart: element.trimStart / TICKS_PER_SECOND,
		trimEnd: element.trimEnd / TICKS_PER_SECOND,
		volume,
		muted,
		retime: element.retime,
	};
}

export async function collectAudioClips({
	tracks,
	mediaAssets,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
}): Promise<AudioClipSource[]> {
	const orderedTracks = [...tracks.overlay, tracks.main, ...tracks.audio];
	const clips: AudioClipSource[] = [];
	const mediaMap = new Map<string, MediaAsset>(
		mediaAssets.map((asset) => [asset.id, asset]),
	);
	const pendingLibraryClips: Array<Promise<AudioClipSource | null>> = [];
	// Never wait here (playback start): use the analysis if it is ready, else duck whole clips.
	const voiceRanges = collectVoiceRanges({ tracks, mediaAssets, speech: speechIfReady });
	const withEnvelope = (
		clip: AudioClipSource | null,
		trackMuted: boolean,
	): AudioClipSource | null => {
		if (!clip) return clip;
		clip.envelope = envelopeFor(clip.timelineElement, voiceRanges, trackMuted);
		const el = clip.timelineElement;
		const fx = audioFxForPlayback(el, hasMediaId(el) ? (mediaMap.get(el.mediaId) ?? null) : null);
		if (fx) {
			clip.file = fx.file;
			clip.sourceKey = fx.key;
		}
		return clip;
	};

	const silenced = silencedBySolo(tracks);
	for (const track of orderedTracks) {
		const isTrackMuted = isTrackSilent(track, silenced);

		for (const element of track.elements) {
			if (!canElementHaveAudio(element)) continue;

			const mediaAsset = hasMediaId(element)
				? (mediaMap.get(element.mediaId) ?? null)
				: null;
			if (!doesElementHaveEnabledAudio({ element, mediaAsset })) continue;

			const muted = isTrackMuted || isElementMuted({ element });
			const volume = resolveEffectiveAudioGain({
				element,
				trackMuted: isTrackMuted,
				localTime: 0,
			});

			if (element.type === "audio") {
				if (element.sourceType === "upload") {
					const mediaAsset = mediaMap.get(element.mediaId);
					if (!mediaAsset) continue;

					clips.push(
						withEnvelope(
							collectMediaAudioClip({
								element,
								mediaAsset,
								muted,
								volume,
							}),
							isTrackMuted,
						) as AudioClipSource,
					);
				} else {
					pendingLibraryClips.push(
						fetchLibraryAudioClip({ element, muted, volume }).then((clip) =>
							withEnvelope(clip, isTrackMuted),
						),
					);
				}
				continue;
			}

			if (element.type === "video") {
				if (mediaAsset && mediaSupportsAudio({ media: mediaAsset })) {
					clips.push(
						withEnvelope(
							collectMediaAudioClip({
								element,
								mediaAsset,
								muted,
								volume,
							}),
							isTrackMuted,
						) as AudioClipSource,
					);
				}
			}
		}
	}

	const resolvedLibraryClips = await Promise.all(pendingLibraryClips);
	for (const clip of resolvedLibraryClips) {
		if (clip) clips.push(clip);
	}

	// the track each clip plays on (the mixer's meters are per track: sound/player.ts)
	const trackOf = new Map<string, string>();
	for (const track of orderedTracks) for (const element of track.elements) trackOf.set(element.id, track.id);
	for (const clip of clips) clip.trackId = trackOf.get(clip.id);

	return clips;
}

export interface ClipAudioReadResult {
	buffer: AudioBuffer;
	from: number;
}

export interface ClipAudioReader {
	/** `from` in the answer is the source time of the buffer's first sample; null means genuine silence/no audio track. */
	read: (asset: MediaAsset, from: number, to: number) => Promise<ClipAudioReadResult | null>;
	dispose: () => void;
}

// Removing a pause emits adjacent pieces of one take. Capture the existing mix
// before either is added, so a music bed is never faded along with the speech.
function captureSpeechCut(left: CollectedAudioElement, right: CollectedAudioElement | undefined, output: AudioBuffer) {
	if (!right || right.muted || !left.trackId || left.trackId !== right.trackId) return;
	const a = left.timelineElement;
	const b = right.timelineElement;
	if (a.startTime + a.duration !== b.startTime || left.envelope.settings.fadeOut || right.envelope.settings.fadeIn) return;
	if (!hasMediaId(a) || !hasMediaId(b) || !a.mediaId || a.mediaId !== b.mediaId) return;
	const sourceEnd = left.trimStart + getSourceTimeAtClipTime({
		clipTime: left.duration, duration: left.duration, retime: left.retime,
	});
	// A split or a rounded retime boundary is still continuous, even on a transient.
	if (right.trimStart - sourceEnd <= 1 / output.sampleRate) return;
	if (!isVoiceElement({ element: a, mediaAsset: left.asset ?? null }) ||
		!isVoiceElement({ element: b, mediaAsset: right.asset ?? null })) return;

	const radius = Math.round(output.sampleRate * 0.0005);
	const { start, length } = clipSampleSpan(right, output.sampleRate);
	if (start < radius || start + radius > output.length) return;
	if (length < 2 * radius || clipSampleSpan(left, output.sampleRate).length < 2 * radius) return;
	const window = (c: number) => output.getChannelData(c).subarray(start - radius, start + radius);
	const bed = [window(0).slice(), window(1).slice()];
	return () => {
		for (const [c, before] of bed.entries()) {
			const mixed = window(c);
			const corrected = smoothSpeechCut(mixed, before);
			if (corrected) mixed.set(corrected);
		}
	};
}

export async function createTimelineAudioBuffer({
	tracks,
	mediaAssets,
	duration,
	sampleRate = EXPORT_SAMPLE_RATE,
	audioContext,
	normalize = false,
	targetLufs,
	stage = "master",
	allowPartial = false,
	signal,
	onWarning,
	clipReader,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	duration: number;
	sampleRate?: number;
	audioContext?: AudioContext;
	/** Bring the mix to −14 LUFS (TikTok / Reels / YouTube loudness) with a peak limiter. */
	normalize?: boolean;
	/** Settings → Edit → Target loudness (default −14 LUFS). */
	targetLufs?: number;
	/** "mix": the bare sum of the clips, before the timeline's master (the loudness measure reads it: sound/measure.ts). */
	stage?: "mix" | "master";
	/** Explicit opt-in bypass to continue with warnings when an unmuted source or window fails to decode. */
	allowPartial?: boolean;
	/** Cancels pending decodes, window reads, resampling, console mixing, and mastering. */
	signal?: AbortSignal;
	/** Receives structured warnings when `allowPartial` is true and a source/window fails. */
	onWarning?: (warning: AudioMixWarning) => void;
	/** Optional custom windowed clip reader (used by tests to inject window failures). */
	clipReader?: (context: AudioContext, signal?: AbortSignal) => ClipAudioReader;
}): Promise<AudioBuffer | null> {
	throwIfAborted(signal);
	const ownsContext = !audioContext;
	const context = audioContext ?? createAudioContext({ sampleRate });
	let reader: ClipAudioReader | null = null;

	try {
		const audioElements = await collectAudioElements({
			tracks,
			mediaAssets,
			audioContext: context,
			allowPartial,
			signal,
			onWarning,
		});
		throwIfAborted(signal);

		if (audioElements.length === 0) return null;

		const outputChannels = 2;
		const durationSeconds = duration / TICKS_PER_SECOND;
		const outputLength = Math.ceil(durationSeconds * sampleRate);
		const outputBuffer = context.createBuffer(
			outputChannels,
			outputLength,
			sampleRate,
		);

		reader = clipReader ? clipReader(context, signal) : clipAudioReader(context, signal);
		try {
			if (hasMixState(tracks)) {
				// The mixer's strips, buses and master inserts (sound/engine/offline.ts), a window at a time. Only for a timeline
				// that has them: one without is mixed by the loop below exactly as it always was.
				const sources = consoleSources({
					audioElements,
					reader,
					context,
					outputLength,
					sampleRate,
					allowPartial,
					signal,
					onWarning,
				});
				await renderConsoleMix({
					tracks,
					sources,
					output: [outputBuffer.getChannelData(0), outputBuffer.getChannelData(1)],
					sampleRate,
					signal,
				});
			} else {
				let finishCut: (() => void) | undefined;
				for (const [i, element] of audioElements.entries()) {
					throwIfAborted(signal);
					if (element.muted) continue;
					const nextCut = allowPartial ? undefined : captureSpeechCut(element, audioElements[i + 1], outputBuffer);
					if (element.buffer) {
						await mixDecodedClip({ element, buffer: element.buffer, trimStart: element.trimStart, context, outputBuffer, outputLength, sampleRate, signal });
					} else if (element.asset) {
						await mixClipFromFile({ element, asset: element.asset, reader, context, outputBuffer, outputLength, sampleRate, allowPartial, signal, onWarning });
					}
					finishCut?.();
					finishCut = nextCut;
				}
			}
		} finally {
			reader.dispose();
			reader = null;
		}

		throwIfAborted(signal);
		// "mix": after the mixer's strips, buses and master inserts, before the master's fader and limiter.
		if (stage === "mix") return outputBuffer;
		// The timeline's master (its fader and true-peak limiter): the same arithmetic the player runs (sound/master.ts).
		await applyMasterToBuffer({ buffer: outputBuffer, tracks });
		throwIfAborted(signal);

		if (normalize) {
			const channels = Array.from({ length: outputChannels }, (_, c) =>
				outputBuffer.getChannelData(c),
			);
			const result = await normalizeLoudness({ channels, sampleRate, ...(targetLufs ? { targetLufs } : {}) });
			throwIfAborted(signal);
			console.info(
				`[audio] loudness ${result.before.lufs.toFixed(1)} → ${result.after.lufs.toFixed(1)} LUFS (${result.gainDb >= 0 ? "+" : ""}${result.gainDb.toFixed(1)} dB), peak ${result.after.peakDb.toFixed(1)} dBFS`,
			);
		}

		const mastered = await applyAudioMasteringToBuffer({ audioBuffer: outputBuffer });
		throwIfAborted(signal);
		return mastered;
	} finally {
		reader?.dispose();
		if (ownsContext) await closeAudioContextOnce(context);
	}
}

function handleWindowDecodeError({
	error,
	element,
	asset,
	interval,
	allowPartial,
	signal,
	onWarning,
}: {
	error: unknown;
	element: CollectedAudioElement;
	asset: MediaAsset;
	interval: { from: number; to: number };
	allowPartial: boolean;
	signal?: AbortSignal;
	onWarning?: (warning: AudioMixWarning) => void;
}): void {
	if (isAudioAbortError(error) || signal?.aborted) throw error;
	const wrapped =
		error instanceof AudioDecodeError
			? error
			: new AudioDecodeError({
					clipId: element.timelineElement.id,
					clipName: element.timelineElement.name,
					assetId: asset.id,
					interval,
					cause: error,
				});
	if (!allowPartial) throw wrapped;
	onWarning?.({
		clipId: wrapped.clipId,
		clipName: wrapped.clipName,
		assetId: wrapped.assetId,
		interval: wrapped.interval,
		message: wrapped.message,
	});
}

/**
 * The clips as the mixer's engine takes them: each mixes its own part of any window into the strip's scratch. A
 * video's sound is read only for the window being mixed; a pitch-kept retimed clip is stretched once, on its first
 * window, and let go after its last; a clip's volume and pan shape is worked out once and let go with it.
 */
function consoleSources({
	audioElements,
	reader,
	context,
	outputLength,
	sampleRate,
	allowPartial = false,
	signal,
	onWarning,
}: {
	audioElements: CollectedAudioElement[];
	reader: ClipAudioReader;
	context: AudioContext;
	outputLength: number;
	sampleRate: number;
	allowPartial?: boolean;
	signal?: AbortSignal;
	onWarning?: (warning: AudioMixWarning) => void;
}): ConsoleSource[] {
	const out: ConsoleSource[] = [];
	for (const element of audioElements) {
		if (element.muted) continue;
		const span = clipSampleSpan(element, sampleRate);
		const start = span.start;
		const end = Math.min(outputLength, span.start + span.length);
		if (end <= start) continue;
		const { duration, retime, trimStart } = element;
		const keepsPitch = shouldMaintainPitch({ rate: retime?.rate ?? 1, maintainPitch: retime?.maintainPitch });
		let shape: ReturnType<typeof clipShape> | null = null;
		// the whole clip, when it has to be had at once: a decoded source stretched, or a video's sound stretched
		let whole: Promise<{ buffer: AudioBuffer; trimStart: number; retime?: RetimeConfig } | null> | null = null;
		const wholeClip = () => {
			whole ??= (async () => {
				throwIfAborted(signal);
				let source = element.buffer;
				let sourceTrim = trimStart;
				if (!source && element.asset) {
					const fromSec = Math.max(0, trimStart + getSourceTimeAtClipTime({ clipTime: 0, retime, duration }) - MIX_MARGIN_SECONDS);
					const toSec = trimStart + getSourceTimeAtClipTime({ clipTime: duration, retime, duration }) + MIX_MARGIN_SECONDS;
					try {
						const read = await reader.read(element.asset, fromSec, toSec);
						throwIfAborted(signal);
						if (!read) return null;
						source = read.buffer;
						sourceTrim = trimStart - read.from;
					} catch (error) {
						handleWindowDecodeError({
							error,
							element,
							asset: element.asset,
							interval: { from: element.startTime, to: element.startTime + duration },
							allowPartial,
							signal,
							onWarning,
						});
						return null;
					}
				}
				if (!source) return null;
				if (!keepsPitch) return { buffer: source, trimStart: sourceTrim, retime };
				const rendered = await renderRetimedBuffer({ audioContext: context, sourceBuffer: source, trimStart: sourceTrim, clipDuration: duration, retime, maintainPitch: true });
				throwIfAborted(signal);
				return { buffer: rendered, trimStart: 0, retime: undefined };
			})();
			return whole;
		};
		out.push({
			stripId: element.trackId ? ownTrackOf(element.trackId) : "",
			start,
			end,
			mix: async (left, right, from, to) => {
				throwIfAborted(signal);
				const first = Math.max(0, from - span.start);
				const last = Math.min(span.length, to - span.start);
				if (last <= first) return;
				shape ??= clipShape(element, sampleRate);
				const target = { left, right, origin: from };
				if (element.buffer || keepsPitch) {
					const got = await wholeClip();
					throwIfAborted(signal);
					if (!got) return;
					mixAudioChannels({ element, buffer: got.buffer, trimStart: got.trimStart, retime: got.retime, outputBuffer: null, outputLength, sampleRate, range: [first, last], shape, target });
					return;
				}
				if (!element.asset) return;
				// only this window's part of the source
				const clipFrom = clipTimeAtSample(span, element.startTime, first, sampleRate);
				const clipTo = clipTimeAtSample(span, element.startTime, last, sampleRate);
				const fromSec = Math.max(0, trimStart + getSourceTimeAtClipTime({ clipTime: clipFrom, retime, duration }) - MIX_MARGIN_SECONDS);
				const toSec = trimStart + getSourceTimeAtClipTime({ clipTime: clipTo, retime, duration }) + MIX_MARGIN_SECONDS;
				let piece: ClipAudioReadResult | null;
				try {
					piece = await reader.read(element.asset, fromSec, toSec);
					throwIfAborted(signal);
				} catch (error) {
					handleWindowDecodeError({
						error,
						element,
						asset: element.asset,
						interval: { from: element.startTime + clipFrom, to: element.startTime + clipTo },
						allowPartial,
						signal,
						onWarning,
					});
					return;
				}
				if (!piece) return;
				mixAudioChannels({ element, buffer: piece.buffer, trimStart: trimStart - piece.from, retime, outputBuffer: null, outputLength, sampleRate, range: [first, last], shape, target });
			},
			release: () => {
				shape = null;
				whole = null;
			},
		});
	}
	return out;
}

/** A clip whose source is already decoded, whole. */
async function mixDecodedClip({
	element,
	buffer,
	trimStart,
	context,
	outputBuffer,
	outputLength,
	sampleRate,
	signal,
}: {
	element: CollectedAudioElement;
	buffer: AudioBuffer;
	trimStart: number;
	context: AudioContext;
	outputBuffer: AudioBuffer;
	outputLength: number;
	sampleRate: number;
	signal?: AbortSignal;
}) {
	throwIfAborted(signal);
	const renderedBuffer = shouldMaintainPitch({
		rate: element.retime?.rate ?? 1,
		maintainPitch: element.retime?.maintainPitch,
	})
		? await renderRetimedBuffer({
				audioContext: context,
				sourceBuffer: buffer,
				trimStart,
				clipDuration: element.duration,
				retime: element.retime,
				maintainPitch: true,
			})
		: undefined;
	throwIfAborted(signal);

	mixAudioChannels({
		element,
		buffer: renderedBuffer ?? buffer,
		trimStart: renderedBuffer ? 0 : trimStart,
		retime: renderedBuffer ? undefined : element.retime,
		outputBuffer,
		outputLength,
		sampleRate,
	});
}

// A video's sound is decoded a minute at a time, only the part on the timeline: a 10-minute edit of a one-hour source
// reads 10 minutes, and an hour-long export holds one minute of the source in memory, not all of it.
const MIX_WINDOW_SECONDS = 60;
/** Extra source each side: resampling and rounding never run off the decoded part. */
const MIX_MARGIN_SECONDS = 0.25;

async function mixClipFromFile({
	element,
	asset,
	reader,
	context,
	outputBuffer,
	outputLength,
	sampleRate,
	allowPartial = false,
	signal,
	onWarning,
}: {
	element: CollectedAudioElement;
	asset: MediaAsset;
	reader: ClipAudioReader;
	context: AudioContext;
	outputBuffer: AudioBuffer;
	outputLength: number;
	sampleRate: number;
	allowPartial?: boolean;
	signal?: AbortSignal;
	onWarning?: (warning: AudioMixWarning) => void;
}) {
	const { duration, retime, trimStart } = element;
	const read = (from: number, to: number) =>
		reader.read(
			asset,
			Math.max(0, trimStart + getSourceTimeAtClipTime({ clipTime: from, retime, duration }) - MIX_MARGIN_SECONDS),
			trimStart + getSourceTimeAtClipTime({ clipTime: to, retime, duration }) + MIX_MARGIN_SECONDS,
		);

	// Pitch-kept speed is stretched as one piece.
	if (shouldMaintainPitch({ rate: retime?.rate ?? 1, maintainPitch: retime?.maintainPitch })) {
		throwIfAborted(signal);
		let span: ClipAudioReadResult | null;
		try {
			span = await read(0, duration);
			throwIfAborted(signal);
		} catch (error) {
			handleWindowDecodeError({
				error,
				element,
				asset,
				interval: { from: element.startTime, to: element.startTime + duration },
				allowPartial,
				signal,
				onWarning,
			});
			return;
		}
		if (span) await mixDecodedClip({ element, buffer: span.buffer, trimStart: trimStart - span.from, context, outputBuffer, outputLength, sampleRate, signal });
		return;
	}

	const shape = clipShape(element, sampleRate);
	const renderedLength = clipSampleSpan(element, sampleRate).length;
	for (let start = 0; start < duration; start += MIX_WINDOW_SECONDS) {
		throwIfAborted(signal);
		const end = start + MIX_WINDOW_SECONDS;
		const windowEnd = Math.min(end, duration);
		let span: ClipAudioReadResult | null;
		try {
			span = await read(start, windowEnd);
			throwIfAborted(signal);
		} catch (error) {
			handleWindowDecodeError({
				error,
				element,
				asset,
				interval: { from: element.startTime + start, to: element.startTime + windowEnd },
				allowPartial,
				signal,
				onWarning,
			});
			continue;
		}
		if (!span) continue;
		mixAudioChannels({
			element,
			buffer: span.buffer,
			trimStart: trimStart - span.from,
			retime,
			outputBuffer,
			outputLength,
			sampleRate,
			range: [Math.floor(start * sampleRate), end >= duration ? renderedLength : Math.floor(end * sampleRate)],
			shape,
		});
	}
}

/** Parts of the assets' sound tracks, at the context's rate; each asset's file stays open until `dispose`. */
export function clipAudioReader(audioContext: AudioContext, signal?: AbortSignal): ClipAudioReader {
	const opened = new Map<string, Promise<{ input: Input; sink: AudioBufferSink; base: number } | null>>();
	const disposedInputs = new WeakSet<Input>();
	let disposed = false;

	const disposeInputOnce = (input: Input) => {
		if (disposedInputs.has(input)) return;
		disposedInputs.add(input);
		try {
			input.dispose();
		} catch {}
	};

	const disposeAll = () => {
		if (disposed) return;
		disposed = true;
		signal?.removeEventListener("abort", disposeAll);
		for (const source of opened.values()) {
			void source.then((track) => {
				if (track) disposeInputOnce(track.input);
			}, () => {});
		}
		opened.clear();
	};

	if (signal) {
		if (signal.aborted) disposed = true;
		else signal.addEventListener("abort", disposeAll, { once: true });
	}

	const open = async (asset: MediaAsset) => {
		throwIfAborted(signal);
		const input = new Input({ source: fileSource(asset.file), formats: ALL_FORMATS });
		try {
			const track = await input.getPrimaryAudioTrack();
			if (disposed || signal?.aborted) {
				disposeInputOnce(input);
				throwIfAborted(signal);
				return null;
			}
			if (!track) {
				disposeInputOnce(input);
				if (asset.hasAudio === true) throw new Error("Expected audio track is missing from video file");
				return null;
			}
			const sink = new AudioBufferSink(track);
			// Source time 0 is the track's zero (audio-gather.ts), as in the whole-file decode.
			const base = await trackBase(abortableChunks(sink.buffers(0, 0.001), signal));
			if (disposed || signal?.aborted) {
				disposeInputOnce(input);
				throwIfAborted(signal);
				return null;
			}
			return { input, sink, base };
		} catch (error) {
			disposeInputOnce(input);
			throw error;
		}
	};

	return {
		/** `from` in the answer is the source time of the buffer's first sample. */
		read: async (asset: MediaAsset, from: number, to: number): Promise<ClipAudioReadResult | null> => {
			throwIfAborted(signal);
			let source = opened.get(asset.id);
			if (!source) {
				source = open(asset);
				opened.set(asset.id, source);
				source.catch(() => {
					if (opened.get(asset.id) === source) opened.delete(asset.id);
				});
			}
			const track = await source;
			throwIfAborted(signal);
			if (!track) return null;
			const got = await gatherChunks(
				abortableChunks(track.sink.buffers(track.base + from, track.base + to), signal),
				{ context: audioContext, base: track.base, from, to, maxChannels: MAX_AUDIO_CHANNELS },
			);
			throwIfAborted(signal);
			if (!got) return null;
			const { buffer: output, from: start, written } = got;
			if (output.sampleRate === audioContext.sampleRate) return { buffer: output, from: start };
			const resampled = await resampleAudioBuffer({
				buffer: output,
				written,
				targetSampleRate: audioContext.sampleRate,
				signal,
			});
			return { buffer: resampled, from: start };
		},
		dispose: disposeAll,
	};
}

export function getSampleBucketRange({
	startSample,
	endSample,
	bucketIndex,
	bucketCount,
}: {
	startSample: number;
	endSample: number;
	bucketIndex: number;
	bucketCount: number;
}): {
	bucketStart: number;
	bucketEnd: number;
} {
	const rangeLength = Math.max(0, endSample - startSample);
	const bucketStart =
		startSample + Math.floor((bucketIndex * rangeLength) / bucketCount);
	const bucketEnd =
		startSample + Math.floor(((bucketIndex + 1) * rangeLength) / bucketCount);
	return {
		bucketStart,
		bucketEnd: Math.max(bucketStart, bucketEnd),
	};
}

export function extractRmsBuckets({
	buffer,
	buckets,
}: {
	buffer: AudioBuffer;
	buckets: SampleBucket[];
}): number[] {
	return computeRmsBuckets({ buffer, buckets });
}

/** A clip's volume and pan over its whole length, worked out once however many pieces it is mixed in. */
function clipShape(element: CollectedAudioElement, sampleRate: number) {
	const renderedLength = clipSampleSpan(element, sampleRate).length;
	return {
		gains: isEnvelopeDynamic(element.envelope) ? renderEnvelopeGains(element.envelope, renderedLength, sampleRate) : null,
		pans: isPanned(element.timelineElement) ? renderPanValues(element.timelineElement, renderedLength, sampleRate) : null,
	};
}

function mixAudioChannels({
	element,
	buffer,
	trimStart,
	retime,
	outputBuffer,
	outputLength,
	sampleRate,
	range,
	shape,
	target,
}: {
	element: CollectedAudioElement;
	buffer: AudioBuffer;
	trimStart: number;
	retime?: RetimeConfig;
	/** Null when the sound goes into `target`. */
	outputBuffer: AudioBuffer | null;
	outputLength: number;
	sampleRate: number;
	/** The clip's samples to mix, when it is mixed in pieces. */
	range?: [number, number];
	shape?: ReturnType<typeof clipShape>;
	/** The mixer's window instead of the output buffer: output sample n lands at index n − origin. */
	target?: { left: Float32Array; right: Float32Array; origin: number };
}): void {
	const { startTime, duration: elementDuration } = element;

	// Whole samples from the clip's tick times (media/clip-samples.ts): clips that touch on the timeline touch in the mix
	// (the first half of a split used to take one sample of the second, summed twice: a click at every other cut).
	const span = clipSampleSpan(element, sampleRate);
	const outputStartSample = span.start;
	const [firstSample, endSample] = range ?? [0, span.length];
	const { gains, pans } = shape ?? clipShape(element, sampleRate);
	// where the sound is written: the output buffer itself (origin 0), or a window of the mixer
	const origin = target ? target.origin : 0;
	const limit = target ? Math.min(outputLength, origin + target.left.length) : outputLength;
	const channelOut = (channel: 0 | 1): Float32Array => (target ? (channel === 0 ? target.left : target.right) : (outputBuffer as AudioBuffer).getChannelData(channel));

	// One stereo side of the source: its own channel, or a 5.1 source's down-mix (L + 0.7071·(C + Ls) …, media/audio-gather.ts)
	// whichever decoder gave the buffer — a 5.1 WAV lost its centre, the dialogue, in the export (pro-heavy, 09.11).
	const sourceAt = sourceTimeMapper({ retime, duration: elementDuration });
	const sample = (sources: Array<[Float32Array, number]>, i: number): number | null => {
		const clipTime = clipTimeAtSample(span, startTime, i, sampleRate);
		const sourceTime = trimStart + sourceAt(clipTime);
		const sourceIndex = Math.max(0, sourceTime * buffer.sampleRate);
		const length = sources[0][0].length;
		if (sourceIndex >= length) return null;
		const lowerIndex = Math.floor(sourceIndex);
		const upperIndex = Math.min(length - 1, lowerIndex + 1);
		const fraction = sourceIndex - lowerIndex;
		let value = 0;
		for (const [data, gain] of sources) value += gain * (data[lowerIndex] * (1 - fraction) + data[upperIndex] * fraction);
		return value;
	};

	// Pan (sounds/mix/pan.ts): the same matrix the preview's pan stage plays; a mono source is L = R first.
	if (isPanned(element.timelineElement)) {
		const sourceLeft = stereoSources(buffer, 0);
		const sourceRight = stereoSources(buffer, 1);
		const outLeft = channelOut(0);
		const outRight = channelOut(1);
		const m = pans ? { ...CENTRE } : panMatrix(readPan(element.timelineElement));
		for (let i = firstSample; i < endSample; i++) {
			const outputIndex = outputStartSample + i;
			if (outputIndex >= limit) break;
			const l = sample(sourceLeft, i);
			const r = sample(sourceRight, i);
			if (l === null || r === null) break;
			const gain = gains ? gains[i] : element.volume;
			if (pans) writePanMatrix(pans[i], m);
			outLeft[outputIndex - origin] += (m.ll * l + m.lr * r) * gain;
			outRight[outputIndex - origin] += (m.rl * l + m.rr * r) * gain;
		}
		return;
	}

	const outputChannels = 2;
	for (let channel = 0; channel < outputChannels; channel++) {
		const outputData = channelOut(channel as 0 | 1);
		const sourceData = stereoSources(buffer, channel as 0 | 1);

		for (let i = firstSample; i < endSample; i++) {
			const outputIndex = outputStartSample + i;
			if (outputIndex >= limit) break;

			const value = sample(sourceData, i);
			if (value === null) break;
			const gain = gains ? gains[i] : element.volume;
			outputData[outputIndex - origin] += value * gain;
		}
	}
}
