import { explain, StudioError } from "@/studio/server/errors";
import { loadSettings, saveSettings } from "@/studio/server/settings";
import { projectModelPicks } from "@/studio/server/project-scope";
import { addModalSpend, cancelModalJob, checkModalConnection, fetchModalResult, hasModalKey, modalSpent, runModal, uploadToModal } from "@/modal/provider";
import { modalTokenPair } from "@/modal/connection";
import { chosenModel, cloneTts, falModel, type FalModel, type FalTask } from "./models";
import type { Keys } from "./video";
import { generationBackend } from "@/ai/backend-settings";
import { hasWavespeedKey, type SpendLedgerHealth, wavespeedHint, wavespeedSpent } from "@/wavespeed/server";

export function listenForKey() {}

/** Modal tokens are not credentials for the retired text router. */
export function falKey(): string | null {
	return null;
}

export function keyHint(): string | null {
	if (generationBackend() === "wavespeed") return wavespeedHint();
	const pair = modalTokenPair();
	return pair ? `…${pair.id.slice(-4)}` : null;
}

export const keysNow = (): Keys => ({ backend: generationBackend(), modal: hasModalKey(), fal: false, wavespeed: hasWavespeedKey(), kie: false, argo: false, own: false });

export function globalChoices(): Partial<Record<FalTask, string>> {
	return loadSettings().falModels as Partial<Record<FalTask, string>>;
}

export function modelChoices(): Partial<Record<FalTask, string>> {
	const backend = generationBackend();
	const project = Object.entries(projectModelPicks()).filter(([job, id]) => job === "llm" || falModel(id)?.api === backend);
	return { ...globalChoices(), ...Object.fromEntries(project) };
}
export const modelFor = (task: FalTask): FalModel => chosenModel(task, modelChoices(), keysNow());
export const chosenTts = (): FalModel => cloneTts(modelChoices(), keysNow());
export const chooseModel = (task: FalTask, id: string) => saveSettings({ falModels: { ...globalChoices(), [task]: id } });

export function spent(): {
	total: number;
	confirmedTotal?: number | null;
	knownTotal?: number;
	byTask: Record<string, number>;
	tokens?: number;
	health?: SpendLedgerHealth;
	needsReconciliation?: boolean;
	warning?: string;
	pendingRecoveryCount?: number;
	unsavedReceiptCount?: number;
} {
	if (generationBackend() === "wavespeed") {
		const ws = wavespeedSpent();
		return {
			...ws,
			// Never fabricate $0 on a read failure: NaN serializes to JSON null and stays distinct from 0.
			total: ws.total ?? Number.NaN,
			confirmedTotal: ws.total,
		};
	}
	return modalSpent();
}

export function addSpend(task: FalTask, usd: number, _tokens = 0) {
	addModalSpend(task, usd);
}

export function liveUnitPrice(m: FalModel): number {
	return m.usd;
}

export type RefusedField = string;
export const refusedWhat = (field: string) => /prompt|text/i.test(field) ? "the description" : /audio/i.test(field) ? "the sound" : /video/i.test(field) ? "the clip" : /image|frame|photo|picture/i.test(field) ? "the picture" : "the request";

export interface FalRequest {
	endpoint: string;
	requestId: string;
	statusUrl: string;
	responseUrl: string;
	cancelUrl: string;
	account?: string;
}

export interface RunOptions {
	signal?: AbortSignal;
	onStatus?: (text: string) => void;
	onProgress?: (progress: number) => void;
	expectSeconds?: number;
	timeoutSeconds?: number;
	onSubmitted?: (request: FalRequest) => void;
	resumeKey?: string;
	expectedAccount?: string;
	/** Keep concurrent cloud generations separated by their project and explicit take. */
	separateAttempt?: boolean;
	/** An accepted Modal job to follow with GET only, including after a restart. */
	resumeJobId?: string;
	/** Follow an existing WaveSpeed attempt. Never reserve or submit a new prediction. */
	resumeOnly?: boolean;
	/** An approved upper bound for a new Modal submission, in USD. */
	approvedMaxUsd?: number;
}

export async function cancel(request: FalRequest): Promise<void> {
	await cancelModalJob(request.requestId);
}

export async function runFal<T = Record<string, unknown>>(endpoint: string, input: Record<string, unknown>, options: RunOptions = {}): Promise<T> {
	const output = /tts|speech|voice/.test(endpoint) ? "audio" : /video|lipsync|sync/.test(endpoint) ? "video" : "image";
	return await runModal(endpoint, input, output, options) as T;
}

export const uploadFile = uploadToModal;
export const fetchResult = fetchModalResult;

export async function livePrices(): Promise<Record<string, { usd: number; unit: string }>> {
	return {};
}

/** Modal does not expose an account-balance value to the editor. */
export async function falBalance(): Promise<number | null> {
	return null;
}

export async function checkKey(): Promise<{ ok: true } | { ok: false; error: string }> {
	try {
		await checkModalConnection();
		return { ok: true };
	} catch (error) {
		return { ok: false, error: error instanceof StudioError ? error.message : explain(error) };
	}
}
