// Settings → Services on the server, as two lists: «API keys» (keyRows) and «Defaults» (jobRows: one row per job whose
// first choice is the SERVICE — WaveSpeed / kie.ai / the own card, or a search service — and then the model that
// service starts on, cheapest first, each option with the key it needs; WISHES 101 / 122). A job's service is the
// service of its picked model: Settings' picks live where they always did (settings.json falModels for the models,
// services.json for the searches); a project's picks come from the page (project-scope.ts) and are merged over them by
// modelChoices(), chosen() and genDefault(). Every generator window lists only jobService()'s models.
import { emptySince, emptyView } from "@/ai/empty";
import { globalChoices, chooseModel, keysNow } from "@/fal/server";
import { apiOf, chosenModel, FAL_DEFAULTS, type FalTask, modelsFor } from "@/fal/models";
import { kieSpent } from "@/kie/server";
import { hasOwnKey, ownModels } from "@/owngpu/provider";
import {
	cloneOfVoice,
	GEN_SERVICES,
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
	OWN_JOBS,
	type ProjectPicks,
	SERVICE_NAMES,
	serviceOfOption,
	voiceForClone,
} from "@/settings/jobs";
import { wsModelsFor } from "@/wavespeed/gen-catalog";
import { wsRate } from "@/wavespeed/schema";
import { wavespeedSpent } from "@/wavespeed/server";
import { StudioError } from "../errors";
import { projectPicks } from "../project-scope";
import { HIDDEN_WITHOUT_KEY, optionsOf, SERVICES } from "./registry";
import { choose, keysView, readChoices, serviceKey, usable } from "./services";

/** WaveSpeed's starting generators (cloud/server.ts starts a form on the same ones). */
const START: Partial<Record<JobId, string[]>> = { image: ["bytedance/seedream-v5.5"], video: ["bytedance/seedance-2.0-mini/text-to-video"] };

/** The own card's key is the Vast.ai one, kept by the own card's host (and announced to the services' listener). */
const has = (needs: string | null) => !needs || !!serviceKey(needs) || (needs === "vast" && hasOwnKey());

const priced = (o: JobOption) => (o.price && o.price.usd > 0 ? o.price.usd : Number.POSITIVE_INFINITY);

/** Every option of a job, cheapest first (an option with no stated price last); the own card's priced «≈» by its time. */
export function jobOptions(job: JobId): JobOption[] {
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
	hasOwnKey(); // the own card's table rows (voice, clone, lipsync) are listed with its key: the read sets that
	const written: JobOption[] = modelsFor(job as FalTask).map((m) => {
		const api = String(apiOf(m));
		const needs = keyOfApi(api);
		return {
			id: m.id,
			title: m.title,
			maker: m.maker,
			api,
			needs,
			usable: has(needs),
			price: {
				usd: m.usd,
				unit: m.unit,
				...(m.included ? { included: m.included } : {}),
				...(m.extra ? { extra: m.extra } : {}),
				...(api === "own" ? { approx: true } : {}),
			},
		};
	});
	if (job !== "image" && job !== "video") return written;
	// the pictures and the video of WaveSpeed's own list (wavespeed/gen-catalog.ts), text-to-video for Video
	const ws: JobOption[] = wsModelsFor(job, job === "video" ? "text" : undefined).map((m) => ({
		id: m.id,
		title: m.title,
		maker: m.maker,
		api: "wavespeed",
		needs: "wavespeed",
		usable: has("wavespeed"),
		price: m.usd > 0 ? { usd: wsRate(m), unit: job === "image" ? ("image" as const) : ("second" as const), from: true } : null,
	}));
	// the own card's generators (owngpu/provider.ts ownModels: none without a Vast key), priced by the card's time
	const own: JobOption[] = ownModels(job, job === "video" ? "text" : undefined).map((m) => ({
		id: m.id,
		title: m.title,
		maker: m.maker,
		api: "own",
		needs: "vast",
		usable: has("vast"),
		price: m.usd > 0 ? { usd: m.usd, unit: m.unit, approx: true } : null,
	}));
	const seen = new Set<string>();
	return [...ws, ...written, ...own].filter((o) => !seen.has(o.id) && !!seen.add(o.id)).sort((a, b) => priced(a) - priced(b));
}

