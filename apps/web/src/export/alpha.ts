import { writeWav } from "@/components/editor/export/audio-wav";
import type { AppExportFile } from "./disk";
import type { ExactRate } from "./frame-count";

export type AlphaCodec = "prores_4444" | "prores_4444xq" | "rle";

interface AlphaFrames {
	width: number;
	height: number;
	rate: ExactRate;
	frames: number;
}

export interface AlphaEncoderConfig extends AlphaFrames {
	codec: AlphaCodec;
	hardware: boolean;
	audioId?: string;
}

export interface AlphaExportSink {
	start: (frames: AlphaFrames, audio: AudioBuffer | undefined, lead: number) => Promise<void>;
	write: (pixels: Uint8Array) => Promise<void>;
	finish: () => Promise<number>;
	cancel: () => Promise<void>;
}

/** One RGBA frame in flight. The Mac writes the MOV while the renderer fills the encoder's pipe. */
export function makeAlphaExportSink({
	file,
	id,
	codec,
	hardware,
	signal,
}: {
	file: Partial<AppExportFile>;
	id: string;
	codec: AlphaCodec;
	hardware: boolean;
	signal: AbortSignal;
}): AlphaExportSink {
	const { open, write, discard, startAlpha, writeAlpha, finishAlpha } = file;
	if (!open || !write || !discard || !startAlpha || !writeAlpha || !finishAlpha) {
		throw new Error("Transparent MOV export needs the Gaziyav desktop app with the alpha encoder.");
	}
	let audioId: string | undefined;
	let cancelled = false;
	let finished = false;
	let pendingCancel: Promise<void> | undefined;
	const releaseAudio = async () => {
		const fileId = audioId;
		audioId = undefined;
		if (fileId) await discard(fileId).catch(() => {});
	};
	const cancel = () => {
		signal.removeEventListener("abort", onAbort);
		if (finished) return Promise.resolve();
		cancelled = true;
		return pendingCancel ??= Promise.all([discard(id).catch(() => {}), releaseAudio()]).then(() => {});
	};
	const onAbort = () => void cancel();
	const check = () => {
		if (cancelled || signal.aborted) throw new DOMException("Export cancelled", "AbortError");
	};
	return {
		async start(frames, audio, lead) {
			check();
			signal.addEventListener("abort", onAbort, { once: true });
			if (audio) {
				const audioFile = await open(null);
				audioId = audioFile;
				try {
					check();
					await writeWav(audio, lead, (position, data) => write(audioFile, position, data), () => cancelled || signal.aborted);
				} catch (error) {
					await releaseAudio();
					throw error;
				}
			}
			check();
			await startAlpha(id, { ...frames, codec, hardware, ...(audioId ? { audioId } : {}) });
		},
		async write(pixels) {
			check();
			await writeAlpha(id, pixels);
		},
		async finish() {
			check();
			const bytes = await finishAlpha(id);
			check();
			finished = true;
			signal.removeEventListener("abort", onAbort);
			await releaseAudio();
			return bytes;
		},
		cancel,
	};
}
