// Browser AI image & AI video generation directly via WaveSpeed BYOK (/api/cloud/*).
import { apiOf, chosenModel, type FalModel, falModel, modelsFor, price, refsFee } from "@/fal/models";
import {
	endpointOf,
	inMode,
	isVideoMode,
	type Keys,
	lengthFromInput,
	videoCatalog,
	videoDefaults,
	videoDefaultsOf,
	videoInput,
	type VideoMode,
	type VideoModel,
	videoModel,
	videoModelsFor,
	type VideoOptions,
	videoPrice,
	videoProblem,
	videoRate,
} from "@/fal/video";
import { wsGenModel } from "@/wavespeed/gen-catalog";
import { wsDefaults, type WsField, wsFromGeneric, wsInput, wsLimits, wsListPrice, type WsValues } from "@/wavespeed/schema";
import type { Park } from "../lipsync/park";
import type { Provider, QueuedRequest } from "../lipsync/provider";
import { mayCarryKey } from "../lipsync/hosts";
import { isUploadedUrl, migrateModelId } from "../models";

export type Kind = "video" | "image" | "audio";

const KEYS: Keys = { backend: "wavespeed", modal: false, fal: false, wavespeed: true, kie: false, argo: false };

export interface WebModel {
	id: string;
	kind: Kind;
	title: string;
	maker: string;
	usd: number;
	limits: {
		max_prompt_characters: number;
		max_reference_images: number;
		supported_aspect_ratios: string[];
		supported_durations_seconds?: number[];
		supported_qualities?: string[];
	};
	fields?: WsField[];
	unit?: "second" | "run";
	note?: string;
	needsImage?: boolean;
	default?: boolean;
	api: "wavespeed";
	mode?: VideoMode;
	family?: string;
}

export interface GenerateInput {
	kind: Kind;
	prompt: string;
	model: string;
	aspect_ratio?: string;
	duration_seconds?: number;
	quality?: string;
	image_asset_ids?: string[];
	reference_asset_ids?: string[];
	video_asset_ids?: string[];
	audio_asset_ids?: string[];
	reference_count?: number;
	mode?: VideoMode;
	end_image_asset_ids?: string[];
	generate_audio?: boolean;
	seed?: number;
	negative_prompt?: string;
	character_orientation?: "image" | "video";
	keep_sound?: boolean;
	reference_video_duration_seconds?: number;
	reference_audio_duration_seconds?: number;
	/** Dynamic WaveSpeed schema values passed directly by PointView's WaveSpeed form. */
	values?: WsValues;
	media?: Record<string, string | string[]>;
}

export interface JobView {
	id: string;
	backend?: "wavespeed";
	canResume?: boolean;
	terminal?: boolean;
	kind: Kind;
	model: string;
	state: "queued" | "running" | "succeeded" | "failed";
	progress: number;
	cost: number;
	error: string | null;
	files: { path: string; name: string; kind: Kind }[];
}

export class GenerateError extends Error {}

const UNMATCHED = "The previous WaveSpeed job could not be matched. Nothing new was submitted.";
const UNCONFIRMED = "The previous WaveSpeed submission is unconfirmed. Check your WaveSpeed history before starting another generation.";

const IMAGE_SHAPES = ["9:16", "16:9", "1:1", "4:5", "3:4", "4:3"];
const VIDEO_SHAPES = ["9:16", "16:9", "1:1", "4:3", "3:4", "21:9"];

function view(m: FalModel): WebModel {
	const kind: Kind = m.task === "video" ? "video" : "image";
	const raw = wsGenModel(m.id, "wavespeed");
	const limits = raw ? wsLimits(raw) : null;
	const needsImage = raw?.fields.some((field) => field.media === "image" && field.required) ?? m.needsImage;
	return {
		id: m.id,
		kind,
		api: "wavespeed",
		title: m.title,
		maker: m.maker,
		usd: m.usd,
		needsImage,
		...(raw?.fields ? { fields: raw.fields } : {}),
		...(raw?.unit ? { unit: raw.unit } : {}),
		...(m.note ? { note: m.note } : {}),
		limits: {
			max_prompt_characters: limits?.max_prompt_characters ?? (kind === "video" ? 2000 : 4000),
			max_reference_images: limits?.max_reference_images ?? 0,
			supported_aspect_ratios: limits?.supported_aspect_ratios ?? (kind === "video" ? VIDEO_SHAPES : IMAGE_SHAPES),
			...(kind === "video" ? { supported_durations_seconds: limits?.supported_durations_seconds ?? [], supported_qualities: limits?.supported_qualities ?? [] } : {}),
		},
	};
}

