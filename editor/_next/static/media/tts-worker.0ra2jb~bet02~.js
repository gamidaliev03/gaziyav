import { env, InferenceSession, Tensor } from "onnxruntime-web";
import {
	ACCENT, LOADER, TTS_MODEL_BYTES, TTS_RUNTIME_BYTES, VOICE, WASM,
	type SpeechReply, type SpeechRequest,
} from "./tts-models";
import { phonemes, phrases } from "./tts-russian";
import { speechWav } from "./tts-wav";

function send(message: SpeechReply) {
	self.postMessage(message);
}

const totalBytes = TTS_MODEL_BYTES + TTS_RUNTIME_BYTES;
const corruptFile = new Error("Файл озвучивания повреждён. Повторите загрузку.");

async function load({ model, previous, cache }: { model: typeof VOICE; previous: number; cache?: Cache }) {
	const saved = await cache?.match(model.url).catch(() => undefined);
	const response = saved ?? await fetch(model.url, { credentials: "omit", referrerPolicy: "no-referrer" });
	if (!response.ok || !response.body) throw new Error("download");
	const reader = response.body.getReader();
	const bytes = new Uint8Array(model.bytes);
	let size = 0;
	let reported = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value.length > bytes.length - size) {
			await cache?.delete(model.url).catch(() => {});
			throw corruptFile;
		}
		bytes.set(value, size);
		size += value.length;
		if (size - reported >= 256 * 1024 && size < model.bytes) {
			send({ progress: (previous + size) / (2 * totalBytes) });
			reported = size;
		}
	}
	const hash = await crypto.subtle.digest("SHA-256", bytes);
	const hex = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
	if (size !== model.bytes || hex !== model.sha256) {
		await cache?.delete(model.url).catch(() => {});
		throw corruptFile;
	}
	if (!saved) await cache?.put(model.url, new Response(bytes)).catch(() => {});
	send({ progress: (previous + size) / (2 * totalBytes) });
	return bytes;
}

function ints(values: number[]) {
	return new Tensor("int64", BigInt64Array.from(values.map(BigInt)), [1, values.length]);
}

function scalar(value: number) {
	return new Tensor("float32", [value], [1]);
}

async function stressIndex({ session, word }: { session: InferenceSession; word: string }) {
	// RUAccent reserves ids 0–11 for control characters, punctuation and Latin lookalikes.
	const letters = "абвгдежзийклмнопрстуфхцчшщъыьэюяё";
	const ids = [2, ...Array.from(word, (c) => letters.indexOf(c) + 12), 3];
	const { logits } = await session.run({
		input_ids: ints(ids),
		attention_mask: ints(ids.map(() => 1)),
		token_type_ids: ints(ids.map(() => 0)),
	});
	const scores = logits.data;
	if (!(scores instanceof Float32Array) || scores.length !== ids.length * 3) throw new Error("Invalid stress output");
	let best = -1;
	let highest = -1;
	for (let i = 0; i < word.length; i++) {
		if (!/[аеёиоуыэюя]/.test(word[i])) continue;
		const at = 3 * (i + 1);
		const p = 1 / (1 + Math.exp(scores[at] - scores[at + 1]) + Math.exp(scores[at + 2] - scores[at + 1]));
		if (p > highest) {
			highest = p;
			best = i;
		}
	}
	return best;
}

self.onmessage = async ({ data }: MessageEvent<SpeechRequest>) => {
	env.wasm.numThreads = 1;
	env.wasm.initTimeout = 30_000;
	let cache: Cache | undefined;
	try {
		cache = await self.caches?.open("gaziyav-tts-v1");
	} catch {
		// Private windows and full storage must still allow a one-off render.
	}
	const downloadError = "Не удалось загрузить файлы озвучивания. Проверьте соединение и повторите попытку.";
	const runtimeError = "Браузер не смог запустить озвучивание через WebAssembly.";
	let failure = downloadError;
	try {
		// The editor's service worker deliberately skips ./ort/. Keep these two files for offline repeats.
		const local = (file: typeof WASM) => ({ ...file, url: new URL(file.url, data.wasmBase).href });
		const loader = await load({ model: local(LOADER), previous: 0, cache });
		const binary = await load({ model: local(WASM), previous: LOADER.bytes, cache });
		const accentBytes = await load({ model: ACCENT, previous: TTS_RUNTIME_BYTES, cache });
		failure = runtimeError;
		const options = { executionProviders: ["wasm"] };
		const mjs = URL.createObjectURL(new Blob([loader], { type: "text/javascript" }));
		const wasm = URL.createObjectURL(new Blob([binary], { type: "application/wasm" }));
		env.wasm.wasmPaths = { mjs, wasm };
		const accent = await InferenceSession.create(accentBytes, options);
		URL.revokeObjectURL(mjs);
		URL.revokeObjectURL(wasm);

		failure = downloadError;
		const voiceBytes = await load({ model: VOICE, previous: TTS_RUNTIME_BYTES + ACCENT.bytes, cache });
		failure = runtimeError;
		const voice = await InferenceSession.create(voiceBytes, options);
		failure = "Не удалось озвучить текст. Попробуйте фразу покороче.";
		const groups = data.lines.map(phrases);
		const count = groups.reduce((sum, group) => sum + group.length, 0);
		const wavs: Blob[] = [];
		let completed = 0;
		for (const [i, lines] of groups.entries()) {
			const reading = data.readings[i];
			const bright = reading === "bright";
			const parts: Float32Array[] = [];
			for (const line of lines) {
				const { tokens, stress } = await phonemes({ text: line, predict: (word) => stressIndex({ session: accent, word }) });
				const { audio } = await voice.run({
					tokens: ints(tokens), stress: ints(stress), voice: new Tensor("int64", [BigInt(reading === 1 ? 1 : 0)], [1]),
					speed: scalar(bright ? 1.04 : 1), pitch_shift: scalar(bright ? 0.15 : 0), pitch_range: scalar(bright ? 1.07 : 1),
				});
				if (!(audio.data instanceof Float32Array)) throw new Error("Invalid voice output");
				parts.push(audio.data);
				if (++completed < count) send({ progress: 0.5 + completed / (2 * count) });
			}
			wavs.push(speechWav(parts));
		}
		send({ wavs });
	} catch (error) {
		send({ error: error === corruptFile ? corruptFile.message : failure });
	}
};
