import { clampRetimeRate, shouldMaintainPitch } from "@/retime/rate";
import type { RetimeConfig } from "@/timeline";
import { getRetimeCurveTable, sourceTimeMapper } from "./resolve";

const RATE_EPSILON = 1e-6;

function sampleLinear({
	channelData,
	position,
}: {
	channelData: Float32Array;
	position: number;
}): number {
	if (position <= 0) {
		return channelData[0] ?? 0;
	}
	const lower = Math.floor(position);
	const upper = Math.min(channelData.length - 1, lower + 1);
	if (lower >= channelData.length) {
		return 0;
	}
	const fraction = position - lower;
	return channelData[lower] * (1 - fraction) + channelData[upper] * fraction;
}

function buildResampledBuffer({
	audioContext,
	sourceBuffer,
	trimStart,
	clipDuration,
	targetSampleRate,
	retime,
}: {
	audioContext: BaseAudioContext;
	sourceBuffer: AudioBuffer;
	trimStart: number;
	clipDuration: number;
	targetSampleRate: number;
	retime?: RetimeConfig;
}): AudioBuffer {
	const sourceAt = sourceTimeMapper({ retime, duration: clipDuration });
	const outputLength = Math.max(1, Math.ceil(clipDuration * targetSampleRate));
	const numChannels = Math.max(1, Math.min(2, sourceBuffer.numberOfChannels));
	const outputBuffer = audioContext.createBuffer(
		numChannels,
		outputLength,
		targetSampleRate,
	);

	for (let channel = 0; channel < numChannels; channel++) {
		const sourceData = sourceBuffer.getChannelData(
			Math.min(channel, sourceBuffer.numberOfChannels - 1),
		);
		const outputData = outputBuffer.getChannelData(channel);

		for (let i = 0; i < outputLength; i++) {
			const clipTime = i / targetSampleRate;
			const sourceTime = trimStart + sourceAt(clipTime);
			outputData[i] = sampleLinear({
				channelData: sourceData,
				position: sourceTime * sourceBuffer.sampleRate,
			});
		}
	}

	return outputBuffer;
}

/**
 * Speed with the pitch kept, constant or a ramp: WSOLA (waveform-similarity overlap-add) driven by the clip→source
 * mapping, so the speed may change continuously and every grain sits where the picture is. A constant speed went
 * through SoundTouch (soundtouchjs), whose latency left the sound 160–200 ms behind the picture at 2× (pro-heavy,
 * 09.11). Grains of ~43 ms, 50 % overlap, each aligned to the previous one by cross-correlation (on a 4× decimated
 * mono mix) — no phasiness, no clicks.
 */
