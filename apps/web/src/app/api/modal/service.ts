import crypto from "node:crypto";
import type { Answer, Output } from "@/ai/provider";
import type { RunOptions } from "@/fal/server";
import { checkModalConnection, fetchModalResult, hasModalKey, runModal, uploadToModal } from "@/modal/provider";

export interface ProxyRequest {
	endpoint: string;
	request_id: string;
	status_url: string;
	response_url: string;
	cancel_url: string;
}

export interface ProxyJobView {
	status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "NOT_FOUND";
	queue_position?: number;
	progress?: number;
	stage?: string;
	error?: string;
	error_type?: string;
}

interface Entry {
	id: string;
	endpoint: string;
	resumeKey: string;
	abort: AbortController;
	state: "queued" | "working" | "done" | "failed" | "stopped";
	progress: number;
	stage?: string;
	error?: string;
	answer?: Answer;
	remoteId?: string;
	at: number;
	done: Promise<void>;
}

export interface ModalProxyDeps {
	hasKey: () => boolean;
	check: () => Promise<unknown>;
	upload: (file: string, signal?: AbortSignal) => Promise<string>;
	run: (endpoint: string, input: Record<string, unknown>, output: Output, options?: RunOptions) => Promise<Answer>;
	save: (url: unknown, dest: string, signal?: AbortSignal) => Promise<string>;
}

export class ModalProxyError extends Error {
	constructor(
		message: string,
		readonly status = 400,
		readonly errorKey?: "web.no_key",
	) {
		super(message);
	}
}

const defaultDeps: ModalProxyDeps = {
	hasKey: hasModalKey,
	check: checkModalConnection,
	upload: uploadToModal,
	run: runModal,
	save: fetchModalResult,
};

const requestFor = (entry: Pick<Entry, "id" | "endpoint">): ProxyRequest => {
	const base = `/api/modal/jobs/${entry.id}`;
	return { endpoint: entry.endpoint, request_id: entry.id, status_url: `${base}/status`, response_url: base, cancel_url: `${base}/cancel` };
};

/** Local browser-job bookkeeping only. All remote submission, polling, cancellation and result recovery stay in runModal. */
export function createModalProxy(deps: ModalProxyDeps = defaultDeps) {
	const jobs = new Map<string, Entry>();
	const idempotency = new Map<string, string>();

	function prune() {
		if (jobs.size < 500) return;
		const oldest = [...jobs.values()].filter((job) => job.state === "done" || job.state === "failed" || job.state === "stopped").sort((a, b) => a.at - b.at)[0];
		if (!oldest) return;
		jobs.delete(oldest.id);
		if (idempotency.get(oldest.resumeKey) === oldest.id) idempotency.delete(oldest.resumeKey);
	}

	return {
		connection: () => ({ connected: deps.hasKey(), name: "Gaziyav Modal", ...(deps.hasKey() ? {} : { error: "Modal is not configured on the server." }) }),

		async check(): Promise<{ ok: boolean; error?: string }> {
			try {
				await deps.check();
				return { ok: true };
			} catch (error) {
				return { ok: false, error: (error as Error)?.message || "Modal is not reachable." };
			}
		},

		upload: (file: string, signal?: AbortSignal) => deps.upload(file, signal),

		submit(endpoint: string, input: Record<string, unknown>, output: Output, resumeKey?: string): ProxyRequest {
			if (!deps.hasKey()) throw new ModalProxyError("Connect Modal on the server before starting a generation.", 503, "web.no_key");
			const key = (resumeKey?.trim() || crypto.randomUUID()).slice(0, 240);
			const existing = idempotency.get(key);
			const held = existing ? jobs.get(existing) : undefined;
			if (held && held.state !== "failed" && held.state !== "stopped") return requestFor(held);

			prune();
			const id = `web-${crypto.randomUUID()}`;
			const abort = new AbortController();
			const entry = { id, endpoint, resumeKey: key, abort, state: "queued", progress: 0, at: Date.now(), done: Promise.resolve() } as Entry;
			jobs.set(id, entry);
			idempotency.set(key, id);
			entry.done = Promise.resolve()
				.then(() => deps.run(endpoint, input, output, {
					signal: abort.signal,
					resumeKey: key,
					onSubmitted: (request) => {
						entry.remoteId = request.requestId;
						if (entry.state === "queued") entry.state = "working";
					},
					onStatus: (stage) => {
						entry.stage = stage.slice(0, 240);
						if (entry.state === "queued") entry.state = "working";
					},
					onProgress: (progress) => {
						entry.progress = Math.max(0, Math.min(1, progress));
					},
				}))
				.then((answer) => {
					entry.answer = answer;
					entry.progress = 1;
					entry.state = "done";
				})
				.catch((error: unknown) => {
					entry.error = abort.signal.aborted ? "Cancelled" : String((error as Error)?.message ?? error).slice(0, 500);
					entry.state = abort.signal.aborted ? "stopped" : "failed";
					if (idempotency.get(key) === id) idempotency.delete(key);
				});
			return requestFor(entry);
		},

		status(id: string): ProxyJobView {
			const job = jobs.get(id);
			if (!job) return { status: "NOT_FOUND" };
			if (job.state === "done") return { status: "COMPLETED", progress: 1 };
			if (job.state === "failed") return { status: "COMPLETED", error: job.error || "Modal failed this job.", error_type: "modal_error" };
			if (job.state === "stopped") return { status: "CANCELLED" };
			if (job.state === "queued") return { status: "IN_QUEUE", queue_position: 1, ...(job.stage ? { stage: job.stage } : {}) };
			return { status: "IN_PROGRESS", progress: job.progress, ...(job.stage ? { stage: job.stage } : {}) };
		},

		answer(id: string): Answer {
			const job = jobs.get(id);
			if (!job) throw new ModalProxyError("This browser job is no longer known to the proxy. Retry with its idempotency key.", 404);
			if (job.state !== "done" || !job.answer) throw new ModalProxyError("The Modal job has not finished.", 409);
			return job.answer;
		},

		async cancel(id: string): Promise<boolean> {
			const job = jobs.get(id);
			if (!job || job.state === "done" || job.state === "failed" || job.state === "stopped") return false;
			job.abort.abort();
			job.state = "stopped";
			if (idempotency.get(job.resumeKey) === id) idempotency.delete(job.resumeKey);
			await job.done;
			return true;
		},

		download: (url: unknown, dest: string, signal?: AbortSignal) => deps.save(url, dest, signal),
	};
}

const globalProxy = globalThis as typeof globalThis & { __gaziyavBrowserModalProxy?: ReturnType<typeof createModalProxy> };
export const modalProxy = (globalProxy.__gaziyavBrowserModalProxy ??= createModalProxy());
