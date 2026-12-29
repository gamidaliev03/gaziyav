import { ALL_FORMATS, AudioBufferSink, AudioSample, EncodedPacketSink, Input, type InputAudioTrack } from "mediabunny";
import { fileSource } from "./file-source";
import { gatherChunks, trackBase, type DecodedChunk } from "./audio-gather";

// AAC-LC normally carries 1024 samples per packet. A muxed gap can be stored as
// an abnormally long preceding packet duration; Chromium's AudioDecoder may
// then return all subsequent samples with contiguous timestamps. Only take
// the packet-clock path when a clear sparse interval intersects this read.
export function isSparseAacPacket(duration: number, sampleRate: number): boolean {
	return Number.isFinite(duration) && sampleRate > 0 && duration > Math.max(0.1, 4 * 1024 / sampleRate);
}
const yieldTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));
async function hasSparsePacket(track: InputAudioTrack, from: number, to: number, signal?: AbortSignal): Promise<boolean> {
	if (track.codec !== "aac" || typeof AudioDecoder === "undefined") return false;
	const packets = new EncodedPacketSink(track);
	const first = await packets.getPacket(from - 0.05, { metadataOnly: true });
	let count = 0;
	for await (const packet of packets.packets(first ?? undefined, undefined, { metadataOnly: true })) {
		signal?.throwIfAborted();
		if (packet.timestamp >= to) break;
		if (packet.timestamp + packet.duration > from && isSparseAacPacket(packet.duration, track.sampleRate)) return true;
		if (++count % 512 === 0) await yieldTask();
	}
	return false;
}

/** Only used for a sparse AAC-LC track. Keep a bounded batch of packet clocks
 * and one decoded sample per packet; if that correspondence is not supported
 * by a decoder, fail rather than guessing which audio belongs at which time. */
async function* decodeSparseAac(track: InputAudioTrack, from: number, to: number, signal?: AbortSignal): AsyncGenerator<DecodedChunk> {
	const config = await track.getDecoderConfig();
	signal?.throwIfAborted();
	if (!config || config.codec !== "mp4a.40.2" || !(await AudioDecoder.isConfigSupported(config)).supported) {
		throw new Error("Cannot preserve timestamps of sparse AAC audio with this decoder");
	}
	signal?.throwIfAborted();
	const packets = new EncodedPacketSink(track);
	const first = await packets.getPacket(from - 0.05);
	const pending: number[] = [];
	const ready: DecodedChunk[] = [];
	let failure: unknown;
	const decoder = new AudioDecoder({
		output(data) {
			let sample: AudioSample | undefined;
			try {
				const timestamp = pending.shift();
				if (timestamp === undefined || data.numberOfFrames === 0) throw new Error("AAC packet/sample correspondence lost");
				sample = new AudioSample(data);
				const time = Math.round(timestamp * sample.sampleRate) / sample.sampleRate;
				const end = time + sample.numberOfFrames / sample.sampleRate;
				// Decode a small amount before the requested window, but don't
				// allocate a buffer beginning at a far earlier packet before a gap.
				if (end > from && time < to) ready.push({ timestamp: time, buffer: sample.toAudioBuffer() });
			} catch (error) { failure ??= error; }
			finally { if (sample) sample.close(); else data.close(); }
		},
		error(error) { failure ??= error; },
	});
	const stop = () => { if (decoder.state !== "closed") decoder.close(); };
	signal?.addEventListener("abort", stop, { once: true });
	try {
		signal?.throwIfAborted();
		decoder.configure(config);
		const drain = async () => {
			try { await decoder.flush(); } catch (error) { signal?.throwIfAborted(); throw failure ?? error; }
			signal?.throwIfAborted();
			if (failure) throw failure;
			if (pending.length) throw new Error("AAC decoder did not return one sample per packet");
			return ready.splice(0);
		};
		let count = 0;
		for await (const packet of packets.packets(first ?? undefined)) {
			signal?.throwIfAborted();
			if (packet.timestamp >= to) break;
			if (failure) throw failure;
			pending.push(packet.timestamp);
			decoder.decode(packet.toEncodedAudioChunk());
			if (++count % 16 === 0) { for (const chunk of await drain()) yield chunk; }
		}
		for (const chunk of await drain()) yield chunk;
	} finally {
		signal?.removeEventListener("abort", stop);
		stop();
	}
}