const isOption = (job: JobId, id: string | undefined) => !!id && jobOptions(job).some((o) => o.id === id);

/** The option a service starts on for a job: WaveSpeed's known good cheap generator, else the service's cheapest priced one. */
const OWN_FLAGSHIP: Partial<Record<string, string[]>> = {
	image: ["own/qwen-image-21", "own/h3-image", "own/flux3-klein-base"],
	video: ["own/minimax-h3-t2v", "own/minimax-h3-t2v-quick"],
	lipsync: ["own/infinitetalk"],
	tts: ["own/qwen3-tts"],
	// wish 164: Qwen3 TTS's voice from a sample (the Base model) is the own card's clone default; Fish Drama 3 is premium
	clone: ["own/qwen3-tts-clone"],
};

function serviceStart(job: JobId, service: string, options: JobOption[]): string | null {
	const mine = options.filter((o) => serviceOfOption(o) === service);
	if (service === "own") {
		const flag = (OWN_FLAGSHIP[job] ?? []).find((id) => mine.some((o) => o.id === id));
		if (flag) return flag;
	}
	if (service === "wavespeed" && START[job]) {
		const known = mine.find((o) => START[job]?.includes(o.id));
		if (known) return known.id;
	}
	return (mine.find((o) => o.price && o.price.usd > 0) ?? mine[0])?.id ?? null;
}

/** The services of a job in their one order: WaveSpeed, kie.ai, the own card (always named where it can do the job). */
export function jobServices(job: JobId, options: JobOption[] = jobOptions(job)): JobService[] {
	const ids: string[] = [];
	for (const o of options) {
		const s = serviceOfOption(o);
		if (!ids.includes(s)) ids.push(s);
	}
	if (OWN_JOBS.includes(job) && !ids.includes("own")) ids.push("own");
	if (isModelJob(job)) ids.sort((a, b) => GEN_SERVICES.indexOf(a as never) - GEN_SERVICES.indexOf(b as never));
	return ids.map((id) => {
		const first = options.find((o) => serviceOfOption(o) === id);
		const needs = id === "own" ? "vast" : (first?.needs ?? null);
		const name = SERVICE_NAMES[id] ?? SERVICES.find((s) => s.id === id)?.name ?? first?.title ?? id;
		const nameRu = SERVICE_NAMES[id] || SERVICES.some((s) => s.id === id) ? undefined : first?.titleRu;
		return { id, name, ...(nameRu ? { nameRu } : {}), needs, usable: first ? first.usable : has(needs), start: serviceStart(job, id, options) };
	});
}

/**
 * The model a job starts on when nothing was picked: the written default when its service has its key (or no service
 * has one), else the start of the first service in the order WaveSpeed, kie.ai, own card that has its key.
 */
function startOf(job: ModelJob, options: JobOption[]): string {
	const keys = keysNow();
	const fallback =
		job === "image" || job === "video"
			? (serviceStart(job, "wavespeed", options) ?? (options.some((o) => o.id === FAL_DEFAULTS[job]) ? FAL_DEFAULTS[job] : (options[0]?.id ?? "")))
			: chosenModel(job, globalChoices(), keys).id;
	const services = jobServices(job, options);
	const of = options.find((o) => o.id === fallback);
	if (!of || of.usable || !services.some((s) => s.usable && s.start)) return fallback;
	return services.find((s) => s.usable && s.start)?.start ?? fallback;
}

/** Settings' pick of a job (or what the app starts on). */
export function appPick(job: JobId): string {
	const options = jobOptions(job);
	if (isServiceJob(job)) return readChoices()[job] ?? "gaziyav";
	if (job === "clone") return cloneOfVoice(appPick("tts")) || (options[0]?.id ?? "");
	const saved = (globalChoices() as Record<string, string | undefined>)[job];
	return saved && options.some((o) => o.id === saved) ? saved : startOf(job as ModelJob, options);
}

