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
export type WsResult = { urls: string[]; job: string; account?: string; usd?: number };
type Attempt = { submitted?: true; account?: string; prediction?: Prediction };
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

function claimAttempt(file: string, account: string): boolean {
	try {
		const createdDirectory = fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		if (createdDirectory) syncAttemptDirectory(createdDirectory);
		writeRecord(file, { submitted: true, account });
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

function rememberPrediction(file: string, prediction: Prediction, account?: string) {
	const record: Attempt = { ...(account ? { account } : {}), prediction };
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

function submit(model: string, input: Record<string, unknown>, key: string, file: string, account: string): Promise<Prediction> {
	const pending = request<Prediction>(model, { key, body: input, timeout: 45_000 }).then((prediction) => {
		if (typeof prediction.id !== "string" || !prediction.id.trim()) {
			throw message("WaveSpeed did not return a prediction ID. Check your WaveSpeed history before starting another generation.");
		}
		rememberPrediction(file, prediction, account);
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
	const currentAccount = accountMark(key);
	throwIfAborted(options.signal);
	const file = attemptPath(model, options.resumeKey ?? inputAttemptKey(key, input));
	const attempt = readAttempt(file);
	// The project receipt also survives loss of the adapter journal. Resume by GET even
	// when the journal holds a completed response whose download URLs may have expired.
	const resumeId = options.resumeJobId ?? (options.resumeOnly ? attempt?.prediction?.id : undefined);
	let predicted: Prediction | undefined = resumeId ? { id: resumeId } : attempt?.prediction;
	let pending = submitting.get(file);
	let submissionAccount = attempt?.account ?? options.expectedAccount ?? currentAccount;
	if (!predicted && !pending && !attempt) {
		if (options.resumeOnly) throw message("The previous WaveSpeed job could not be matched. Nothing new was submitted.");
		verifyAccount(key, options.expectedAccount);
		const wait = Math.ceil((cooldown(accountScope(key)) - Date.now()) / 1000);
		if (wait > 0) throw message(`WaveSpeed reached its request limit. Try again in ${wait} s. Nothing new was submitted.`);
		if (claimAttempt(file, currentAccount)) {
			submissionAccount = currentAccount;
			pending = submit(model, input, key, file, currentAccount);
			options.onStatus?.("Submitting to WaveSpeed");
		} else {
			submissionAccount = readAttempt(file)?.account ?? submissionAccount;
		}
	}
	if (!predicted && pending) predicted = await follow(pending, options.signal);
	const job = predicted?.id;
	if (!predicted || !job) throw message("The previous WaveSpeed submission is unconfirmed. Check your WaveSpeed history before starting another generation.");
	submissionAccount = readAttempt(file)?.account ?? submissionAccount;

	const resultPath = `predictions/${encodeURIComponent(job)}/result`;
	const resultUrl = `${API}/${resultPath}`;
	options.onSubmitted?.({ endpoint: model, requestId: job, statusUrl: resultUrl, responseUrl: resultUrl, cancelUrl: "", account: submissionAccount });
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
				rememberPrediction(file, predicted, submissionAccount);
				options.onProgress?.(1);
				return { urls, job, account: submissionAccount };
			}
			if (done.has(status)) {
				rememberPrediction(file, predicted, submissionAccount);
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
				rememberPrediction(file, predicted, submissionAccount);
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

export type SpendLedgerHealth = "first_use" | "healthy" | "corrupt" | "unreadable" | "write_failed" | "needs_reconciliation";

export interface WavespeedSpendReceipt {
	account: string;
	job: string;
	task: string;
	usd: number;
	at: number;
}

interface UnattributedWavespeedSpendReceipt {
	account: null;
	unattributed: true;
	job: string;
	task: string;
	usd: number;
	at: number;
	reason: string;
}

export interface LocalSpend {
	/** Confirmed total only when primary and recovery history are readable and attributed; null while either has unknown receipts. */
	total: number | null;
	/** Sum of all currently readable / queued / in-memory attributed receipts. */
	knownTotal: number;
	byTask: Record<string, number>;
	jobs?: Record<string, number>;
	health: SpendLedgerHealth;
	needsReconciliation: boolean;
	warning?: string;
	pendingRecoveryCount: number;
	unsavedReceiptCount: number;
}

export interface WavespeedSpendWriteResult {
	recorded: boolean;
	persisted: boolean;
	queued: boolean;
	health: SpendLedgerHealth;
	warning?: string;
}

type PrimaryLedgerData = {
	version?: number;
	total: number;
	byTask: Record<string, number>;
	jobs: Record<string, number>;
	receipts: Record<string, WavespeedSpendReceipt>;
};

type PrimaryReadResult =
	| { state: "first_use"; data: PrimaryLedgerData }
	| { state: "healthy"; data: PrimaryLedgerData }
	| { state: "corrupt"; error: string }
	| { state: "unreadable"; error: string };

const spendPath = () => path.join(studioHome(), "wavespeed-spend.json");
const recoverySpendPath = () => path.join(studioHome(), "wavespeed-spend-recovery.ndjson");

const unsavedReceiptsByHome = new Map<string, Map<string, WavespeedSpendReceipt>>();
const unsavedUnattributedByHome = new Map<string, Map<string, UnattributedWavespeedSpendReceipt>>();
const writeErrorsByHome = new Map<string, string>();

const roundUsd = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
const receiptKey = (account: string, job: string) => `${account}:${job}`;

function safeWavespeedAccountMark(): { account: string | null; lookupError?: string } {
	try {
		return { account: wavespeedAccountMark() };
	} catch (error) {
		return {
			account: null,
			lookupError: error instanceof Error ? error.message : "WaveSpeed account key lookup failed.",
		};
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePrimaryData(parsed: unknown): PrimaryLedgerData | null {
	if (!isPlainRecord(parsed)) return null;
	const total = parsed.total;
	if (typeof total !== "number" || !Number.isFinite(total) || total < 0) return null;
	if (!isPlainRecord(parsed.byTask)) return null;
	const byTask: Record<string, number> = {};
	for (const [task, amount] of Object.entries(parsed.byTask)) {
		if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null;
		byTask[task] = amount;
	}
	const jobs: Record<string, number> = {};
	if (parsed.jobs !== undefined) {
		if (!isPlainRecord(parsed.jobs)) return null;
		for (const [jobId, amount] of Object.entries(parsed.jobs)) {
			if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null;
			jobs[jobId] = amount;
		}
	}
	const receipts: Record<string, WavespeedSpendReceipt> = {};
	if (parsed.receipts !== undefined) {
		if (!isPlainRecord(parsed.receipts)) return null;
		for (const [key, item] of Object.entries(parsed.receipts)) {
			if (!isPlainRecord(item)) return null;
			if (
				typeof item.account !== "string" || !item.account ||
				typeof item.job !== "string" || !item.job ||
				typeof item.task !== "string" || !item.task ||
				typeof item.usd !== "number" || !Number.isFinite(item.usd) || item.usd <= 0
			) {
				return null;
			}
			const at = typeof item.at === "number" && Number.isFinite(item.at) ? item.at : 0;
			receipts[key] = { account: item.account, job: item.job, task: item.task, usd: item.usd, at };
		}
	}
	return { version: 2, total: roundUsd(total), byTask, jobs, receipts };
}

function readPrimarySpendFile(file: string): PrimaryReadResult {
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf8");
	} catch (error) {
		const code = (error as NodeJS.ErrnoException | null)?.code;
		if (code === "ENOENT") {
			return { state: "first_use", data: { version: 2, total: 0, byTask: {}, jobs: {}, receipts: {} } };
		}
		return { state: "unreadable", error: code ? `Read failed (${code})` : "Read failed" };
	}
	try {
		const parsed = JSON.parse(raw) as unknown;
		const normalized = normalizePrimaryData(parsed);
		if (!normalized) return { state: "corrupt", error: "Spend ledger has an invalid structure." };
		return { state: "healthy", data: normalized };
	} catch {
		return { state: "corrupt", error: "Spend ledger contains malformed JSON." };
	}
}

function readRecoveryQueue(file: string): {
	receipts: WavespeedSpendReceipt[];
	unattributed: UnattributedWavespeedSpendReceipt[];
	parseErrors: number;
	unreadable: boolean;
} {
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf8");
	} catch (error) {
		const code = (error as NodeJS.ErrnoException | null)?.code;
		if (code === "ENOENT") return { receipts: [], unattributed: [], parseErrors: 0, unreadable: false };
		return { receipts: [], unattributed: [], parseErrors: 0, unreadable: true };
	}
	const byKey = new Map<string, WavespeedSpendReceipt>();
	const unattributedByJob = new Map<string, UnattributedWavespeedSpendReceipt>();
	let parseErrors = 0;
	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			const item = JSON.parse(trimmed) as Record<string, unknown>;
			if (
				!isPlainRecord(item) ||
				typeof item.job !== "string" || !item.job ||
				typeof item.task !== "string" || !item.task ||
				typeof item.usd !== "number" || !Number.isFinite(item.usd) || item.usd <= 0
			) {
				parseErrors++;
				continue;
			}
			if (item.unattributed === true && item.account === null) {
				if (!unattributedByJob.has(item.job)) {
					unattributedByJob.set(item.job, {
						account: null,
						unattributed: true,
						job: item.job,
						task: item.task,
						usd: item.usd,
						at: typeof item.at === "number" && Number.isFinite(item.at) ? item.at : 0,
						reason: typeof item.reason === "string" && item.reason ? item.reason : "WaveSpeed account identity unavailable",
					});
				}
				continue;
			}
			if (typeof item.account !== "string" || !item.account) {
				parseErrors++;
				continue;
			}
			const key = receiptKey(item.account, item.job);
			if (!byKey.has(key)) {
				byKey.set(key, {
					account: item.account,
					job: item.job,
					task: item.task,
					usd: item.usd,
					at: typeof item.at === "number" && Number.isFinite(item.at) ? item.at : 0,
				});
			}
		} catch {
			parseErrors++;
		}
	}
	return {
		receipts: [...byKey.values()],
		unattributed: [...unattributedByJob.values()],
		parseErrors,
		unreadable: false,
	};
}

function recoveryQueueIssue(recovery: ReturnType<typeof readRecoveryQueue>): {
	health: "corrupt" | "unreadable";
	warning: string;
} | null {
	if (recovery.unreadable) {
		return {
			health: "unreadable",
			warning: "WaveSpeed spend recovery queue is unreadable. The file was preserved; the confirmed total is unknown until it can be read.",
		};
	}
	if (recovery.parseErrors) {
		return {
			health: "corrupt",
			warning: "WaveSpeed spend recovery queue contains damaged receipts. Original bytes were preserved; inspect and repair them before trusting the confirmed total.",
		};
	}
	return null;
}

function unsavedMap(home: string): Map<string, WavespeedSpendReceipt> {
	let map = unsavedReceiptsByHome.get(home);
	if (!map) {
		map = new Map<string, WavespeedSpendReceipt>();
		unsavedReceiptsByHome.set(home, map);
	}
	return map;
}

function unsavedUnattributedMap(home: string): Map<string, UnattributedWavespeedSpendReceipt> {
	let map = unsavedUnattributedByHome.get(home);
	if (!map) {
		map = new Map<string, UnattributedWavespeedSpendReceipt>();
		unsavedUnattributedByHome.set(home, map);
	}
	return map;
}

function hasRecordedReceipt(
	jobs: Record<string, number>,
	receipts: Record<string, WavespeedSpendReceipt>,
	account: string,
	job: string,
): boolean {
	const scoped = receiptKey(account, job);
	return Object.hasOwn(receipts, scoped) || Object.hasOwn(jobs, scoped) || Object.hasOwn(jobs, job);
}

function findRecordedAccountForJob(
	jobs: Record<string, number>,
	receipts: Record<string, WavespeedSpendReceipt>,
	job: string,
): string | null {
	for (const receipt of Object.values(receipts)) {
		if (receipt.job === job) return receipt.account;
	}
	if (Object.hasOwn(jobs, job)) return "";
	const suffix = `:${job}`;
	for (const key of Object.keys(jobs)) {
		if (key.endsWith(suffix) && key.length > suffix.length) {
			return key.slice(0, key.length - suffix.length);
		}
	}
	return null;
}

function mergeReceipts(base: PrimaryLedgerData, extras: WavespeedSpendReceipt[]): PrimaryLedgerData {
	const byTask: Record<string, number> = { ...base.byTask };
	const jobs: Record<string, number> = { ...base.jobs };
	const receipts: Record<string, WavespeedSpendReceipt> = { ...base.receipts };
	let total = base.total;
	for (const receipt of extras) {
		if (hasRecordedReceipt(jobs, receipts, receipt.account, receipt.job)) continue;
		const key = receiptKey(receipt.account, receipt.job);
		jobs[key] = receipt.usd;
		receipts[key] = receipt;
		byTask[receipt.task] = roundUsd((byTask[receipt.task] ?? 0) + receipt.usd);
		total = roundUsd(total + receipt.usd);
	}
	return { version: 2, total, byTask, jobs, receipts };
}

function writePrimaryAtomically(file: string, data: PrimaryLedgerData): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
	try {
		fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
		fs.renameSync(tmp, file);
	} catch (error) {
		try { fs.unlinkSync(tmp); } catch {}
		throw error;
	}
}

function appendRecoveryEntry(file: string, entry: WavespeedSpendReceipt | UnattributedWavespeedSpendReceipt): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	let separator = "";
	try {
		const raw = fs.readFileSync(file);
		// A failed append may have left a partial final receipt. Keep every original byte,
		// but start the next valid receipt on its own line so it can still be recovered.
		if (raw.length && raw[raw.length - 1] !== 0x0a) separator = "\n";
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	fs.appendFileSync(file, `${separator}${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
}

const UNATTRIBUTED_WARNING =
	"WaveSpeed spend history includes receipt(s) recorded without a confirmed account identity. Original records were preserved; reconcile before trusting the confirmed total.";

export function reconcileWavespeedSpend(): LocalSpend {
	const home = studioHome();
	const primaryFile = spendPath();
	const recoveryFile = recoverySpendPath();
	const primary = readPrimarySpendFile(primaryFile);
	const recovery = readRecoveryQueue(recoveryFile);
	const recoveryIssue = recoveryQueueIssue(recovery);
	const unsaved = [...(unsavedReceiptsByHome.get(home)?.values() ?? [])];
	const unsavedUnattributed = [...(unsavedUnattributedByHome.get(home)?.values() ?? [])];

	if (primary.state === "corrupt" || primary.state === "unreadable") {
		const known = mergeReceipts({ version: 2, total: 0, byTask: {}, jobs: {}, receipts: {} }, [...recovery.receipts, ...unsaved]);
		const unresolvedOnDisk = recovery.unattributed.filter(
			(item) => findRecordedAccountForJob(known.jobs, known.receipts, item.job) === null,
		);
		const unresolvedInMem = unsavedUnattributed.filter(
			(item) =>
				findRecordedAccountForJob(known.jobs, known.receipts, item.job) === null &&
				!unresolvedOnDisk.some((diskItem) => diskItem.job === item.job),
		);
		return {
			total: null,
			knownTotal: known.total,
			byTask: known.byTask,
			jobs: known.jobs,
			health: primary.state,
			needsReconciliation: true,
			warning: `WaveSpeed spend history is ${primary.state} (${primary.error}). Original file was preserved; new receipts are queued for reconciliation.`,
			pendingRecoveryCount: recovery.receipts.length + unresolvedOnDisk.length,
			unsavedReceiptCount: unsaved.length + unresolvedInMem.length,
		};
	}

	const pending = recovery.receipts.filter((receipt) =>
		!hasRecordedReceipt(primary.data.jobs, primary.data.receipts, receipt.account, receipt.job),
	);
	const merged = mergeReceipts(primary.data, [...pending, ...unsaved]);
	const unresolvedOnDisk = recovery.unattributed.filter(
		(item) => findRecordedAccountForJob(merged.jobs, merged.receipts, item.job) === null,
	);
	let unresolvedInMem = unsavedUnattributed.filter(
		(item) =>
			findRecordedAccountForJob(merged.jobs, merged.receipts, item.job) === null &&
			!unresolvedOnDisk.some((diskItem) => diskItem.job === item.job),
	);

	// Drop in-memory unattributed entries that are now recorded in primary.
	const inMemUnattrMap = unsavedUnattributedByHome.get(home);
	if (inMemUnattrMap) {
		for (const item of unsavedUnattributed) {
			if (findRecordedAccountForJob(merged.jobs, merged.receipts, item.job) !== null) {
				inMemUnattrMap.delete(item.job);
			}
		}
		if (inMemUnattrMap.size === 0) unsavedUnattributedByHome.delete(home);
	}

	let health: SpendLedgerHealth = recoveryIssue?.health ?? primary.state;
	let warning = recoveryIssue?.warning;
	let pendingRecoveryCount = pending.length + unresolvedOnDisk.length;
	let unsavedReceiptCount = unsaved.length + unresolvedInMem.length;

	try {
		if (pending.length || unsaved.length) {
			// The durable receipt IDs make replay safe if the process stops after this write,
			// before cleanup. Never discard unknown journal bytes merely because valid rows merged.
			writePrimaryAtomically(primaryFile, merged);
			unsavedReceiptsByHome.delete(home);
			writeErrorsByHome.delete(home);
			pendingRecoveryCount = unresolvedOnDisk.length;
			unsavedReceiptCount = unresolvedInMem.length;
			health = recoveryIssue?.health ?? "healthy";
		}
		if (unresolvedInMem.length) {
			for (const entry of unresolvedInMem) {
				appendRecoveryEntry(recoveryFile, entry);
				unresolvedOnDisk.push(entry);
				unsavedUnattributedByHome.get(home)?.delete(entry.job);
			}
			if ((unsavedUnattributedByHome.get(home)?.size ?? 0) === 0) {
				unsavedUnattributedByHome.delete(home);
			}
			unresolvedInMem = [];
			pendingRecoveryCount = unresolvedOnDisk.length;
			unsavedReceiptCount = 0;
			writeErrorsByHome.delete(home);
		}
		if (!recoveryIssue && unresolvedOnDisk.length === 0 && (recovery.receipts.length || recovery.unattributed.length)) {
			fs.rmSync(recoveryFile, { force: true });
			writeErrorsByHome.delete(home);
		}
	} catch (error) {
		writeErrorsByHome.set(home, error instanceof Error ? error.message : "disk write failed");
	}

	const hasUnattributed = unresolvedOnDisk.length > 0 || unresolvedInMem.length > 0;
	if (hasUnattributed && !recoveryIssue) {
		health = "needs_reconciliation";
		warning = UNATTRIBUTED_WARNING;
	} else if (hasUnattributed && recoveryIssue) {
		warning = `${recoveryIssue.warning} ${UNATTRIBUTED_WARNING}`;
	}

	if (writeErrorsByHome.has(home)) {
		health = "write_failed";
		warning = warning
			? `${warning} Recent receipts could not be fully persisted to disk.`
			: "Recent WaveSpeed spend receipts could not be persisted to disk. Paid media remains available.";
	}
	return {
		total: recoveryIssue || hasUnattributed ? null : merged.total,
		knownTotal: merged.total,
		byTask: merged.byTask,
		jobs: merged.jobs,
		health,
		needsReconciliation: Boolean(recoveryIssue) || hasUnattributed || health === "write_failed",
		...(warning ? { warning } : {}),
		pendingRecoveryCount,
		unsavedReceiptCount,
	};
}

export function wavespeedSpent(): LocalSpend {
	return reconcileWavespeedSpend();
}

export function addWavespeedSpend(task: string, usd: number, job?: string, explicitAccount?: string): WavespeedSpendWriteResult {
	if (!job || !Number.isFinite(usd) || usd <= 0) {
		return { recorded: false, persisted: true, queued: false, health: "healthy" };
	}
	const home = studioHome();
	const primaryFile = spendPath();
	const recoveryFile = recoverySpendPath();
	const primary = readPrimarySpendFile(primaryFile);
	const recovery = readRecoveryQueue(recoveryFile);
	const recoveryIssue = recoveryQueueIssue(recovery);
	const unsaved = unsavedMap(home);
	const unsavedUnattributed = unsavedUnattributedMap(home);

	const pinnedAccount = typeof explicitAccount === "string" ? explicitAccount.trim() : "";
	let account: string | null = pinnedAccount || null;
	let lookupError: string | undefined;

	if (!account) {
		// Without an explicit submission account, never double-count an already-recorded provider job
		// if the active API key was rotated, cleared, or failed to load.
		const existingPrimary = primary.state === "healthy" || primary.state === "first_use"
			? findRecordedAccountForJob(primary.data.jobs, primary.data.receipts, job)
			: null;
		const existingRecovery = recovery.receipts.find((item) => item.job === job)?.account ?? null;
		const existingUnsaved = [...unsaved.values()].find((item) => item.job === job)?.account ?? null;
		if (existingPrimary !== null || existingRecovery !== null || existingUnsaved !== null) {
			const alreadyQueued = existingRecovery !== null || existingUnsaved !== null;
			const unresolvedUnattributed = primary.state === "healthy" || primary.state === "first_use"
				? recovery.unattributed.some((item) => findRecordedAccountForJob(primary.data.jobs, primary.data.receipts, item.job) === null) ||
					[...unsavedUnattributed.values()].some((item) => findRecordedAccountForJob(primary.data.jobs, primary.data.receipts, item.job) === null)
				: false;
			const health: SpendLedgerHealth = primary.state === "corrupt" || primary.state === "unreadable"
				? primary.state
				: recoveryIssue?.health ?? (unresolvedUnattributed ? "needs_reconciliation" : primary.state);
			const warning = primary.state === "corrupt" || primary.state === "unreadable"
				? "WaveSpeed spend history is unreadable; receipt is already queued for reconciliation."
				: recoveryIssue?.warning ?? (unresolvedUnattributed ? UNATTRIBUTED_WARNING : undefined);
			return {
				recorded: false,
				persisted: existingUnsaved === null,
				queued: alreadyQueued,
				health,
				...(warning ? { warning } : {}),
			};
		}
		const resolved = safeWavespeedAccountMark();
		account = resolved.account;
		lookupError = resolved.lookupError;
	}

	if (!account) {
		// Never synthesize a "default" account when account identity is unknown.
		// Preserve an unattributed reconciliation entry durably so needsReconciliation stays visible.
		const alreadyQueuedUnattributed =
			unsavedUnattributed.has(job) ||
			recovery.unattributed.some((item) => item.job === job);
		const targetHealth: SpendLedgerHealth =
			primary.state === "corrupt" || primary.state === "unreadable"
				? primary.state
				: recoveryIssue?.health ?? "needs_reconciliation";
		if (alreadyQueuedUnattributed) {
			return {
				recorded: false,
				persisted: !unsavedUnattributed.has(job),
				queued: true,
				health: targetHealth,
				warning: UNATTRIBUTED_WARNING,
			};
		}
		const unattributedEntry: UnattributedWavespeedSpendReceipt = {
			account: null,
			unattributed: true,
			job,
			task,
			usd: roundUsd(usd),
			at: Date.now(),
			reason: lookupError ?? "WaveSpeed account identity unavailable",
		};
		try {
			appendRecoveryEntry(recoveryFile, unattributedEntry);
			return {
				recorded: false,
				persisted: true,
				queued: true,
				health: targetHealth,
				warning: UNATTRIBUTED_WARNING,
			};
		} catch (queueError) {
			unsavedUnattributed.set(job, unattributedEntry);
			writeErrorsByHome.set(home, queueError instanceof Error ? queueError.message : "write failed");
			return {
				recorded: false,
				persisted: false,
				queued: false,
				health: primary.state === "corrupt" || primary.state === "unreadable" ? primary.state : "write_failed",
				warning: `${UNATTRIBUTED_WARNING} The recovery queue could not be written.`,
			};
		}
	}

	const key = receiptKey(account, job);
	const receipt: WavespeedSpendReceipt = { account, job, task, usd: roundUsd(usd), at: Date.now() };
	const alreadyQueued =
		unsaved.has(key) ||
		recovery.receipts.some((item) => receiptKey(item.account, item.job) === key);

	if (primary.state === "corrupt" || primary.state === "unreadable") {
		// Never overwrite or discard an unreadable/corrupt primary spend file.
		if (alreadyQueued) {
			return {
				recorded: false,
				persisted: !unsaved.has(key),
				queued: true,
				health: primary.state,
				warning: "WaveSpeed spend history is unreadable; receipt is already queued for reconciliation.",
			};
		}
		try {
			appendRecoveryEntry(recoveryFile, receipt);
			unsavedUnattributed.delete(job);
			if (unsavedUnattributed.size === 0) unsavedUnattributedByHome.delete(home);
			return {
				recorded: true,
				persisted: true,
				queued: true,
				health: primary.state,
				warning: "WaveSpeed spend history is unreadable; new receipt was stored in the recovery queue.",
			};
		} catch (error) {
			unsaved.set(key, receipt);
			writeErrorsByHome.set(home, error instanceof Error ? error.message : "write failed");
			return {
				recorded: true,
				persisted: false,
				queued: false,
				health: primary.state,
				warning: "WaveSpeed spend history is unreadable and the recovery queue could not be written. Paid media remains available.",
			};
		}
	}

	if (hasRecordedReceipt(primary.data.jobs, primary.data.receipts, account, job) || alreadyQueued) {
		const unresolvedUnattributed =
			recovery.unattributed.some((item) => findRecordedAccountForJob(primary.data.jobs, primary.data.receipts, item.job) === null) ||
			[...unsavedUnattributed.values()].some((item) => findRecordedAccountForJob(primary.data.jobs, primary.data.receipts, item.job) === null);
		const health: SpendLedgerHealth = recoveryIssue?.health ?? (unresolvedUnattributed ? "needs_reconciliation" : primary.state);
		const warning = recoveryIssue?.warning ?? (unresolvedUnattributed ? UNATTRIBUTED_WARNING : undefined);
		return {
			recorded: false,
			persisted: !unsaved.has(key),
			queued: alreadyQueued,
			health,
			...(warning ? { warning } : {}),
		};
	}

	const merged = mergeReceipts(primary.data, [...recovery.receipts, ...unsaved.values(), receipt]);
	const remainingOnDiskUnattributed = recovery.unattributed.filter(
		(item) => findRecordedAccountForJob(merged.jobs, merged.receipts, item.job) === null,
	);
	const remainingInMemUnattributed = [...unsavedUnattributed.values()].filter(
		(item) => findRecordedAccountForJob(merged.jobs, merged.receipts, item.job) === null,
	);
	const hasUnattributed = remainingOnDiskUnattributed.length > 0 || remainingInMemUnattributed.length > 0;
	try {
		writePrimaryAtomically(primaryFile, merged);
		for (const item of [...unsavedUnattributed.values()]) {
			if (findRecordedAccountForJob(merged.jobs, merged.receipts, item.job) !== null) {
				unsavedUnattributed.delete(item.job);
			}
		}
		if (unsavedUnattributed.size === 0) unsavedUnattributedByHome.delete(home);
		if (!recoveryIssue && remainingOnDiskUnattributed.length === 0) {
			try { fs.rmSync(recoveryFile, { force: true }); } catch {}
		}
		unsavedReceiptsByHome.delete(home);
		writeErrorsByHome.delete(home);
		const health: SpendLedgerHealth = recoveryIssue?.health ?? (hasUnattributed ? "needs_reconciliation" : "healthy");
		const warning = recoveryIssue
			? (hasUnattributed ? `${recoveryIssue.warning} ${UNATTRIBUTED_WARNING}` : recoveryIssue.warning)
			: (hasUnattributed ? UNATTRIBUTED_WARNING : undefined);
		return {
			recorded: true,
			persisted: true,
			queued: false,
			health,
			...(warning ? { warning } : {}),
		};
	} catch (primaryError) {
		// Primary write failed (e.g. read-only directory or full disk). Fall back to durable recovery append queue.
		try {
			appendRecoveryEntry(recoveryFile, receipt);
			writeErrorsByHome.set(home, primaryError instanceof Error ? primaryError.message : "write failed");
			return {
				recorded: true,
				persisted: true,
				queued: true,
				health: "write_failed",
				warning: "Primary WaveSpeed spend ledger could not be updated; receipt saved to recovery queue.",
			};
		} catch (queueError) {
			// Keep the receipt visible in memory as unsaved without discarding paid media.
			unsaved.set(key, receipt);
			writeErrorsByHome.set(home, queueError instanceof Error ? queueError.message : "write failed");
			return {
				recorded: true,
				persisted: false,
				queued: false,
				health: "write_failed",
				warning: "WaveSpeed spend receipt could not be written to disk. Paid media remains available.",
			};
		}
	}
}