/** The ordinary optimized sink remains untouched for continuous tracks and
 * browsers with their own AAC fallback. Both whole-track and windowed mixing
 * use the same packet-clock path when an actual sparse interval is present. */
export async function gatherTrackAudio(track: InputAudioTrack, sink: AudioBufferSink, options: {
	context: BaseAudioContext; base: number; from: number; to: number; maxChannels: number; signal?: AbortSignal; wholeTrack?: boolean;
}) {
	const { signal, base, from, to } = options;
	signal?.throwIfAborted();
	const start = base + from, end = base + to;
	const sparse = await hasSparsePacket(track, start, end, signal);
	signal?.throwIfAborted();
	const chunks = sparse ? decodeSparseAac(track, start, end, signal) : options.wholeTrack ? sink.buffers(0) : sink.buffers(start, end);
	async function* checked() {
		for await (const chunk of chunks) { signal?.throwIfAborted(); yield chunk; }
	}
	return gatherChunks(checked(), options);
}

/** Keep ordinary Web Audio decoding for audio-only uploads. Probe only likely
 * AAC containers, then take the packet path if a sparse interval is confirmed. */
export function mayContainSparseAac(file: Pick<File, "type" | "name">, displayName = ""): boolean {
	return /^(audio\/(mp4|aac|x-aac|m4a|x-m4a|matroska|x-matroska)|video\/(mp4|quicktime|x-matroska))$/i.test(file.type.split(";", 1)[0]) || /\.(m4a|aac|mp4|mov|mka|mkv)$/i.test(file.name) || /\.(m4a|aac|mp4|mov|mka|mkv)$/i.test(displayName);
}

export async function readSparseAacAudioFile(file: File, context: BaseAudioContext, maxChannels: number, signal?: AbortSignal): Promise<AudioBuffer | null> {
	signal?.throwIfAborted();
	const input = new Input({ source: fileSource(file), formats: ALL_FORMATS });
	try {
		let track: InputAudioTrack | null, base: number, seconds: number;
		try {
			track = await input.getPrimaryAudioTrack();
			if (!track || track.codec !== "aac" || typeof AudioDecoder === "undefined") return null;
			seconds = await track.computeDuration();
			base = await trackBase(new AudioBufferSink(track).buffers(0, 0.001));
			if (!await hasSparsePacket(track, base, base + seconds, signal)) return null;
		} catch (error) {
			// No confirmed gap; let the existing Web Audio path handle files
			// that the metadata reader doesn't understand.
			signal?.throwIfAborted();
			return null;
		}
		signal?.throwIfAborted();
		const got = await gatherChunks(decodeSparseAac(track, base, base + seconds, signal), { context, base, from: 0, to: seconds, maxChannels });
		if (!got) throw new Error("Sparse AAC track has no decoded audio");
		signal?.throwIfAborted();
		const rate = got.buffer.sampleRate;
		// The whole audio-only API returns a track from zero at its real
		// duration, not the window gatherer's extra second of spare space.
		const length = Math.max(1, Math.round(seconds * rate));
		const out = context.createBuffer(got.buffer.numberOfChannels, length, rate);
		const skip = Math.max(0, Math.round(-got.from * rate));
		for (let channel = 0; channel < out.numberOfChannels; channel++) {
			const src = got.buffer.getChannelData(channel).subarray(skip, skip + length);
			out.getChannelData(channel).set(src);
		}
		return out;
	} finally { input.dispose(); }
}