function buildVariablePitchPreservedBuffer({
	audioContext,
	sourceBuffer,
	trimStart,
	clipDuration,
	retime,
	targetSampleRate,
}: {
	audioContext: BaseAudioContext;
	sourceBuffer: AudioBuffer;
	trimStart: number;
	clipDuration: number;
	retime?: RetimeConfig;
	targetSampleRate: number;
}): AudioBuffer {
	const sr = sourceBuffer.sampleRate;
	const numChannels = Math.max(1, Math.min(2, sourceBuffer.numberOfChannels));
	// The decoder includes neighbouring material. Keep both the similarity search and
	// overlap-add inside the cut, even when a slow grain straddles either edge.
	const sourceAt = sourceTimeMapper({ retime, duration: clipDuration });
	const first = Math.max(0, Math.round(trimStart * sr));
	const end = Math.max(first, Math.round((trimStart + sourceAt(clipDuration)) * sr));
	const span = end - first;
	const src = Array.from({ length: numChannels }, (_, c) => sourceBuffer.getChannelData(c).subarray(first, end));
	const srcLen = src[0].length;
	const finalLen = Math.max(1, Math.ceil(clipDuration * targetSampleRate));
	const result = audioContext.createBuffer(numChannels, finalLen, targetSampleRate);
	if (!srcLen) return result;
	if (span === 1) {
		for (let c = 0; c < numChannels; c++) result.getChannelData(c).fill(src[c][0]);
		return result;
	}
	const outLen = Math.max(1, Math.ceil(clipDuration * sr));
	// Even on a short cut, leave at least two windows for the two edges.
	const hop = Math.min(sr > 64000 ? 2048 : 1024, Math.max(1, Math.floor(Math.min(span, outLen) / 4)));
	const N = hop * 2;
	const D = 4;
	const tol = Math.floor(hop / (2 * D));
	// Decimated mono for the similarity search.
	const decLen = Math.floor(srcLen / D);
	const dec = new Float32Array(decLen);
	for (let i = 0; i < decLen; i++) {
		let v = 0;
		for (let k = 0; k < D; k++) for (let c = 0; c < numChannels; c++) v += src[c][i * D + k];
		dec[i] = v / (D * numChannels);
	}
	const window = new Float32Array(N);
	for (let n = 0; n < N; n++) window[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
	const out = Array.from({ length: numChannels }, (_, c) =>
		targetSampleRate === sr ? result.getChannelData(c) : new Float32Array(outLen),
	);
	const L = Math.floor(hop / D);
	let prev = 0;
	for (let o = 0; o < outLen; o += hop) {
		const count = Math.min(N, outLen - o);
		const last = Math.max(0, span - count);
		// Touching clips must meet at the original samples, even at different speeds.
		// Only interior grains can move to improve the match.
		let pos = o === 0 ? 0 : last;
		if (o > 0 && o + N < outLen) {
			const centre = (o + hop) / sr;
			const mapped = Math.round((trimStart + sourceAt(centre)) * sr) - first - hop;
			const want = Math.max(0, Math.min(last, mapped));
			const natural = prev + hop;
			const nd = Math.floor(natural / D);
			let best = 0;
			let bestScore = Number.NEGATIVE_INFINITY;
			for (let d = -tol; d <= tol; d++) {
				if (want + d * D < 0 || want + d * D > last) continue;
				const cd = Math.floor(want / D) + d;
				if (cd + L > decLen || nd + L > decLen) continue;
				let dot = 0;
				let energy = 1e-9;
				for (let k = 0; k < L; k++) {
					const b = dec[cd + k];
					dot += dec[nd + k] * b;
					energy += b * b;
				}
				const score = dot / Math.sqrt(energy);
				if (score > bestScore) {
					bestScore = score;
					best = d;
				}
			}
			pos = want + best * D;
		}
		for (let c = 0; c < numChannels; c++) {
			const s = src[c];
			const dst = out[c];
			// Two half-overlapping Hann windows sum to one. The first half has no
			// predecessor: play it dry so only the clip envelope adds a fade.
			if (o === 0) dst.set(s.subarray(pos, pos + hop));
			for (let n = o === 0 ? hop : 0; n < count && pos + n < srcLen; n++) {
				dst[o + n] += window[n] * s[pos + n];
			}
		}
		prev = pos;
	}
	// To the context's rate (linear) when the file's differs.
	if (targetSampleRate === sr) return result;
	const ratio = sr / targetSampleRate;
	for (let c = 0; c < numChannels; c++) {
		const dst = result.getChannelData(c);
		for (let i = 0; i < finalLen; i++) dst[i] = sampleLinear({ channelData: out[c], position: i * ratio });
	}
	return result;
}

export async function renderRetimedBuffer({
	audioContext,
	sourceBuffer,
	trimStart,
	clipDuration,
	retime,
	maintainPitch = false,
}: {
	audioContext: BaseAudioContext;
	sourceBuffer: AudioBuffer;
	trimStart: number;
	clipDuration: number;
	retime?: RetimeConfig;
	maintainPitch?: boolean;
}): Promise<AudioBuffer> {
	const targetSampleRate = audioContext.sampleRate;
	const rate = clampRetimeRate({ rate: retime?.rate ?? 1 });
	const usePitchPreservation =
		(maintainPitch && !!getRetimeCurveTable(retime)) ||
		(shouldMaintainPitch({ rate, maintainPitch }) && Math.abs(rate - 1) > RATE_EPSILON);

	if (usePitchPreservation) {
		return buildVariablePitchPreservedBuffer({ audioContext, sourceBuffer, trimStart, clipDuration, retime, targetSampleRate });
	}

	return buildResampledBuffer({
		audioContext,
		sourceBuffer,
		trimStart,
		clipDuration,
		targetSampleRate,
		retime,
	});
}
