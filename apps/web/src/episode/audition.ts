import { normalizeVoice } from "@/web/local/tts-input";
import { TTS_MAX_CHARS } from "@/web/local/tts-models";
import type { Role } from "./plan";
import { reading, takeFor, type Take } from "./speech";

type Speak = typeof import("@/web/local/tts").speakLines;
const speak: Speak = async (...args) => (await import("@/web/local/tts")).speakLines(...args);
type Request = {
	lines: string[];
	roles: Role[];
	signal: AbortSignal;
	progress: (fraction: number) => void;
};

// One panel owns up to one episode's worth of takes. No draft audio on disk.
export function voiceSession(synthesize: Speak = speak) {
	const saved = new Map<string, Take>();
	return async ({ lines, roles, signal, progress }: Request): Promise<Take[]> => {
		signal.throwIfAborted();
		if (!lines.length || lines.length > 8 || lines.length !== roles.length ||
			lines.join("").length > TTS_MAX_CHARS) throw new Error("Проверьте реплики и голоса.");
		const needed = new Map<string, { line: string; role: Role }>();
		const keys = lines.map((line, i) => {
			const role = roles[i];
			const key = role + ":" + normalizeVoice(line);
			if (!saved.has(key)) needed.set(key, { line, role });
			return key;
		});
		if (needed.size) {
			const batch = [...needed.values()];
			const wavs = await synthesize(batch.map(item => item.line), {
				signal, progress, readings: batch.map(item => reading[item.role]),
			});
			signal.throwIfAborted();
			if (wavs.length !== batch.length) throw new Error("Не все реплики озвучены.");
			const takes = await Promise.all(wavs.map((wav, i) => takeFor(wav, batch[i].role)));
			signal.throwIfAborted();
			[...needed.keys()].forEach((key, i) => saved.set(key, takes[i]));
		}
		const result = keys.map(key => saved.get(key)!);
		for (const key of saved.keys()) {
			if (saved.size <= 8) break;
			if (!keys.includes(key)) saved.delete(key);
		}
		return result;
	};
}

export type PlayingLine = { take: Take; duration: number; elapsed: () => number };

// Resume in the tap handler, before loading the worker. On iOS the eventual
// synthesis callback no longer has user activation.
export async function playLine({ signal, load, started, context = new AudioContext() }: {
	signal: AbortSignal;
	load: () => Promise<Take>;
	started: (line: PlayingLine) => void;
	context?: AudioContext;
}) {
	let source: AudioBufferSourceNode | undefined;
	let cancel!: () => void;
	let interrupt!: () => void;
	const cancelled = new Promise<never>((_, reject) => {
		cancel = () => reject(signal.reason);
		interrupt = () => reject(new Error("audio"));
	});
	signal.addEventListener("abort", cancel, { once: true });
	// A blocked resume may stay pending indefinitely. Never start downloading
	// the model until the device can actually play a sample.
	const timeout = setTimeout(interrupt, 5000);
	try {
		signal.throwIfAborted();
		await Promise.race([context.resume(), cancelled]);
		clearTimeout(timeout);
		signal.throwIfAborted();
		if (context.state !== "running") throw new Error("audio");
		context.onstatechange = () => { if (context.state !== "running") interrupt(); };
		const take = await Promise.race([load(), cancelled]);
		signal.throwIfAborted();
		const buffer = await Promise.race([context.decodeAudioData(await take.wav.arrayBuffer()), cancelled]);
		signal.throwIfAborted();
		if (context.state !== "running") throw new Error("audio");
		const node = context.createBufferSource();
		node.buffer = buffer;
		node.connect(context.destination);
		const ended = new Promise<void>(resolve => { node.onended = () => resolve(); });
		const start = context.currentTime;
		node.start();
		source = node;
		started({ take, duration: buffer.duration, elapsed: () => context.currentTime - start });
		await Promise.race([ended, cancelled]);
	} finally {
		clearTimeout(timeout);
		context.onstatechange = null;
		signal.removeEventListener("abort", cancel);
		if (source) {
			source.onended = null;
			source.stop();
			source.disconnect();
		}
		void context.close().catch(() => {});
	}
}