function videoView(m: VideoModel): WebModel {
	const raw = wsGenModel(m.id, "wavespeed");
	const shapes = (m.aspects ?? []).filter((a) => a !== "auto" && a !== "adaptive");
	return {
		id: m.id,
		kind: "video",
		api: "wavespeed",
		title: m.title,
		maker: m.maker,
		usd: videoRate(m, videoDefaults(m)),
		mode: m.mode,
		family: m.family,
		...(raw?.fields ? { fields: raw.fields } : {}),
		...(raw?.unit ? { unit: raw.unit } : {}),
		...(m.note ? { note: m.note } : {}),
		limits: {
			max_prompt_characters: m.maxPrompt ?? 2000,
			max_reference_images: m.mode === "reference" ? (m.maxImages ?? 1) : inMode(m, "image") ? 1 : 0,
			supported_aspect_ratios: shapes,
			supported_durations_seconds: m.durations ?? [],
			supported_qualities: m.resolutions ?? [],
		},
	};
}

export function models(kind: Kind, mode?: string): { models: WebModel[] } {
	if (kind === "audio") return { models: [] };
	if (kind === "video") {
		const all = videoCatalog(KEYS);
		const defaults = videoDefaultsOf(KEYS);
		const list = mode === "all" ? all : isVideoMode(mode) ? all.filter((m) => m.mode === mode) : all.filter((m) => m.mode === "text");
		const cheapest = (v: WebModel) => (v.usd > 0 ? v.usd : Number.POSITIVE_INFINITY);
		return { models: list.map((m) => ({ ...videoView(m), default: m.id === defaults[m.mode] })).sort((a, b) => cheapest(a) - cheapest(b)) };
	}
	const first = chosenModel("image", undefined, KEYS).id;
	return { models: modelsFor("image", KEYS).map((m) => ({ ...view(m), default: m.id === first })) };
}

export function resolveVideoModel(id: string, mode: VideoMode): { id: string; note?: string } | { error: string } {
	const list = videoModelsFor(mode, KEYS);
	const ids = () => list.slice(0, 24).map((m) => m.id).join(", ");
	const migrated = migrateModelId(id, "video");
	const named = migrated
		? videoModel(migrated) ??
			videoCatalog(KEYS).find((m) => endpointOf(m) === migrated && m.mode === mode) ??
			videoCatalog(KEYS).find((m) => endpointOf(m) === migrated)
		: undefined;
	if (!named) return { error: `Unknown WaveSpeed video model «${id}». Models for ${mode}: ${ids()}` };
	const own = inMode(named, mode);
	if (!own) return { error: `${named.title} [${named.id}] has no ${mode} mode. Models for ${mode}: ${ids()}` };
	if (!list.some((m) => m.id === own.id)) return { error: `${own.title} [${own.id}] is not available for ${mode}.` };
	return own.id === named.id ? { id: own.id } : { id: own.id, note: `${named.id} → ${own.id}` };
}

const first = (ids?: string[]) => (ids?.length ? ids[0] : undefined);
const pictures = (g: GenerateInput) => [...new Set([...(g.image_asset_ids ?? []), ...(g.reference_asset_ids ?? [])])];
const pictureCount = (g: GenerateInput) => pictures(g).length || Math.max(0, Math.round(Number(g.reference_count) || 0));

