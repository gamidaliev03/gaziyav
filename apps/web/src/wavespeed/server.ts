import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { openAsBlob } from "node:fs";
import path from "node:path";
import type { RunOptions } from "@/fal/server";
import { StudioError, throwIfAborted } from "@/studio/server/errors";
import { call, download, routed, sleep, uploadSeconds } from "@/studio/server/http";
import { keysReady, serviceKey, serviceKeyView } from "@/studio/server/providers/services";
import { studioHome } from "@/studio/server/settings";

const API = "https://api.wavespeed.ai/api/v3";
const SERVICE = "WaveSpeed";
const testing = () => process.env.STUDIO_TEST === "1";
const message = (text: string) => new StudioError(text, { plain: true });
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const accountMark = (key: string) => hash(`wavespeed-account\n${key}`);

export const hasWavespeedKey = (): boolean => !!serviceKey("wavespeed");
export const wavespeedHint = (): string | null => serviceKeyView("wavespeed").hint;
export function wavespeedAccountMark(): string | null {
	const key = serviceKey("wavespeed").trim();
	return key ? accountMark(key) : null;
}

function verifyAccount(key: string, expected: string | undefined): void {
	if (expected !== undefined && expected !== accountMark(key)) {
		throw message("The WaveSpeed API key changed. Check the price again before generating.");
	}
}

/** An accepted prediction the provider has confirmed cannot produce a result. */
export class WaveSpeedTerminalError extends StudioError {
	constructor(text: string) {
		super(text, { plain: true });
	}
}

class WaveSpeedError extends StudioError {
	constructor(text: string, readonly status: number, readonly retryAfter: number | null = null, readonly rejected = false) {
		super(text, { plain: true });
	}
}

function retryDelay(value: string | null): number | null {
	if (!value) return null;
	const seconds = Number(value);
	const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
	return Number.isFinite(delay) ? Math.max(0, delay) : null;
}

const definiteRejection = new Set([400, 401, 402, 403, 404, 405, 413, 415, 422, 429, 4005, 4006, 4007]);
const temporary = new Set([0, 408, 429, 500, 502, 503, 504]);
type RequestOptions = { key: string; signal?: AbortSignal; body?: Record<string, unknown>; timeout?: number };
type Envelope<T> = { code?: number; message?: string; data?: T };

function providerError(status: number, text: string, retryAfter: number | null): WaveSpeedError {
	const details = status === 401 ? "Check the API key in Settings."
		: status === 402 ? "The account has insufficient credits."
			: status === 403 ? "The API key or account does not have access."
				: status === 429 ? "The service reached its request limit."
					: text || "The service rejected the request.";
	return new WaveSpeedError(`WaveSpeed (${status}): ${details}`, status, retryAfter, definiteRejection.has(status));
}

async function request<T>(pathname: string, options: RequestOptions): Promise<T> {
	const { key, signal, body } = options;
	throwIfAborted(signal);
	const timeout = AbortSignal.timeout(options.timeout ?? 30_000);
	const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
	let response: Response;
	try {
		response = await fetch(routed(`${API}/${pathname}`), {
			method: body === undefined ? "GET" : "POST",
			headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
			body: body === undefined ? undefined : JSON.stringify(body),
			redirect: "error",
			signal: requestSignal,
		});
	} catch {
		throwIfAborted(signal);
		throw new WaveSpeedError("WaveSpeed did not answer the request.", 0);
	}
	const answer = await response.json().catch(() => undefined) as Envelope<T> | undefined;
	throwIfAborted(signal);
	const after = retryDelay(response.headers.get("retry-after"));
	const detail = typeof answer?.message === "string" ? answer.message.replaceAll(key, "[redacted]").slice(0, 300) : "";
	if (!response.ok) throw providerError(response.status, detail, after);
	if (answer?.code !== 200 && answer?.code !== 0) {
		if (typeof answer?.code === "number") throw providerError(answer.code, detail, after);
		throw new WaveSpeedError("WaveSpeed returned an unreadable response.", 0);
	}
	if (answer.data === undefined || answer.data === null) throw new WaveSpeedError("WaveSpeed returned no response data.", 0);
	return answer.data;
}

