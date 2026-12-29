// The transcription pipeline has always used 44.1 kHz, stereo PCM16 (mono is duplicated).
// Read each source channel once and write interleaved PCM directly into the final WAV, without
// allocating a second full-length Float32Array or repeatedly fetching AudioBuffer channel data.
const RATE = 44100;
const CHANNELS = 2;
const STRIDE = 4;
const BLOCK = 65536;
type PcmSource = Pick<AudioBuffer, "numberOfChannels" | "length" | "getChannelData">;

export function checkTimelineWavAbort(signal?: AbortSignal): void {
	if (signal?.aborted) throw new DOMException("Audio preparation cancelled", "AbortError");
}

export async function encodeTimelineWav16({ audioBuffer, silentFrames = 0, signal }: { audioBuffer?: PcmSource; silentFrames?: number; signal?: AbortSignal }): Promise<Blob> {
	checkTimelineWavAbort(signal);
	const frames = audioBuffer?.length ?? silentFrames;
	const dataSize = frames * STRIDE;
	if (dataSize > 0xffffffff - 36) throw new Error("The timeline audio exceeds the WAV size limit.");
	const buffer = new ArrayBuffer(44 + dataSize);
	const view = new DataView(buffer);
	const text = (offset: number, value: string) => {
		for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
	};
	text(0, "RIFF"); view.setUint32(4, 36 + dataSize, true); text(8, "WAVE"); text(12, "fmt ");
	view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, CHANNELS, true);
	view.setUint32(24, RATE, true); view.setUint32(28, RATE * STRIDE, true);
	view.setUint16(32, STRIDE, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, dataSize, true);
	if (audioBuffer) {
		const left = audioBuffer.getChannelData(0);
		const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
		const pcm = (sample: number) => {
			const v = Math.max(-1, Math.min(1, sample));
			return v < 0 ? v * 0x8000 : v * 0x7fff;
		};
		let since = performance.now(), yielded = false;
		for (let start = 0; start < frames; start += BLOCK) {
			checkTimelineWavAbort(signal);
			const end = Math.min(frames, start + BLOCK);
			for (let i = start; i < end; i++) {
				view.setInt16(44 + i * STRIDE, pcm(left[i] ?? 0), true);
				view.setInt16(46 + i * STRIDE, pcm(right[i] ?? 0), true);
			}
			if (end < frames && (!yielded || performance.now() - since >= 8)) {
				await new Promise<void>(resolve => setTimeout(resolve, 0));
				checkTimelineWavAbort(signal);
				since = performance.now();
				yielded = true;
			}
		}
	}
	checkTimelineWavAbort(signal);
	return new Blob([buffer], { type: "audio/wav" });
}