/** The open project's pick of a job (null: it follows Settings). */
export function projectPick(job: JobId, picks: ProjectPicks = projectPicks()): string | null {
	if (job === "clone") return picks.tts && isOption("tts", picks.tts) ? cloneOfVoice(picks.tts) || null : null;
	const id = picks[job];
	return id && isOption(job, id) ? id : null;
}

/** What a picture or video form starts on (cloud/server.ts): the project's pick, else Settings'; undefined: no pick of either. */
export function genDefault(kind: "image" | "video"): string | undefined {
	const project = projectPick(kind);
	if (project) return project;
	const saved = (globalChoices() as Record<string, string | undefined>)[kind];
	return saved && isOption(kind, saved) ? saved : undefined;
}

/** The service of an option of a job ("" when it is not one). */
const serviceOfId = (options: JobOption[], id: string | null | undefined): string => {
	const o = id ? options.find((x) => x.id === id) : undefined;
	return o ? serviceOfOption(o) : "";
};

/**
 * The service a job runs on now: the open project's pick's, else Settings'. Every generator window lists only this
 * service's models (cloud/server.ts models(), the voice and lipsync lists), and Claude's tools name it.
 */
export function jobService(job: JobId): string {
	const options = jobOptions(job);
	return serviceOfId(options, projectPick(job)) || serviceOfId(options, appPick(job)) || (isModelJob(job) ? "wavespeed" : "gaziyav");
}

/** WaveSpeed's balance is empty and kie.ai has its key: a picture or video job of WaveSpeed goes to kie.ai (and says so). */
export const movesToKie = (job: JobId, service = jobService(job)): boolean =>
	(job === "image" || job === "video") && service === "wavespeed" && !!serviceKey("kie") && emptySince("wavespeed") !== null;

/** The rows of «Defaults»: only the jobs that have something to choose (a service, or a model of it). */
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
			...(movesToKie(j.id, projectService ?? service) ? { moved: "kie" as const } : {}),
			options,
			app,
			project,
		};
	}).filter((r) => r.options.length > 1 || r.services.length > 1);
}

/** Changes Settings' default of a job (the app-wide one; a project's picks are the page's, kept in the project). */
export function setDefault(job: unknown, option: unknown) {
	const id = String(option ?? "");
	if (!(isModelJob(job) || isServiceJob(job)) || !isOption(job, id)) throw new StudioError("This model isn't offered for that.");
	if (isServiceJob(job)) return choose(job, id);
	if (job === "clone") {
		const voice = voiceForClone(
			id,
			appPick("tts"),
			jobOptions("tts").map((o) => o.id),
		);
		if (voice) chooseModel("tts", voice);
		return;
	}
	chooseModel(job, id);
}

/** A project's picks as the page sent them, keeping only real options of real jobs (a clone pick becomes its voice model). */
export function validPicks(raw: unknown): ProjectPicks {
	const out: ProjectPicks = {};
	if (!raw || typeof raw !== "object") return out;
	for (const [job, id] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof id !== "string" || !(isModelJob(job) || isServiceJob(job)) || job === "clone") continue;
		if (isOption(job, id)) out[job] = id;
	}
	return out;
}

/** The rows of «API keys», in their order. */
export function keyRows(): KeyRowState[] {
	const view = keysView();
	const empty = emptyView();
	return SERVICES.map((s) => ({
		id: s.id,
		name: s.name,
		keysUrl: s.keysUrl,
		key: !!view[s.id]?.key,
		hint: view[s.id]?.hint ?? null,
		...(s.keyless ? { keyless: true } : {}),
		balance: s.id === "wavespeed" || s.id === "kie",
		...(s.id === "wavespeed" ? { spent: wavespeedSpent().total } : s.id === "kie" ? { spent: kieSpent().total } : {}),
		...(empty[s.id] ? { emptySince: empty[s.id].since } : {}),
	}));
}
