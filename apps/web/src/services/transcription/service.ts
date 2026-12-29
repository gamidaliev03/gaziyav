import { DEMO } from "@/demo/flag";
import type {
	TranscriptionLanguage,
	TranscriptionResult,
	TranscriptionProgress,
	TranscriptionModelId,
} from "@/transcription/types";
import {
	DEFAULT_TRANSCRIPTION_MODEL,
	TRANSCRIPTION_MODELS,
} from "@/transcription/models";
import type { WorkerMessage, WorkerResponse } from "./worker";

type ProgressCallback = (progress: TranscriptionProgress) => void;

interface TranscribeRequest {
	audioData: Float32Array;
	language?: TranscriptionLanguage;
	modelId?: TranscriptionModelId;
	onProgress?: ProgressCallback;
	signal?: AbortSignal;
}

interface QueuedTranscription {
	request: TranscribeRequest;
	resolve: (result: TranscriptionResult) => void;
	reject: (error: unknown) => void;
	detach: () => void;
}

const cancelled = () => new DOMException("Transcription cancelled", "AbortError");

class TranscriptionService {
	private worker: Worker | null = null;
	private currentModelId: TranscriptionModelId | null = null;
	private isInitialized = false;
	private readonly queue: QueuedTranscription[] = [];
	private running = false;

	/** Worker messages have no request ID, so exactly one request may own the
	 * worker from initialization through its result. Queue other features rather
	 * than letting their listeners receive the first feature's transcript. */
	async transcribe(request: TranscribeRequest): Promise<TranscriptionResult> {
		const { signal } = request;
		if (signal?.aborted) throw cancelled();
		return new Promise((resolve, reject) => {
			const detach = () => signal?.removeEventListener("abort", abort);
			const abort = () => {
				const at = this.queue.indexOf(item);
				if (at < 0) return;
				this.queue.splice(at, 1); // release queued audio without touching the active worker
				detach();
				reject(cancelled());
			};
			const item: QueuedTranscription = { request, resolve, reject, detach };
			this.queue.push(item);
			signal?.addEventListener("abort", abort, { once: true });
			if (signal?.aborted) abort();
			this.runNext();
		});
	}

	private runNext() {
		if (this.running) return;
		const item = this.queue.shift();
		if (!item) return;
		this.running = true;
		item.detach();
		void this.transcribeOne(item.request).then(item.resolve, item.reject).finally(() => {
			this.running = false;
			this.runNext();
		});
	}

	private async transcribeOne({
		audioData,
		language = "auto",
		modelId = DEFAULT_TRANSCRIPTION_MODEL,
		onProgress,
		signal,
	}: TranscribeRequest): Promise<TranscriptionResult> {
		if (signal?.aborted) throw cancelled();
		await this.ensureWorker({ modelId, onProgress, signal });
		if (signal?.aborted) throw cancelled();

		return new Promise((resolve, reject) => {
			const worker = this.worker;
			if (!worker) {
				reject(new Error("Worker not initialized"));
				return;
			}

			const cleanup = () => {
				worker.removeEventListener("message", handleMessage);
				worker.removeEventListener("error", handleError);
				signal?.removeEventListener("abort", handleAbort);
			};

			const handleAbort = () => {
				cleanup();
				// The worker's cancel acknowledgement precedes the true end
				// of inference. Retire this exact worker before the next run;
				// no delayed result from it may reach another request.
				if (this.worker === worker) this.terminate();
				reject(cancelled());
			};

			const handleError = (event: ErrorEvent) => {
				cleanup();
				if (this.worker === worker) this.terminate();
				reject(new Error(event.message || "Transcription worker failed"));
			};

			const handleMessage = (event: MessageEvent<WorkerResponse>) => {
				const response = event.data;

				switch (response.type) {
					case "transcribe-progress":
						onProgress?.({
							status: "transcribing",
							progress: response.progress,
							message: "Transcribing audio...",
						});
						break;

					case "transcribe-complete":
						cleanup();
						resolve({
							text: response.text,
							segments: response.segments,
							language,
						});
						break;

					case "transcribe-error":
						cleanup();
						reject(new Error(response.error));
						break;

					case "cancelled":
						handleAbort();
						break;
				}
			};

			worker.addEventListener("message", handleMessage);
			worker.addEventListener("error", handleError);
			signal?.addEventListener("abort", handleAbort, { once: true });
			if (signal?.aborted) return handleAbort();

			try {
				worker.postMessage({
					type: "transcribe",
					audio: audioData,
					language,
				} satisfies WorkerMessage);
			} catch (error) {
				cleanup();
				reject(error);
			}
		});
	}

	private async ensureWorker({
		modelId,
		onProgress,
		signal,
	}: {
		modelId: TranscriptionModelId;
		onProgress?: ProgressCallback;
		signal?: AbortSignal;
	}): Promise<void> {
		if (signal?.aborted) throw cancelled();
		if (this.worker && this.isInitialized && this.currentModelId === modelId) return;

		this.terminate();
		const model = TRANSCRIPTION_MODELS.find((m) => m.id === modelId);
		if (!model) throw new Error(`Unknown model: ${modelId}`);

		const worker = new Worker(new URL("./worker.ts", import.meta.url), {
			type: "module",
		});
		this.worker = worker;

		return new Promise((resolve, reject) => {
			const cleanup = () => {
				worker.removeEventListener("message", handleMessage);
				worker.removeEventListener("error", handleError);
				signal?.removeEventListener("abort", handleAbort);
			};

			const handleAbort = () => {
				cleanup();
				if (this.worker === worker) this.terminate();
				reject(cancelled());
			};

			const handleError = (event: ErrorEvent) => {
				cleanup();
				if (this.worker === worker) this.terminate();
				reject(new Error(event.message || "Failed to start transcription worker"));
			};

			const handleMessage = (event: MessageEvent<WorkerResponse>) => {
				const response = event.data;

				switch (response.type) {
					case "init-progress":
						onProgress?.({
							status: "loading-model",
							progress: response.progress,
							message: `Loading ${model.name} model...`,
						});
						break;

					case "init-complete":
						cleanup();
						this.isInitialized = true;
						this.currentModelId = modelId;
						resolve();
						break;

					case "init-error":
						cleanup();
						if (this.worker === worker) this.terminate();
						reject(new Error(response.error));
						break;
				}
			};

			worker.addEventListener("message", handleMessage);
			worker.addEventListener("error", handleError);
			signal?.addEventListener("abort", handleAbort, { once: true });
			if (signal?.aborted) return handleAbort();

			try {
				worker.postMessage({
					type: "init",
					modelId: model.huggingFaceId,
					...(DEMO ? { wasmBase: new URL("ort/", document.baseURI).href, words: true } : {}),
				} satisfies WorkerMessage);
			} catch (error) {
				cleanup();
				if (this.worker === worker) this.terminate();
				reject(error);
			}
		});
	}

	terminate() {
		this.worker?.terminate();
		this.worker = null;
		this.isInitialized = false;
		this.currentModelId = null;
	}
}

export const transcriptionService = new TranscriptionService();
