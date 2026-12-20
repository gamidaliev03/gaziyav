// Export → WAV: the timeline's sound alone, as 24-bit PCM (every editor and DAW opens it; no encoder involved). It was
// 16-bit: a 24-bit recording lost its last 8 bits, undithered, and a quiet room tone at −110 dBFS came out as digital
// silence; Final Cut writes 24-bit, as pro-heavy checks (09.11). FLAC is made from this file and keeps the 24 bits.
import type { EditorCore } from "@/core";
import { sliceActiveSceneToRange } from "@/in-out/slice";
import { createTimelineAudioBuffer } from "@/media/audio";
import { playbackTracks } from "@/montage/compositions";

interface PcmSource {
	numberOfChannels: number;
	sampleRate: number;
	length: number;
	getChannelData(channel: number): Float32Array<ArrayBufferLike>;
}

const BYTES_PER_SAMPLE = 3;
const FULL_SCALE = 0x800000;

function writeWavHeader(view: DataView, channels: number, sampleRate: number, dataBytes: number) {
	const text = (at: number, value: string) => {
		for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
	};
	text(0, "RIFF");
	view.setUint32(4, 36 + dataBytes, true);
	text(8, "WAVE");
	text(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, channels, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * channels * BYTES_PER_SAMPLE, true);
	view.setUint16(32, channels * BYTES_PER_SAMPLE, true);
	view.setUint16(34, 8 * BYTES_PER_SAMPLE, true);
	text(36, "data");
	view.setUint32(40, dataBytes, true);
}

function writeSamples(view: DataView, at: number, data: Float32Array<ArrayBufferLike>[], start: number, end: number) {
	for (let i = start; i < end; i++) {
		for (const channel of data) {
			const sample = Math.max(-1, Math.min(1, channel[i]));
			const value = Math.max(-FULL_SCALE, Math.min(FULL_SCALE - 1, Math.round(sample * FULL_SCALE)));
			view.setUint8(at, value & 0xff);
			view.setUint8(at + 1, (value >> 8) & 0xff);
			view.setUint8(at + 2, (value >> 16) & 0xff);
			at += BYTES_PER_SAMPLE;
		}
	}
}

/** A RIFF/WAVE file: interleaved 24-bit samples, clipped to ±1. */
export function encodeWav(audio: PcmSource): ArrayBuffer {
	const { numberOfChannels: channels, sampleRate, length } = audio;
	const dataBytes = length * channels * BYTES_PER_SAMPLE;
	const view = new DataView(new ArrayBuffer(44 + dataBytes));
	writeWavHeader(view, channels, sampleRate, dataBytes);
	const data = Array.from({ length: channels }, (_, channel) => audio.getChannelData(channel));
	writeSamples(view, 44, data, 0, length);
	return view.buffer;
}

/** The normal 24-bit mix with optional cover silence, written in one-second pieces. */
export async function writeWav(
	audio: PcmSource,
	lead: number,
	write: (position: number, data: Uint8Array) => Promise<void>,
	isCancelled: () => boolean,
) {
	const { numberOfChannels: channels, sampleRate, length } = audio;
	const silence = Math.round(lead * sampleRate);
	const stride = channels * BYTES_PER_SAMPLE;
	const dataBytes = (silence + length) * stride;
	if (dataBytes > 0xffff_ffff - 36) throw new Error("The transparent export's PCM mix exceeds the WAV size limit.");
	const header = new DataView(new ArrayBuffer(44));
	writeWavHeader(header, channels, sampleRate, dataBytes);
	await write(0, new Uint8Array(header.buffer));
	const data = Array.from({ length: channels }, (_, channel) => audio.getChannelData(channel));
	for (let first = 0; first < silence + length; first += sampleRate) {
		if (isCancelled()) throw new DOMException("Export cancelled", "AbortError");
		const end = Math.min(first + sampleRate, silence + length);
		const view = new DataView(new ArrayBuffer((end - first) * stride));
		const from = Math.max(first, silence);
		if (from < end) writeSamples(view, (from - first) * stride, data, from - silence, end - silence);
		await write(44 + first * stride, new Uint8Array(view.buffer));
	}
}

/** About how big the WAV gets: 48 kHz stereo, 24-bit (the export mix's rate). */
export function estimateWavBytes(seconds: number): number {
	return 44 + Math.round(Math.max(0, seconds) * 48_000) * 2 * BYTES_PER_SAMPLE;
}

/**
 * The same mix the video export uses (In→Out, AI compositions, −14 LUFS), from the same files: the user's originals,
 * not the H.264 editing copies (whose sound is a second AAC generation), or null when nothing on the timeline makes a
 * sound.
 */
export async function renderTimelineWav({
	editor,
	range,
	normalize,
	targetLufs,
	signal,
}: {
	editor: EditorCore;
	range?: { start: number; end: number };
	normalize: boolean;
	targetLufs?: number;
	signal?: AbortSignal;
}): Promise<ArrayBuffer | null> {
	if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
	const tracks = playbackTracks(editor, range ? sliceActiveSceneToRange({ editor, range }) : null);
	const duration = range ? range.end - range.start : editor.timeline.getTotalDuration();
	const mediaAssets = await editor.media.withExportOriginals(editor.media.getAssets());
	if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
	const mix = await createTimelineAudioBuffer({ tracks, mediaAssets, duration, normalize, targetLufs, signal });
	if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
	return mix ? encodeWav(mix) : null;
}

/** Streams 24-bit WAV straight to a sink in 1-second chunks instead of allocating a second full-file ArrayBuffer in RAM. */
export async function renderTimelineWavStream({
	editor,
	range,
	normalize,
	targetLufs,
	signal,
	write,
}: {
	editor: EditorCore;
	range?: { start: number; end: number };
	normalize: boolean;
	targetLufs?: number;
	signal?: AbortSignal;
	write: (position: number, data: Uint8Array) => Promise<void>;
}): Promise<boolean> {
	if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
	const tracks = playbackTracks(editor, range ? sliceActiveSceneToRange({ editor, range }) : null);
	const duration = range ? range.end - range.start : editor.timeline.getTotalDuration();
	const mediaAssets = await editor.media.withExportOriginals(editor.media.getAssets());
	if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
	const mix = await createTimelineAudioBuffer({ tracks, mediaAssets, duration, normalize, targetLufs, signal });
	if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
	if (!mix) return false;
	await writeWav(mix, 0, write, () => Boolean(signal?.aborted));
	return true;
}
