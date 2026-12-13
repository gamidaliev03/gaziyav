import { DEMO } from "@/demo/flag";
import { speechDownloadError } from "@/transcribe/browser-model";
import type { TranscriptionLanguage, TranscriptionResult, TranscriptionProgress, TranscriptionModelId } from "@/transcription/types";
import { DEFAULT_TRANSCRIPTION_MODEL, TRANSCRIPTION_MODELS } from "@/transcription/models";
import type { WorkerMessage, WorkerResponse } from "./worker";

type Request = {
	audioData: Float32Array;
	language?: TranscriptionLanguage;
	modelId?: TranscriptionModelId;
	onProgress?: (progress: TranscriptionProgress) => void;
	signal?: AbortSignal;
};

class TranscriptionService {
	private worker: Worker | null = null;
	private loaded: TranscriptionModelId | null = null;
	private busy = false;

	get loadedModel() {
		return this.loaded;
	}

	async transcribe({
		audioData, language = "auto", modelId = DEFAULT_TRANSCRIPTION_MODEL, onProgress, signal,
	}: Request): Promise<TranscriptionResult> {
		signal?.throwIfAborted();
		// Worker replies don't carry request IDs. Never attach two projects to the same response.
		if (this.busy) throw new Error("Speech recognition is already running.");
		const model = TRANSCRIPTION_MODELS.find(m => m.id === modelId);
		if (!model) throw new Error(`Unknown model: ${modelId}`);
		if (this.loaded !== modelId) this.release();
		const worker = this.worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
		this.busy = true;

		return new Promise((resolve, reject) => {
			const finish = () => {
				signal?.removeEventListener("abort", abort);
				worker.onmessage = worker.onerror = worker.onmessageerror = null;
				this.busy = false;
			};
			const fail = (reason: Error) => {
				finish();
				this.release();
				reject(reason);
			};
			// Termination also interrupts model initialization, when there is no message handler yet.
			const abort = () => fail(new DOMException("Cancelled", "AbortError"));
			const send = (message: WorkerMessage) => {
				try { worker.postMessage(message); }
				catch (error) { fail(error instanceof Error ? error : new Error("Transcription failed")); }
			};
			const start = () => {
				onProgress?.({ status: "transcribing", progress: 0, message: "Transcribing audio..." });
				if (!signal?.aborted) send({ type: "transcribe", audio: audioData, language });
			};
			worker.onerror = worker.onmessageerror = () => fail(new Error("Transcription failed"));
			signal?.addEventListener("abort", abort, { once: true });
			worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
				switch (data.type) {
					case "init-progress":
						onProgress?.({ status: "loading-model", progress: data.progress, message: `Loading ${model.name} model...` });
						break;
					case "init-complete":
						this.loaded = modelId;
						start();
						break;
					case "transcribe-progress":
						onProgress?.({ status: "transcribing", progress: data.progress, message: "Transcribing audio..." });
						break;
					case "transcribe-complete":
						finish();
						resolve({ text: data.text, segments: data.segments, language });
						break;
					case "init-error":
						fail(new Error(DEMO ? speechDownloadError(data.error) : data.error));
						break;
					case "transcribe-error":
						fail(new Error(data.error));
						break;
				}
			};
			if (this.loaded === modelId) start();
			else {
				onProgress?.({ status: "loading-model", progress: 0, message: `Loading ${model.name} model...` });
				if (!signal?.aborted) send({
					type: "init",
					modelId: model.huggingFaceId,
					...(DEMO ? { wasmBase: new URL("ort/", document.baseURI).href, words: true } : {}),
				});
			}
		});
	}

	private release() {
		this.worker?.terminate();
		this.worker = null;
		this.loaded = null;
	}
}

export const transcriptionService = new TranscriptionService();
