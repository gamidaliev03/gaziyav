import { detectBeatsFromEnvelope, EnvelopeBuilder, hopFor, type BeatAnalysis } from "@/assist/beats";
import { fileSource } from "@/media/file-source";
import { ALL_FORMATS, AudioSampleSink, Input } from "mediabunny";

// Bound both decoding and memory to the actual edit. Do not decode an entire long recording
// into an AudioBuffer or send it to a server if the browser cannot decode this format.
export async function musicGrid(
	file: File,
	from: number,
	seconds: number,
	signal: AbortSignal,
	progress?: (fraction: number) => void,
): Promise<BeatAnalysis | null> {
	signal.throwIfAborted();
	const input = new Input({ formats: ALL_FORMATS, source: fileSource(file) });
	const close = () => input.dispose();
	signal.addEventListener("abort", close, { once: true });
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) return null;
		const start = (await track.getFirstTimestamp()) + from;
		const builder = new EnvelopeBuilder(hopFor(track.sampleRate));
		let updated = -Infinity;
		let left = new Float32Array(0);
		let right = new Float32Array(0);
		for await (const sample of new AudioSampleSink(track).samples(start, start + seconds)) {
			const { timestamp, sampleRate, numberOfFrames, numberOfChannels } = sample;
			try {
				signal.throwIfAborted();
				const lo = Math.max(0, Math.round((start - timestamp) * sampleRate));
				const hi = Math.min(numberOfFrames, Math.round((start + seconds - timestamp) * sampleRate));
				if (lo >= hi) continue;
				if (left.length < numberOfFrames) left = new Float32Array(numberOfFrames);
				sample.copyTo(left, { planeIndex: 0, format: "f32-planar" });
				if (numberOfChannels > 1) {
					if (right.length < numberOfFrames) right = new Float32Array(numberOfFrames);
					sample.copyTo(right, { planeIndex: 1, format: "f32-planar" });
					// Preserve hard-panned and out-of-phase beats when measuring energy.
					for (let i = lo; i < hi; i++) left[i] = Math.max(Math.abs(left[i]), Math.abs(right[i]));
				}
				builder.push(left.subarray(lo, hi));
			} finally {
				sample.close();
			}
			if (performance.now() - updated > 100) {
				updated = performance.now();
				progress?.(Math.max(0, Math.min(1, (timestamp - start) / seconds)));
			}
		}
		// The detector fits a grid even to silence. Require several real energy changes.
		const changes = builder.env.filter((level, i) => i && level - builder.env[i - 1] > 0.7);
		if (changes.length < 4) return null;
		const grid = detectBeatsFromEnvelope(builder.env, track.sampleRate / builder.hop);
		return grid.beats.length >= 4 && grid.bpm > 0 ? grid : null;
	} finally {
		signal.removeEventListener("abort", close);
		if (!signal.aborted) close();
	}
}