function imageModel(g: GenerateInput): FalModel {
	const migrated = migrateModelId(g.model, "image");
	const m = migrated ? falModel(migrated) : undefined;
	if (!m || m.task !== "image" || apiOf(m) !== "wavespeed") {
		throw new GenerateError(`Pick a WaveSpeed image model from the list («${g.model}» is not available).`);
	}
	return m;
}

export interface EngineDeps {
	provider: Provider;
	park: Park;
	hasKey: () => boolean;
	connection?: Provider["statusConnection"];
	seconds?: (blob: Blob) => Promise<number | undefined>;
	pollMs?: number;
	now?: () => number;
}

interface Ref {
	kind: Kind;
	seconds?: number;
	url?: string;
}

interface Kept {
	view: JobView;
	req?: QueuedRequest;
	endpoint?: string;
	input?: Record<string, unknown>;
	task: "image" | "video";
	prompt: string;
	expect: number;
	at: number;
}

const FACT = (id: string) => `gen:${id}`;
const REF = (id: string) => `gen-ref:${id}`;
const rand = () => Math.random().toString(36).slice(2, 8);

export function resultName(prompt: string, title: string, index: number, ext: string): string {
	const words = prompt.trim().split(/\s+/).slice(0, 6).join(" ").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 48);
	return `${words || "AI"} — ${title}${index ? ` ${index + 1}` : ""}.${ext}`;
}

