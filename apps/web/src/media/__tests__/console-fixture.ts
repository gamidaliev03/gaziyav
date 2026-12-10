// A small synthetic timeline for the export's mix (media/audio.ts createTimelineAudioBuffer) that runs in bun: library
// sound clips that carry their decoded buffer, and a stand-in AudioContext that only makes buffers. No decoding, no
// ffmpeg, no worklet: the mix arithmetic alone.
import type { AudioTrack, SceneTracks, VideoTrack } from "@/timeline/types";

export const TICKS = 120_000;

export class FakeAudioBuffer {
	readonly numberOfChannels: number;
	readonly length: number;
	readonly sampleRate: number;
	readonly duration: number;
	private readonly data: Float32Array<ArrayBuffer>[];
	constructor(channels: number, length: number, sampleRate: number) {
		this.numberOfChannels = channels;
		this.length = length;
		this.sampleRate = sampleRate;
		this.duration = length / sampleRate;
		this.data = Array.from({ length: channels }, () => new Float32Array(new ArrayBuffer(length * 4)));
	}
	getChannelData(channel: number): Float32Array<ArrayBuffer> {
		return this.data[channel];
	}
	copyFromChannel(destination: Float32Array<ArrayBuffer>, channelNumber: number, bufferOffset = 0): void {
		destination.set(this.data[channelNumber].subarray(bufferOffset, bufferOffset + destination.length));
	}
	copyToChannel(source: Float32Array<ArrayBuffer>, channelNumber: number, bufferOffset = 0): void {
		this.data[channelNumber].set(source, bufferOffset);
	}
}

export const fakeContext = (sampleRate = 48000) =>
	({
		sampleRate,
		createBuffer: (channels: number, length: number, rate: number) => new FakeAudioBuffer(channels, length, rate),
		close: async () => {},
	}) as unknown as AudioContext;

/** A deterministic sound: a tone plus a little noise, `channels` of them, at a level that never wakes the safety stage. */
export function sound(seconds: number, seed: number, { rate = 48000, channels = 2, freq = 220, amp = 0.2 } = {}): FakeAudioBuffer {
	const buffer = new FakeAudioBuffer(channels, Math.round(seconds * rate), rate);
	let s = seed >>> 0;
	for (let c = 0; c < channels; c++) {
		const data = buffer.getChannelData(c);
		for (let i = 0; i < data.length; i++) {
			s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
			data[i] = amp * Math.sin((2 * Math.PI * freq * (1 + 0.01 * c) * i) / rate) + 0.05 * (s / 0x80000000 - 1);
		}
	}
	return buffer;
}

let clipNo = 0;
export function clip(buffer: FakeAudioBuffer, startS: number, durS: number, params: Record<string, unknown> = {}, trimS = 0) {
	clipNo++;
	return {
		id: `clip-${clipNo}`,
		name: `clip ${clipNo}`,
		type: "audio" as const,
		sourceType: "library" as const,
		sourceUrl: `fake://sound/${clipNo}`,
		buffer: buffer as unknown as AudioBuffer,
		startTime: Math.round(startS * TICKS),
		duration: Math.round(durS * TICKS),
		trimStart: Math.round(trimS * TICKS),
		trimEnd: 0,
		params,
	};
}

export const audioTrack = (id: string, elements: unknown[], more: Partial<AudioTrack> = {}): AudioTrack => ({ id, name: id, type: "audio", muted: false, elements, ...more }) as unknown as AudioTrack;

export function timeline(audio: AudioTrack[], main: Partial<VideoTrack> = {}): SceneTracks {
	return {
		overlay: [],
		main: { id: "main", name: "main", type: "video", muted: false, hidden: false, elements: [], ...main } as VideoTrack,
		audio,
	} as SceneTracks;
}

/** The plain timeline of the golden test: a voice-like clip, a panned music bed with fades, a short effect on a third track. */
export function plainTimeline(): { tracks: SceneTracks; seconds: number } {
	clipNo = 0;
	const voice = sound(3, 1, { freq: 180, channels: 1 });
	const music = sound(4, 2, { freq: 440 });
	const hit = sound(0.5, 3, { freq: 1200, amp: 0.3 });
	const tracks = timeline([
		audioTrack("a1", [clip(voice, 0.25, 2.5, { volume: -3 }, 0.1)]),
		audioTrack("a2", [clip(music, 0, 3.5, { volume: -9, pan: 40, fadeIn: 0.5, fadeOut: 0.75 })]),
		audioTrack("a3", [clip(hit, 1.6, 0.5, {}), clip(hit, 2.95, 0.4, { volume: 2 })]),
	]);
	return { tracks, seconds: 3.6 };
}

/** FNV-1a over the bytes of the channels: a stable fingerprint of the samples. */
export function hashChannels(channels: Float32Array[]): string {
	let h = 0x811c9dc5;
	for (const data of channels) {
		const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, "0");
}