async function accountKey(override?: string): Promise<string> {
	if (override === undefined) await keysReady();
	const key = (override ?? serviceKey("wavespeed")).trim();
	if (!key) throw message("Add a WaveSpeed API key in Settings.");
	return key;
}

export async function wavespeedBalance(signal?: AbortSignal, key?: string): Promise<number> {
	const data = await request<{ balance?: unknown }>("balance", { key: await accountKey(key), signal });
	if (typeof data?.balance !== "number" || !Number.isFinite(data.balance)) {
		throw message("WaveSpeed did not report a valid balance.");
	}
	return data.balance;
}

export async function checkWavespeedKey(
	key?: string,
	signal?: AbortSignal,
): Promise<{ ok: true; balance: number; amountDue: null } | { ok: false; error: string; status?: number }> {
	try {
		// Invoices and payments are dashboard-only, separately from credit balance and historical charges.
		return { ok: true, balance: await wavespeedBalance(signal, key), amountDue: null };
	} catch (error) {
		return {
			ok: false,
			error: error instanceof StudioError ? error.message : "Could not check the WaveSpeed balance.",
			...(error instanceof WaveSpeedError && error.status > 0 ? { status: error.status } : {}),
		};
	}
}

const modelPath = (model: string): string => {
	const segments = model.trim().split("/");
	if (segments.length < 2 || segments.some((part) => !/^[a-z0-9][a-z0-9._-]*$/i.test(part))) {
		throw message("Choose a valid WaveSpeed model.");
	}
	return segments.join("/");
};

export async function wavespeedModels(signal?: AbortSignal): Promise<unknown[]> {
	const data = await request<unknown[] | { models?: unknown[] }>("models", { key: await accountKey(), signal });
	if (Array.isArray(data)) return data;
	return Array.isArray(data.models) ? data.models : [];
}

export async function wavespeedPrice(
	model: string,
	input?: Record<string, unknown>,
	signal?: AbortSignal,
	expectedAccount?: string,
): Promise<{ payable: number; list: number } | null> {
	const quotedKey = expectedAccount === undefined ? undefined : await accountKey();
	if (quotedKey !== undefined) verifyAccount(quotedKey, expectedAccount);
	try {
		const result = await request<{ price?: number; discounted_price?: number }>("model/price", {
			key: quotedKey ?? await accountKey(),
			body: { model_id: modelPath(model), ...(input === undefined ? {} : { input }) },
			signal,
			timeout: 20_000,
		});
		const payable = result.discounted_price ?? result.price;
		if (typeof payable !== "number" || !Number.isFinite(payable) || payable < 0) return null;
		const list = typeof result.price === "number" && Number.isFinite(result.price) ? result.price : payable;
		return { payable, list };
	} catch (error) {
		throwIfAborted(signal);
		if (error instanceof WaveSpeedError && (error.status === 401 || error.status === 403)) throw error;
		return null;
	}
}

export async function requireWavespeedPrice(
	model: string,
	input: Record<string, unknown>,
	signal: AbortSignal | undefined,
	account: string,
): Promise<number> {
	const quote = await wavespeedPrice(model, input, signal, account);
	if (!quote) throw message("WaveSpeed could not verify the price for these inputs. Try again before generating.");
	return quote.payable;
}

type Upload = { download_url?: string; upload?: { url?: string; method?: string; headers?: Record<string, string> } };
function httpsUrl(url: unknown): url is string {
	if (typeof url !== "string") return false;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" && !parsed.username && !parsed.password;
	} catch {
		return false;
	}
}

