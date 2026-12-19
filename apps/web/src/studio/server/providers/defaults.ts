// Settings → Services: search/stock keep their service pickers; generative jobs have model defaults only. Media models
// come from the single Modal catalog, while the separate text-agent model catalog keeps its existing storage and calls.
import { emptyView } from "@/ai/empty";
import { globalChoices, chooseModel, keysNow } from "@/fal/server";
import type { GenerationBackend } from "@/ai/generation-backend";
import { apiOf, chosenModel, FAL_DEFAULTS, type FalTask, modelsFor } from "@/fal/models";
import {
	cloneOfVoice,
	isModelJob,
	isServiceJob,
	JOBS,
	type JobId,
	type JobOption,
	type JobRow,
	type JobService,
	keyOfApi,
	type KeyRowState,
	type ModelJob,
	type ProjectPicks,
	serviceOfOption,
	voiceForClone,
} from "@/settings/jobs";
import { StudioError } from "../errors";
import { projectPicks } from "../project-scope";
import { HIDDEN_WITHOUT_KEY, optionsOf, SERVICES } from "./registry";
import { choose, keysView, readChoices, serviceKey, usable } from "./services";

const has = (needs: string | null) => !needs || !!serviceKey(needs);
const priced = (o: JobOption) => (o.price && o.price.usd > 0 ? o.price.usd : Number.POSITIVE_INFINITY);

/** Search/stock options retain their provider. Every generative media option comes from modelsFor()'s Modal catalog. */
export function jobOptions(job: JobId, backend?: GenerationBackend): JobOption[] {
	if (isServiceJob(job)) {
		return optionsOf(job)
			.filter((o) => o.wired && !(o.provider && HIDDEN_WITHOUT_KEY.has(o.provider) && !usable(o)))
			.map((o) => ({
				id: o.id,
				title: o.en,
				titleRu: o.ru,
				api: o.provider,
				needs: o.keys[0] ?? null,
				usable: usable(o),
				...(o.free ? { free: true } : {}),
				price: null,
			}));
	}
	const keys = keysNow();
	return modelsFor(job as FalTask, { ...keys, backend: backend ?? keys.backend })
		.map((m): JobOption => {
			const api = String(apiOf(m));
			const needs = api === "modal" ? null : keyOfApi(api);
			return {
				id: m.id,
				title: m.title,
				maker: m.maker,
				api,
				needs,
				usable: api === "modal" || has(needs),
				price: {
					usd: m.usd,
					unit: m.unit,
					...(m.included ? { included: m.included } : {}),
					...(m.extra ? { extra: m.extra } : {}),
				},
			};
		})
		.sort((a, b) => priced(a) - priced(b));
}

const isOption = (job: JobId, id: string | undefined) => !!id && jobOptions(job).some((o) => o.id === id);

function serviceStart(service: string, options: JobOption[]): string | null {
	const mine = options.filter((o) => serviceOfOption(o) === service);
	return (mine.find((o) => o.price && o.price.usd > 0) ?? mine[0])?.id ?? null;
}

/** One synthetic Modal service for media; real service choices remain only where search/stock has them. */
export function jobServices(_job: JobId, options: JobOption[] = jobOptions(_job)): JobService[] {
	const ids: string[] = [];
	for (const option of options) {
		const service = serviceOfOption(option);
		if (!ids.includes(service)) ids.push(service);
	}
	return ids.map((id) => {
		const first = options.find((option) => serviceOfOption(option) === id);
		const needs = first?.needs ?? null;
		const name = id === "modal" ? "Modal" : id === "wavespeed" ? "WaveSpeed" : (SERVICES.find((service) => service.id === id)?.name ?? first?.title ?? id);
		const nameRu = id === "modal" || SERVICES.some((service) => service.id === id) ? undefined : first?.titleRu;
		return { id, name, ...(nameRu ? { nameRu } : {}), needs, usable: first ? first.usable : has(needs), start: serviceStart(id, options) };
	});
}

function startOf(job: ModelJob, options: JobOption[]): string {
	if (job === "image" || job === "video") {
		return options.some((option) => option.id === FAL_DEFAULTS[job]) ? FAL_DEFAULTS[job] : (options[0]?.id ?? "");
	}
	return chosenModel(job, globalChoices(), keysNow()).id;
}

