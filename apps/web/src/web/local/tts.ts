import { DEMO } from "@/demo/flag";
import { openSpeechCache } from "./tts-files";
import { normalizeVoice } from "./tts-input";
import { TTS_MAX_CHARS, type Reading, type SpeechReply, type SpeechRequest } from "./tts-models";
export { TTS_MAX_CHARS, TTS_MODEL_BYTES, TTS_RUNTIME_BYTES } from "./tts-models";

type Options = { signal: AbortSignal; progress: (fraction: number) => void };
// eslint-disable-next-line opencut/prefer-object-params -- public speakLocal(text, options) contract
export async function speakLocal(text: string, options: Options & { speaker?: 0 | 1 }): Promise<Blob> {
	const [wav] = await speakLines([text], { ...options, readings: [options.speaker ?? 0] });
	return wav;
}

/** Keep the model loaded for one collection of lines. Return each as an editable take. */
export async function speakLines(scripts: string[], { signal, progress, readings }: Options & { readings?: Reading[] }): Promise<Blob[]> {
	signal.throwIfAborted();
	if (!scripts.length || scripts.length > 8 || scripts.join("").length > TTS_MAX_CHARS) {
		throw new Error(`Сократите текст до ${TTS_MAX_CHARS} знаков.`);
	}
	const lines = scripts.map(normalizeVoice);
	if (readings && readings.length !== lines.length) throw new Error("Проверьте голоса для каждой реплики.");
	const worker = new Worker(new URL("./tts-worker.ts", import.meta.url), { type: "module" });
	let abort: (() => void) | undefined;
	try {
		return await new Promise<Blob[]>((resolve, reject) => {
			abort = () => reject(signal.reason);
			signal.addEventListener("abort", abort, { once: true });
			worker.onerror = worker.onmessageerror = () => reject(new Error("Не удалось запустить озвучивание в браузере."));
			worker.onmessage = ({ data }: MessageEvent<SpeechReply>) => {
				if (signal.aborted) return;
				if ("error" in data) return reject(new Error(data.error));
				try {
					if ("progress" in data) return progress(data.progress);
					progress(1);
					resolve(data.wavs);
				} catch (error) {
					reject(error);
				}
			};
			progress(0);
			if (signal.aborted) return;
			// In WebKit a cache opened only by a short-lived worker can disappear on termination.
			void openSpeechCache().then(() => {
				if (signal.aborted) return;
				worker.postMessage({ lines, readings: readings ?? lines.map(() => 0 as const), wasmBase: new URL(DEMO ? "ort/" : "/ort/", document.baseURI).href } satisfies SpeechRequest);
			}).catch(reject);
		});
	} finally {
		if (abort) signal.removeEventListener("abort", abort);
		// Termination also interrupts a synchronous WASM invocation.
		worker.terminate();
	}
}