export async function uploadToWavespeed(file: string, signal?: AbortSignal, expectedAccount?: string): Promise<string> {
	throwIfAborted(signal);
	const info = await fs.promises.stat(file).catch(() => undefined);
	if (!info?.isFile() || info.size < 1) throw message("Choose a WaveSpeed input file that can be read.");
	if (info.size > 200 * 1024 * 1024) throw message("WaveSpeed accepts files up to 200 MB. Use a shorter clip.");
	const key = await accountKey();
	verifyAccount(key, expectedAccount);
	const ticket = await request<Upload>("media/uploads", {
		key, signal, body: { filename: `gaziyav${path.extname(file).toLowerCase()}`, size: info.size },
	});
	const upload = ticket.upload;
	if (!httpsUrl(upload?.url) || upload.method !== "PUT" || !httpsUrl(ticket.download_url)) {
		throw message("WaveSpeed did not return a usable upload ticket.");
	}
	const headers = Object.fromEntries(Object.entries(upload.headers ?? {}).filter(([name]) => name.toLowerCase() !== "authorization"));
	try {
		const bytes = await openAsBlob(file);
		if (bytes.size !== info.size) throw message("The input file changed while WaveSpeed was preparing the upload.");
		await call(upload.url, { method: "PUT", headers, body: bytes, redirect: "error" }, {
			signal, service: SERVICE, retry: "none", timeout: uploadSeconds(info.size),
		});
	} catch {
		throwIfAborted(signal);
		throw message("WaveSpeed could not upload the input file. Try the upload again.");
	}
	return ticket.download_url;
}

type Prediction = { id?: string; status?: string; outputs?: unknown[]; error?: string };
export type WsResult = { urls: string[]; job: string; usd?: number };
type Attempt = { submitted?: true; prediction?: Prediction };
const submitting = new Map<string, Promise<Prediction>>();
const observed = new Map<string, Attempt>();
const attemptPath = (model: string, identity: string) => path.join(studioHome(), "wavespeed-attempts", `${hash(`${model}\n${identity}`)}.json`);

function readAttempt(file: string): Attempt | undefined {
	const memory = observed.get(file);
	if (memory) return memory;
	try {
		return JSON.parse(fs.readFileSync(file, "utf8")) as Attempt;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw message("Gaziyav could not verify the previous WaveSpeed submission. Check WaveSpeed history before starting a new generation.");
	}
}

export function wavespeedHasAttempt(model: string, resumeKey: string): boolean {
	return !!readAttempt(attemptPath(modelPath(model), resumeKey));
}

/** The adapter's normal content key for call sites without their own durable receipt. */
export function wavespeedHasInputAttempt(model: string, input: Record<string, unknown>): boolean {
	const key = serviceKey("wavespeed").trim();
	return !!key && wavespeedHasAttempt(model, inputAttemptKey(key, input));
}

function writeRecord(file: string, record: object): void {
	const fd = fs.openSync(file, "wx", 0o600);
	try {
		fs.writeFileSync(fd, JSON.stringify(record));
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
}

function syncAttemptDirectory(file: string): void {
	const fd = fs.openSync(path.dirname(file), "r");
	try {
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
}

function claimAttempt(file: string): boolean {
	try {
		const createdDirectory = fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		if (createdDirectory) syncAttemptDirectory(createdDirectory);
		writeRecord(file, { submitted: true });
		syncAttemptDirectory(file);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
		throw message("Gaziyav could not save the WaveSpeed submission record. No request was sent.");
	}
}

function replaceRecord(file: string, record: object): void {
	const tmp = `${file}.${randomUUID()}.tmp`;
	try {
		writeRecord(tmp, record);
		fs.renameSync(tmp, file);
		syncAttemptDirectory(file);
	} finally {
		try { fs.rmSync(tmp, { force: true }); } catch {}
	}
}

function rememberPrediction(file: string, prediction: Prediction) {
	const record = { prediction };
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		replaceRecord(file, record);
		observed.delete(file);
	} catch {
		observed.set(file, record);
		// The prior claim blocks a second purchase even if its accepted ID is held only in memory.
	}
}

const cooling = new Map<string, number>();
const cooldownFile = (scope: string) => path.join(studioHome(), "wavespeed-polling", `${hash(scope)}.json`);
const accountScope = (key: string) => `account:${accountMark(key)}`;
const predictionScope = (id: string) => `prediction:${id}`;

function cooldown(scope: string): number {
	const file = cooldownFile(scope);
	const cached = cooling.get(file);
	if (cached !== undefined) return cached;
	if (cooling.size >= 1024) {
		const now = Date.now();
		for (const [key, until] of cooling) if (until <= now) cooling.delete(key);
	}
	let until = 0;
	try {
		const saved = JSON.parse(fs.readFileSync(file, "utf8"))?.until;
		if (typeof saved === "number" && Number.isFinite(saved)) until = saved;
	} catch {}
	cooling.set(file, until);
	return until;
}

function deferRequests(scope: string, until: number): void {
	if (until <= cooldown(scope)) return;
	const file = cooldownFile(scope);
	cooling.set(file, until);
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		replaceRecord(file, { until });
	} catch {
		// Keep honoring the provider's limit within this process if the journal cannot be written.
	}
}