export function createGenerator(d: EngineDeps) {
	const now = d.now ?? (() => Date.now());
	const pollMs = d.pollMs ?? 1500;
	const refs = new Map<string, Ref>();
	const live = new Map<string, { kept: Kept; abort: AbortController }>();
	const resuming = new Map<string, Promise<void>>();

	async function refOf(id: string): Promise<Ref | undefined> {
		const hit = refs.get(id);
		if (hit) return hit;
		const stored = await d.park.getFact<Ref>(REF(id));
		if (stored) refs.set(id, { kind: stored.kind, seconds: stored.seconds, ...(isUploadedUrl(stored.url) ? { url: stored.url } : {}) });
		return refs.get(id);
	}

	async function videoRequest(g: GenerateInput): Promise<{ model: VideoModel; options: VideoOptions; have: { image: boolean; end: boolean; images: number; video: boolean; audio: boolean } }> {
		const migrated = migrateModelId(g.model, "video");
		const picked = migrated ? videoModel(migrated) : undefined;
		if (!picked || apiOf(picked) !== "wavespeed") {
			throw new GenerateError(`Pick a WaveSpeed video model from the list («${g.model}» is not available).`);
		}
		const given = g.reference_asset_ids ?? [];
		const mode: VideoMode = isVideoMode(g.mode) ? g.mode : picked.mode === "text" && g.image_asset_ids?.length ? "image" : picked.mode;
		const model = inMode(picked, mode) ?? picked;
		const video = first(g.video_asset_ids);
		const audio = first(g.audio_asset_ids);
		const known = async (id: string | undefined) => (id ? (await refOf(id))?.seconds : undefined);
		const inputSeconds = lengthFromInput(model.mode)
			? model.mode === "avatar"
				? (await known(audio)) ?? g.reference_audio_duration_seconds
				: (await known(video)) ?? g.reference_video_duration_seconds
			: undefined;
		const options: VideoOptions = {
			prompt: g.prompt,
			duration: g.duration_seconds,
			aspect: g.aspect_ratio,
			resolution: g.quality,
			audio: g.generate_audio,
			seed: g.seed,
			negative: g.negative_prompt,
			orientation: g.character_orientation,
			keepSound: g.keep_sound,
			inputSeconds: inputSeconds !== undefined && Number.isFinite(Number(inputSeconds)) ? Number(inputSeconds) : undefined,
			images: model.mode === "reference" ? given.length || Math.max(0, Math.round(Number(g.reference_count) || 0)) : undefined,
		};
		const count = g.image_asset_ids?.length || (model.mode === "image" || model.mode === "frames" ? Math.min(1, Math.max(0, Math.round(Number(g.reference_count) || 0))) : 0);
		const have = {
			image: count > 0 || Boolean(g.media && Object.keys(g.media).length > 0),
			end: !!g.end_image_asset_ids?.length,
			images: options.images ?? 0,
			video: !!video || g.reference_video_duration_seconds !== undefined,
			audio: !!audio || g.reference_audio_duration_seconds !== undefined,
		};
		return { model, options: { ...videoDefaults(model), ...Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) }, have };
	}

	async function check(g: GenerateInput): Promise<void> {
		if (g.kind === "audio") throw new GenerateError("Use Voice-over for speech generation.");
		// If PointView supplied structured WaveSpeed schema values, validate directly against the WaveSpeed model.
		const rawSchema = wsGenModel(g.model, "wavespeed");
		if (rawSchema && (g.values || g.media)) {
			const needsPrompt = rawSchema.fields.some((f) => f.role === "prompt" && f.required);
			const promptText = String(g.values?.prompt ?? g.prompt ?? "").trim();
			if (needsPrompt && !promptText) throw new GenerateError("Describe what to generate.");
			return;
		}
		if (g.kind === "video") {
			const { model, options, have } = await videoRequest(g);
			const problem = videoProblem(model, options, have);
			if (problem) throw new GenerateError(problem.text.replace(/\{(\w+)\}/g, (all, k: string) => String(problem.vars?.[k] ?? all)));
			return;
		}
		if (!g.prompt?.trim()) throw new GenerateError("Describe what to generate.");
		const m = imageModel(g);
		const v = view(m);
		if (g.prompt.length > v.limits.max_prompt_characters) {
			throw new GenerateError(`The description is too long for ${m.title}: ${g.prompt.length} characters, ${v.limits.max_prompt_characters} at most.`);
		}
		const given = pictureCount(g);
		if (given > v.limits.max_reference_images) {
			throw new GenerateError(
				v.limits.max_reference_images === 0
					? `${m.title} doesn't take reference pictures. Remove them or pick another model.`
					: `${m.title} takes ${v.limits.max_reference_images} reference pictures at most.`,
			);
		}
		if (m.needsImage && !given) throw new GenerateError(`${m.title} edits a picture: pick a reference picture first.`);
	}

	async function estimate(g: GenerateInput): Promise<{ cost: number }> {
		await check(g);
		const rawSchema = wsGenModel(g.model, "wavespeed");
		if (rawSchema && (g.values || g.media)) {
			const merged = { ...wsDefaults(rawSchema), ...(g.values ?? {}), ...(g.prompt ? { prompt: g.prompt } : {}) };
			return { cost: Math.round(wsListPrice(rawSchema, merged) * 1e6) / 1e6 };
		}
		if (g.kind === "video") {
			const { model, options } = await videoRequest(g);
			return { cost: videoPrice(model, options) };
		}
		const m = imageModel(g);
		return { cost: Math.round((price(m, 1) + refsFee(m, pictureCount(g))) * 1e6) / 1e6 };
	}

	async function linkOf(id: string, signal?: AbortSignal): Promise<string | undefined> {
		if (/^https:\/\//i.test(id)) return id;
		const ref = await refOf(id);
		if (!ref) return undefined;
		if (ref.url) return ref.url;
		const file = await d.park.getFile(id);
		if (!file) return undefined;
		ref.url = await d.provider.upload(file.blob, file.name, signal);
		await d.park.putFact(REF(id), ref);
		return ref.url;
	}

	async function buildRequest(g: GenerateInput, signal?: AbortSignal): Promise<{ endpoint: string; input: Record<string, unknown>; title: string; task: "image" | "video"; expect: number }> {
		const url = async (id: string | undefined, what: string) => {
			if (!id) return undefined;
			const link = await linkOf(id, signal);
			if (!link) throw new GenerateError(`The ${what} is no longer available. Pick it again.`);
			return link;
		};
		// Direct WaveSpeed schema submission (when PointView provides schema fields/media map)
		const rawSchema = wsGenModel(g.model, "wavespeed");
		if (rawSchema && (g.values || g.media)) {
			const resolvedMedia: Record<string, string[]> = {};
			for (const [k, v] of Object.entries(g.media ?? {})) {
				if (Array.isArray(v)) {
					resolvedMedia[k] = (await Promise.all(v.map((id) => url(id, "reference")))).filter((u): u is string => !!u);
				} else if (typeof v === "string" && v) {
					const u = await url(v, "reference");
					if (u) resolvedMedia[k] = [u];
				}
			}
			const values: WsValues = { ...wsDefaults(rawSchema), ...(g.values ?? {}), ...(g.prompt ? { prompt: g.prompt } : {}) };
			return {
				endpoint: rawSchema.id,
				input: wsInput(rawSchema, values, resolvedMedia),
				title: rawSchema.title,
				task: rawSchema.kind === "video" ? "video" : "image",
				expect: rawSchema.kind === "video" ? 90 : 14,
			};
		}

		if (g.kind === "video") {
			const { model, options } = await videoRequest(g);
			const editPicture = model.mode === "edit" && !model.picture ? undefined : first(g.image_asset_ids);
			const urls = {
				image: await url(editPicture, "picture"),
				end: model.mode === "frames" ? await url(first(g.end_image_asset_ids), "last frame") : undefined,
				images: model.mode === "reference" ? ((await Promise.all((g.reference_asset_ids ?? []).map((id) => url(id, "reference picture")))) as string[]) : undefined,
				video: model.mode === "motion" || model.mode === "edit" || model.mode === "extend" ? await url(first(g.video_asset_ids), "clip") : undefined,
				audio: model.mode === "avatar" ? await url(first(g.audio_asset_ids), "sound") : undefined,
			};
			return {
				endpoint: endpointOf(model),
				input: videoInput(model, options, urls),
				title: model.title,
				task: "video",
				expect: model.mode === "avatar" || model.mode === "motion" ? 180 : 90,
			};
		}
		const m = imageModel(g);
		const links = (await Promise.all(pictures(g).map((id) => linkOf(id, signal)))).filter((u): u is string => !!u);
		if (links.length < pictures(g).length) throw new GenerateError("A reference picture is no longer available. Pick it again.");
		const raw = wsGenModel(m.id, "wavespeed");
		if (!raw) throw new GenerateError(`The image model «${m.id}» is not in the WaveSpeed catalog.`);
		const generic = wsFromGeneric(raw, {
			prompt: g.prompt,
			aspect_ratio: g.aspect_ratio && IMAGE_SHAPES.includes(g.aspect_ratio) ? g.aspect_ratio : "9:16",
			seed: g.seed,
			negative_prompt: g.negative_prompt,
			image_asset_ids: links,
		});
		return { endpoint: raw.id, input: wsInput(raw, { ...wsDefaults(raw), ...generic.values }, generic.media), title: m.title, task: "image", expect: 14 };
	}

	const keep = (kept: Kept) => d.park.putFact(FACT(kept.view.id), kept);

	function follow(kept: Kept): void {
		const abort = new AbortController();
		live.set(kept.view.id, { kept, abort });
		const { view } = kept;
		void (async () => {
			try {
				const req = kept.req as QueuedRequest;
				const started = now();
				for (;;) {
					if (abort.signal.aborted) throw new DOMException("Cancelled", "AbortError");
					const status = await d.provider.status(req, abort.signal);
					if (status.state === "done") break;
					if (status.state === "failed") {
						view.terminal = true;
						throw new GenerateError(
							status.refused
								? "WaveSpeed's safety filter refused this request. Adjust the prompt or picture."
								: status.error || "WaveSpeed could not finish this job. Press Retry.",
						);
					}
					if (status.state === "stopped") {
						view.terminal = true;
						throw new GenerateError(`WaveSpeed stopped the job (${status.status}). Press Retry.`);
					}
					view.state = status.state === "queued" ? "queued" : "running";
					if (view.state === "running") {
						view.progress =
							status.state === "working" && typeof status.progress === "number"
								? Math.min(95, Math.round(status.progress * 100))
								: Math.min(95, Math.round(((now() - started) / 1000 / kept.expect) * 100));
					}
					await new Promise((r) => setTimeout(r, pollMs));
				}
				const answer = await d.provider.answer<{ urls?: string[]; video?: { url?: string }; images?: Array<{ url?: string }>; image?: { url?: string } }>(req, abort.signal);
				const urls = kept.task === "video" ? [answer.video?.url ?? answer.urls?.[0]] : [...(answer.images ?? []).map((x) => x.url), answer.image?.url, ...(answer.urls ?? [])];
				const uniqueUrls = [...new Set(urls.filter((u): u is string => Boolean(u)))];
				let index = 0;
				for (const url of uniqueUrls) {
					const blob = await d.provider.download(url, abort.signal, kept.task);
					const ext = (String(url).split("?")[0].match(/\.(mp4|mov|webm|png|jpe?g|webp)$/i)?.[1] ?? (kept.task === "video" ? "mp4" : "png")).toLowerCase();
					const name = resultName(kept.prompt, view.model, index, ext);
					await d.park.putFile({
						id: `${view.id}-${index}`,
						name,
						type: blob.type || (kept.task === "video" ? "video/mp4" : `image/${ext === "jpg" ? "jpeg" : ext}`),
						blob,
						at: now(),
					});
					const filePath = `${view.id}/${index}`;
					view.files = [...view.files.filter((file) => file.path !== filePath), { path: filePath, name, kind: view.kind }];
					index++;
				}
				if (!view.files.length) throw new GenerateError("WaveSpeed finished without returning a file. Press Retry.");
				view.state = "succeeded";
				view.progress = 100;
				view.canResume = false;
			} catch (error) {
				view.state = "failed";
				// A network/download error or Stop is not proof that the provider ended the order.
				view.canResume = !view.terminal;
				view.error =
					(error as Error)?.name === "AbortError"
						? "Cancelled"
						: error instanceof GenerateError
							? error.message
							: (error as Error)?.message || "The generation failed. Press Retry.";
			} finally {
				live.delete(view.id);
				await keep(kept).catch(() => {});
			}
		})();
	}

	/** An existing receipt is only followed on the service that accepted it. Never erase it to start over. */
	function checkedReceipt(kept: Kept): QueuedRequest {
		const req = kept.req;
		if (!req) throw new GenerateError(UNCONFIRMED);
		if (![req.statusUrl, req.responseUrl, req.cancelUrl].every(mayCarryKey)) throw new GenerateError(UNMATCHED);
		kept.view.backend = "wavespeed";
		return req;
	}

	async function acceptNew(kept: Kept): Promise<void> {
		if (!kept.endpoint || !kept.input) throw new GenerateError("This generation cannot be resumed. Start it again.");
		kept.req = await d.provider.submit(kept.endpoint, kept.input, undefined, { resumeKey: kept.view.id, output: kept.task });
		await keep(kept);
	}

	function resume(kept: Kept): Promise<void> {
		if (live.has(kept.view.id)) return Promise.resolve();
		const pending = resuming.get(kept.view.id);
		if (pending) return pending;
		const made = (async () => {
			try {
				checkedReceipt(kept);
				follow(kept);
			} catch (error) {
				kept.view.state = "failed";
				// The uncertainty is not a terminal provider result; keep the record for recovery.
				kept.view.canResume = true;
				kept.view.error = error instanceof GenerateError ? error.message : (error as Error)?.message || "The generation could not be resumed.";
				await keep(kept).catch(() => {});
			}
		})().finally(() => resuming.delete(kept.view.id));
		resuming.set(kept.view.id, made);
		return made;
	}

	return {
		status: async () => {
			if (d.connection) {
				const st = await d.connection();
				return {
					connected: st.connected,
					configured: st.connected,
					backend: "wavespeed" as const,
					name: "WaveSpeed",
					balance: st.balance,
					balances: { wavespeed: st.balance, kie: null },
					...(st.connected ? {} : { problem: "missing" as const, error: st.error }),
				};
			}
			const connected = d.hasKey();
			return connected
				? { connected: true as const, configured: true, backend: "wavespeed" as const, name: "WaveSpeed", balance: null, balances: { wavespeed: null, kie: null } }
				: { connected: false as const, configured: false, problem: "missing" as const, backend: "wavespeed" as const, name: "WaveSpeed", error: "Connect your WaveSpeed API key in Settings → Services." };
		},
		models,
		resolveVideoModel,
		estimate,

		async reference(blob: Blob, kind: Kind, name = "reference"): Promise<{ assetId: string; seconds?: number }> {
			const id = `ref-${now().toString(36)}-${rand()}`;
			const seconds = kind === "image" ? undefined : await d.seconds?.(blob).catch(() => undefined);
			await d.park.putFile({ id, name, type: blob.type || "application/octet-stream", blob, at: now() });
			const ref: Ref = { kind, ...(seconds ? { seconds } : {}) };
			refs.set(id, ref);
			await d.park.putFact(REF(id), ref);
			return { assetId: id, ...(seconds ? { seconds } : {}) };
		},

		async generate(g: GenerateInput): Promise<{ jobId: string; cost: number }> {
			if (!d.hasKey()) throw new GenerateError("Connect your WaveSpeed API key in Settings → Services.");
			const { cost } = await estimate(g);
			const request = await buildRequest(g);
			const id = `gen-${now().toString(36)}-${rand()}`;
			const kept: Kept = {
				view: { id, backend: "wavespeed", kind: g.kind, model: request.title, state: "queued", progress: 0, cost, error: null, files: [] },
				task: request.task,
				endpoint: request.endpoint,
				input: request.input,
				prompt: g.prompt ?? "",
				expect: request.expect,
				at: now(),
			};
			await keep(kept);
			try {
				await acceptNew(kept);
			} catch (error) {
				kept.view.state = "failed";
				kept.view.canResume = true;
				kept.view.error = (error as Error)?.message || "The generation could not be submitted.";
				await keep(kept).catch(() => {});
				throw error;
			}
			follow(kept);
			return { jobId: id, cost };
		},

		/** Retry an accepted job by its exact browser ID, never by the current model or input. */
		async retry(id: string) {
			const summary = (view: JobView) => ({
				jobId: id, cost: view.cost, ...(view.backend && { backend: view.backend }),
				same: { state: view.state === "queued" ? "running" as const : view.state },
			});
			await resuming.get(id);
			const running = live.get(id);
			if (running) return summary(running.kept.view);
			const kept = await d.park.getFact<Kept>(FACT(id));
			if (!kept) throw new GenerateError(UNMATCHED);
			if (kept.view.state === "succeeded") return summary(kept.view);
			checkedReceipt(kept);
			if (kept.view.terminal) throw new GenerateError("The previous job ended without a result. Check the price before starting it again.");
			if (!d.hasKey()) throw new GenerateError("Connect your WaveSpeed API key in Settings → Services.");
			// The existing receipt is the only thing the resume path can follow.
			kept.view.state = "queued";
			kept.view.error = null;
			await keep(kept);
			await resume(kept);
			return summary(kept.view);
		},

		async job(id: string): Promise<JobView | null> {
			const running = live.get(id);
			if (running) return running.kept.view;
			const kept = await d.park.getFact<Kept>(FACT(id));
			if (!kept) return null;
			if ((kept.view.state === "queued" || kept.view.state === "running") && d.hasKey()) {
				await resume(kept);
				return kept.view;
			}
			return kept.view;
		},

		async cancel(id: string): Promise<boolean> {
			const running = live.get(id);
			if (!running) return false;
			running.abort.abort();
			if (running.kept.req) await d.provider.cancel(running.kept.req).catch(() => {});
			return true;
		},

		async file(id: string, index: number): Promise<{ blob: Blob; name: string; type: string } | null> {
			const file = await d.park.getFile(`${id}-${index}`);
			return file ? { blob: file.blob, name: file.name, type: file.type } : null;
		},
	};
}

export type Generator = ReturnType<typeof createGenerator>;