/** Settings' pick of a job (or what the app starts on). */
export function appPick(job: JobId): string {
	const options = jobOptions(job);
	if (isServiceJob(job)) return readChoices()[job] ?? "gaziyav";
	if (job === "clone") return cloneOfVoice(appPick("tts")) || (options[0]?.id ?? "");
	const saved = (globalChoices() as Record<string, string | undefined>)[job];
	return saved && options.some((option) => option.id === saved) ? saved : startOf(job as ModelJob, options);
}

/** The open project's pick of a job (null: it follows Settings). */
export function projectPick(job: JobId, picks: ProjectPicks = projectPicks()): string | null {
	if (job === "clone") return picks.tts && isOption("tts", picks.tts) ? cloneOfVoice(picks.tts) || null : null;
	const id = picks[job];
	return id && isOption(job, id) ? id : null;
}

/** What a picture or video form starts on: the project's pick, else Settings', else the app's own default. */
export function genDefault(kind: "image" | "video", backend?: GenerationBackend): string | undefined {
	const offered = (id: string | undefined) => !!id && jobOptions(kind, backend).some((option) => option.id === id);
	const project = projectPicks()[kind];
	if (offered(project)) return project;
	const saved = (globalChoices() as Record<string, string | undefined>)[kind];
	if (offered(saved)) return saved;
	// The app's own default (the one Settings → Services shows): without it the list starts on its cheapest model, and
	// for pictures that is the one that needs a reference picture — a plain picture would come up blocked.
	const fallback = FAL_DEFAULTS[kind];
	return offered(fallback) ? fallback : undefined;
}

const serviceOfId = (options: JobOption[], id: string | null | undefined): string => {
	const option = id ? options.find((candidate) => candidate.id === id) : undefined;
	return option ? serviceOfOption(option) : "";
};

/** Compatibility for model lists and Claude's status: media always resolves to Modal, never a paid-provider fallback. */
export function jobService(job: JobId): string {
	const options = jobOptions(job);
	return serviceOfId(options, projectPick(job)) || serviceOfId(options, appPick(job)) || (isModelJob(job) ? keysNow().backend ?? "wavespeed" : "gaziyav");
}

/** Rows with an actual choice. A one-model job needs no row, but its default still resolves through appPick(). */
export function jobRows(): JobRow[] {
	const picks = projectPicks();
	return JOBS.map((j): JobRow => {
		const options = jobOptions(j.id);
		const app = appPick(j.id);
		const project = projectPick(j.id, picks);
		const service = serviceOfId(options, app) || (jobServices(j.id, options)[0]?.id ?? "");
		const projectService = project ? serviceOfId(options, project) || null : null;
		return {
			id: j.id,
			title: j.title,
			services: jobServices(j.id, options),
			service,
			projectService,
			options,
			app,
			project,
		};
	}).filter((row) => row.options.length > 1 || row.services.length > 1);
}

/** Changes Settings' default of a job (a project's picks are kept in the project). */
export function setDefault(job: unknown, option: unknown) {
	const id = String(option ?? "");
	if (!(isModelJob(job) || isServiceJob(job)) || !isOption(job, id)) throw new StudioError("This model isn't offered for that.");
	if (isServiceJob(job)) return choose(job, id);
	if (job === "clone") {
		const voice = voiceForClone(
			id,
			appPick("tts"),
			jobOptions("tts").map((option) => option.id),
		);
		if (voice) chooseModel("tts", voice);
		return;
	}
	chooseModel(job, id);
}

/** A project's picks as the page sent them, keeping only real options of real jobs. */
export function validPicks(raw: unknown): ProjectPicks {
	const out: ProjectPicks = {};
	if (!raw || typeof raw !== "object") return out;
	for (const [job, id] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof id !== "string" || !(isModelJob(job) || isServiceJob(job)) || job === "clone") continue;
		if (isOption(job, id) || (isModelJob(job) && jobOptions(job, "modal").concat(jobOptions(job, "wavespeed")).some((option) => option.id === id))) out[job] = id;
	}
	return out;
}

/** Search/stock keys only. Modal credentials and daily spend belong to its dedicated connection view. */
export function keyRows(): KeyRowState[] {
	const view = keysView();
	const empty = emptyView();
	return SERVICES.map((service) => ({
		id: service.id,
		name: service.name,
		keysUrl: service.keysUrl,
		key: !!view[service.id]?.key,
		hint: view[service.id]?.hint ?? null,
		...(service.keyless ? { keyless: true } : {}),
		...(empty[service.id] ? { emptySince: empty[service.id].since } : {}),
	}));
}