function submit(model: string, input: Record<string, unknown>, key: string, file: string): Promise<Prediction> {
	const pending = request<Prediction>(model, { key, body: input, timeout: 45_000 }).then((prediction) => {
		if (typeof prediction.id !== "string" || !prediction.id.trim()) {
			throw message("WaveSpeed did not return a prediction ID. Check your WaveSpeed history before starting another generation.");
		}
		rememberPrediction(file, prediction);
		return prediction;
	}, (error: unknown) => {
		if (error instanceof WaveSpeedError && error.status === 429) {
			deferRequests(accountScope(key), Date.now() + Math.max(error.retryAfter ?? 0, pollInterval() * 2));
		}
		if (error instanceof WaveSpeedError && error.rejected) {
			fs.rmSync(file, { force: true });
			throw error;
		}
		throw message("WaveSpeed did not confirm submission. It may have accepted or charged for the task. Check your WaveSpeed history before starting another generation.");
	}).finally(() => submitting.delete(file));
	submitting.set(file, pending);
	return pending;
}

const stopped = () => message("Stopped waiting for WaveSpeed. The task may still run or be charged. Retry follows the same prediction.");

function follow<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return pending;
	if (signal.aborted) return Promise.reject(stopped());
	return new Promise((resolve, reject) => {
		const onAbort = () => reject(stopped());
		signal.addEventListener("abort", onAbort, { once: true });
		void pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
	});
}

const done = new Set(["failed", "cancelled", "canceled", "timeout", "deleted"]);
const pollInterval = () => testing() ? 15 : 2000;
const statusOf = (prediction: Prediction) => typeof prediction.status === "string" ? prediction.status.toLowerCase() : "";

type PollResult = { prediction: Prediction; at: number } | { error: unknown; at: number };
type Poll = {
	status: string;
	statusSince: number;
	nextAt: number;
	failures: number;
	watchers: number;
	result?: PollResult;
	pending?: Promise<PollResult>;
};
const polls = new Map<string, Poll>();

function watchPrediction(key: string, id: string, initial: Prediction): Poll {
	const now = Date.now();
	if (polls.size >= 256) {
		for (const [scope, poll] of polls) {
			if (!poll.watchers && !poll.pending && poll.nextAt < now) polls.delete(scope);
		}
	}
	const scope = cooldownFile(`${accountScope(key)}:${predictionScope(id)}`);
	const poll = polls.get(scope) ?? {
		status: statusOf(initial), statusSince: now, nextAt: now + pollInterval(), failures: 0, watchers: 0,
	};
	polls.set(scope, poll);
	poll.watchers++;
	return poll;
}

function nextPoll(poll: Poll, resultPath: string, key: string, id: string): Promise<PollResult> {
	return request<Prediction>(resultPath, { key }).then((prediction) => {
		const at = Date.now();
		const status = statusOf(prediction) || poll.status;
		// A fresh processing phase polls quickly even after a long queue wait.
		if ((status === "processing") !== (poll.status === "processing")) poll.statusSince = at;
		poll.status = status;
		poll.failures = 0;
		const base = pollInterval();
		const age = at - poll.statusSince;
		const multiplier = age >= base * 30 && status !== "processing" ? 5 : age >= base * 8 ? 2.5 : 1;
		poll.nextAt = at + Math.ceil(base * multiplier);
		return poll.result = { prediction: { ...prediction, status, id }, at };
	}, (error: unknown) => {
		const at = Date.now();
		poll.failures++;
		const backoff = Math.min(testing() ? 120 : 30_000, pollInterval() * 2 ** Math.min(poll.failures, 6));
		poll.nextAt = at + backoff;
		if (error instanceof WaveSpeedError && (error.status === 429 || error.retryAfter !== null)) {
			poll.nextAt = Math.max(poll.nextAt, at + (error.retryAfter ?? 0));
			deferRequests(accountScope(key), poll.nextAt);
			deferRequests(predictionScope(id), poll.nextAt);
		}
		return poll.result = { error, at };
	}).finally(() => { poll.pending = undefined; });
}

async function readPrediction(
	poll: Poll, seen: PollResult | undefined, resultPath: string, key: string, id: string, deadline: number, signal?: AbortSignal,
): Promise<PollResult | undefined> {
	for (;;) {
		throwIfAborted(signal);
		if (poll.result && poll.result !== seen) return poll.result;
		const now = Date.now();
		const nextAt = Math.max(poll.nextAt, cooldown(accountScope(key)), cooldown(predictionScope(id)));
		if (now >= deadline || (!poll.pending && nextAt >= deadline)) return undefined;
		if (!poll.pending && nextAt > now) {
			await sleep(nextAt - now, signal);
			continue;
		}
		poll.pending ??= nextPoll(poll, resultPath, key, id);
		const timeout = AbortSignal.timeout(Math.max(1, deadline - now));
		try {
			return await follow(poll.pending, signal ? AbortSignal.any([signal, timeout]) : timeout);
		} catch (error) {
			if (timeout.aborted && !signal?.aborted) return undefined;
			throw error;
		}
	}
}
const urlsOf = (outputs: unknown[] | undefined): string[] => (outputs ?? []).flatMap((output) => {
	const url = output && typeof output === "object" && "url" in output ? output.url : output;
	return httpsUrl(url) ? [url] : [];
});

function contentIdentity(input: Record<string, unknown>): string {
	return JSON.stringify(input, (_key, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value);
}

const inputAttemptKey = (key: string, input: Record<string, unknown>) => `${hash(key)}\n${contentIdentity(input)}`;

export async function runWavespeed(modelId: string, input: Record<string, unknown>, options: RunOptions = {}): Promise<WsResult> {
	throwIfAborted(options.signal);
	const model = modelPath(modelId);
	const key = await accountKey();
	throwIfAborted(options.signal);
	const file = attemptPath(model, options.resumeKey ?? inputAttemptKey(key, input));
	const attempt = readAttempt(file);
	// The project receipt also survives loss of the adapter journal. Resume by GET even
	// when the journal holds a completed response whose download URLs may have expired.
	const resumeId = options.resumeJobId ?? (options.resumeOnly ? attempt?.prediction?.id : undefined);
	let predicted: Prediction | undefined = resumeId ? { id: resumeId } : attempt?.prediction;
	let pending = submitting.get(file);
	if (!predicted && !pending && !attempt) {
		if (options.resumeOnly) throw message("The previous WaveSpeed job could not be matched. Nothing new was submitted.");
		verifyAccount(key, options.expectedAccount);
		const wait = Math.ceil((cooldown(accountScope(key)) - Date.now()) / 1000);
		if (wait > 0) throw message(`WaveSpeed reached its request limit. Try again in ${wait} s. Nothing new was submitted.`);
		if (claimAttempt(file)) {
			pending = submit(model, input, key, file);
			options.onStatus?.("Submitting to WaveSpeed");
		}
	}
	if (!predicted && pending) predicted = await follow(pending, options.signal);
	const job = predicted?.id;
	if (!predicted || !job) throw message("The previous WaveSpeed submission is unconfirmed. Check your WaveSpeed history before starting another generation.");

	const resultPath = `predictions/${encodeURIComponent(job)}/result`;
	const resultUrl = `${API}/${resultPath}`;
	options.onSubmitted?.({ endpoint: model, requestId: job, statusUrl: resultUrl, responseUrl: resultUrl, cancelUrl: "" });
	const timeout = Number(options.timeoutSeconds ?? 1800);
	const testLimit = testing() && Number(process.env.STUDIO_TEST_WS_LIMIT);
	const executionLimit = testLimit || Math.round(1000 * (Number.isFinite(timeout) ? Math.min(1800, Math.max(1, timeout)) : 1800));
	const queueLimit = (testing() && Number(process.env.STUDIO_TEST_WS_QUEUE_LIMIT)) || testLimit || 15 * 60_000;
	const began = Date.now();
	const queueDeadline = began + queueLimit;
	const finalDeadline = queueDeadline + executionLimit;
	const knownProcessing = attempt?.prediction?.id === job && statusOf(attempt.prediction) === "processing";
	let processingAt = statusOf(predicted) === "processing" || knownProcessing ? began : undefined;
	const poll = watchPrediction(key, job, predicted);
	const freshStatus = !resumeId && poll.result && "prediction" in poll.result && began < poll.nextAt;
	let seen = freshStatus ? undefined : poll.result;
	let reported: string | undefined;
	try {
		for (;;) {
			throwIfAborted(options.signal);
			const status = statusOf(predicted);
			if (status === "completed") {
				const urls = urlsOf(predicted.outputs);
				if (!urls.length) throw new WaveSpeedTerminalError(`WaveSpeed prediction ${job} completed without a downloadable file.`);
				rememberPrediction(file, predicted);
				options.onProgress?.(1);
				return { urls, job };
			}
			if (done.has(status)) {
				rememberPrediction(file, predicted);
				throw new WaveSpeedTerminalError(`WaveSpeed prediction ${job}: ${status}.${typeof predicted.error === "string" && predicted.error ? ` ${predicted.error.replaceAll(key, "[redacted]").slice(0, 300)}` : ""}`);
			}
			const stage = processingAt === undefined ? "Waiting in the WaveSpeed queue"
				: poll.failures ? "WaveSpeed did not answer. Waiting for the same prediction." : "Generating on WaveSpeed";
			if (reported !== stage) {
				reported = stage;
				options.onStatus?.(stage);
			}
			const deadline = processingAt === undefined ? queueDeadline : Math.min(finalDeadline, processingAt + executionLimit);
			const result = await readPrediction(poll, seen, resultPath, key, job, deadline, options.signal);
			if (!result) {
				const phase = processingAt === undefined ? "may still be in the queue" : "may still be running";
				throw message(`WaveSpeed prediction ${job} ${phase}. Retry to continue waiting for the same prediction.`);
			}
			seen = result;
			if ("error" in result) {
				if (!(result.error instanceof WaveSpeedError)) throw result.error;
				if (!temporary.has(result.error.status)) throw message(`Could not retrieve WaveSpeed prediction ${job}. ${result.error.message} Retry uses the same prediction ID.`);
				continue;
			}
			predicted = result.prediction;
			if (processingAt === undefined && statusOf(predicted) === "processing") {
				processingAt = result.at;
				rememberPrediction(file, predicted);
			}
		}
	} catch (error) {
		if (options.signal?.aborted) throw stopped();
		throw error;
	} finally {
		poll.watchers--;
	}
}

export async function fetchWavespeedResult(url: unknown, dest: string, signal?: AbortSignal): Promise<string> {
	if (!httpsUrl(url)) throw message("WaveSpeed did not return a downloadable media link.");
	await download(url, dest, { signal, service: SERVICE });
	return dest;
}

type LocalSpend = { total: number; byTask: Record<string, number>; jobs?: Record<string, number> };
const spendPath = () => path.join(studioHome(), "wavespeed-spend.json");
export function wavespeedSpent(): LocalSpend {
	try {
		return JSON.parse(fs.readFileSync(spendPath(), "utf8")) as LocalSpend;
	} catch {
		return { total: 0, byTask: {} };
	}
}

export function addWavespeedSpend(task: string, usd: number, job?: string) {
	if (!job || !Number.isFinite(usd) || usd <= 0) return;
	const file = spendPath();
	const spend = wavespeedSpent();
	const jobs = spend.jobs ?? {};
	if (Object.hasOwn(jobs, job)) return;
	const byTask = spend.byTask ?? {};
	jobs[job] = usd;
	byTask[task] = (byTask[task] ?? 0) + usd;
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(`${file}.tmp`, JSON.stringify({ total: (spend.total || 0) + usd, byTask, jobs }), { mode: 0o600 });
		fs.renameSync(`${file}.tmp`, file);
	} catch {
		// The account balance is read independently. A local receipt must not discard a paid result.
	}
}
