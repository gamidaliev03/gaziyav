// Settings → Services as one system (WISHES 101): the jobs that have a default (one picker each, app-wide in Settings and
// per project in Project settings) and the shapes the server answers with. Shared by the page and the server: no Node here.
import { platformOf } from "@/wavespeed/voice-platforms";

/** A job with a default. The model jobs are FalTask ids (settings.json falModels); the search jobs are registry abilities (services.json). */
export type JobId = "tts" | "clone" | "lipsync" | "image" | "video" | "llm" | "image-search" | "video-search" | "web-search";

export const MODEL_JOBS = ["tts", "clone", "lipsync", "image", "video", "llm"] as const;
export const SERVICE_JOBS = ["image-search", "video-search", "web-search"] as const;
export type ModelJob = (typeof MODEL_JOBS)[number];
export type ServiceJob = (typeof SERVICE_JOBS)[number];

/**
 * The rows, in their one order (WISHES 122). A row's first choice is the SERVICE (the service of its picked model: one
 * pick per job, no second store), then that service's model. A row with one option of one service is not shown.
 */
export const JOBS: Array<{ id: JobId; title: string }> = [
	{ id: "image", title: "Pictures" },
	{ id: "video", title: "Video" },
	{ id: "tts", title: "Voice" },
	{ id: "clone", title: "Voice clone" },
	{ id: "lipsync", title: "Lipsync" },
	{ id: "llm", title: "Text" },
	{ id: "image-search", title: "Picture search" },
	{ id: "video-search", title: "Video search" },
	{ id: "web-search", title: "Web search" },
];

export const isJob = (v: unknown): v is JobId => JOBS.some((j) => j.id === v);
export const isModelJob = (v: unknown): v is ModelJob => (MODEL_JOBS as readonly string[]).includes(String(v));
export const isServiceJob = (v: unknown): v is ServiceJob => (SERVICE_JOBS as readonly string[]).includes(String(v));

/** How an option is priced: the unit of priceLine() in fal/models.ts, or «run» (one result of a WaveSpeed generator). */
export interface JobPrice {
	usd: number;
	unit: "clip" | "second" | "5s" | "1k-chars" | "image" | "voice" | "minute" | "tokens" | "run";
	included?: number;
	extra?: number;
	/** A list price that depends on the request (WaveSpeed's generators): shown as «from». */
	from?: boolean;
	/** The own card's: the card's time at its hourly rate, shown as «≈». */
	approx?: boolean;
}

export interface JobOption {
	id: string;
	title: string;
	titleRu?: string;
	maker?: string;
	/** Where it runs: "wavespeed" | "kie" | "own" (an own card) | a search service id. */
	api?: string;
	/** The service whose key it needs (null: none). */
	needs: string | null;
	/** Its key is in (or it needs none). */
	usable: boolean;
	free?: boolean;
	price?: JobPrice | null;
}

/** A service that can do a job, as the row's first choice shows it. */
export interface JobService {
	/** "wavespeed" | "kie" | "own" | a search service id | a keyless way's own option id ("gaziyav", "free-media"…). */
	id: string;
	name: string;
	nameRu?: string;
	/** The key it needs (null: none). */
	needs: string | null;
	usable: boolean;
	/** The option it starts on for this job: its cheapest (null: nothing of it is listed — no key yet). */
	start: string | null;
}

export interface JobRow {
	id: JobId;
	title: string;
	/** The services that can do the job, in their order (WaveSpeed, kie.ai, own card; the searches in the registry's). */
	services: JobService[];
	/** Settings' service (the service of `app`). */
	service: string;
	/** The open project's service (null: it follows Settings). */
	projectService: string | null;
	/** WaveSpeed's balance is empty and the job's runs go to kie.ai now: the job's line says so. */
	moved?: "kie";
	options: JobOption[];
	/** Settings' pick (or the default the app starts on). */
	app: string;
	/** The open project's pick (null: it follows Settings). */
	project: string | null;
}

/** A project's picks: job → option id. A job that is absent follows Settings. Stored in the project (TProjectSettings.defaults). */
export type ProjectPicks = Partial<Record<JobId, string>>;

/** The picks as a project file holds them: only known jobs with a text value (the server also checks each option). */
export function cleanPicks(raw: unknown): ProjectPicks {
	if (!raw || typeof raw !== "object") return {};
	return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k, v]) => isJob(k) && typeof v === "string" && v.length > 0 && v.length < 300)) as ProjectPicks;
}

/** The name of the service whose key an option needs, as the rows say it. */
export const KEY_NAMES: Record<string, string> = { wavespeed: "WaveSpeed", kie: "kie.ai", vast: "Vast.ai", pexels: "Pexels", pixabay: "Pixabay", brave: "Brave Search", tavily: "Tavily", keenable: "Keenable" };

/** The generator services in their one order, and their names (a product's name stays; «Own card» is translated). */
export const GEN_SERVICES = ["wavespeed", "kie", "own"] as const;
export const SERVICE_NAMES: Record<string, string> = { wavespeed: "WaveSpeed", kie: "kie.ai", own: "Own card" };
/** The jobs the own card does: a service of its own, equal to the paid ones (WISHES 120 / 122). */
export const OWN_JOBS: readonly string[] = ["image", "video", "tts", "clone", "lipsync"];

/** The service an option belongs to: its API, or (a keyless way of its own: Wikipedia, Openverse…) itself. */
export const serviceOfOption = (o: Pick<JobOption, "id" | "api">): string => o.api ?? o.id;

/** The options of one service, in the row's order (cheapest first). */
export const optionsOfService = (options: JobOption[], service: string): JobOption[] => options.filter((o) => serviceOfOption(o) === service);

/** The service a row runs on now: the project's, else Settings'. */
export const rowService = (row: Pick<JobRow, "service" | "projectService">): string => row.projectService ?? row.service;

/** The option a service starts on in a row: the current pick when it is of that service already, else the service's start. */
export function startOfService(row: Pick<JobRow, "services" | "options">, service: string, current?: string | null): string | null {
	const now = current ? row.options.find((o) => o.id === current) : undefined;
	if (now && serviceOfOption(now) === service) return now.id;
	return row.services.find((s) => s.id === service)?.start ?? null;
}

/** The key an API needs ("own" = an own card on Vast.ai; compared as a string so it compiles whatever the AiApi union holds). */
export const keyOfApi = (api: string | undefined): string => (api === "kie" ? "kie" : String(api) === "own" ? "vast" : "wavespeed");

/** One row of «API keys» as the server reports it. */
export interface KeyRowState {
	id: string;
	name: string;
	keysUrl: string;
	key: boolean;
	hint: string | null;
	keyless?: boolean;
	/** The service reports a balance (WaveSpeed, kie.ai). */
	balance: boolean;
	spent?: number;
	/** Its account had no money left on the last paid job (ms). */
	emptySince?: number;
}

/** What a key check found, in a word the row shows. */
export type KeyState = "works" | "refused" | "empty" | "offline" | "nokey" | "busy";

/**
 * Voice clone has no pick of its own: an added voice speaks only on its own platform, so the clone is the voice model's
 * platform's. Picking a clone therefore picks the voice model: the current one when it is of that platform already, else
 * the cheapest of that platform (`voices` is cheapest first). null: nothing to change.
 */
export function voiceForClone(cloneId: string, currentVoice: string | undefined, voices: string[]): string | null {
	if (platformOf(currentVoice)?.clone?.endpoint === cloneId) return null;
	return voices.find((id) => platformOf(id)?.clone?.endpoint === cloneId) ?? null;
}

/** The clone that goes with a voice model ("" when its platform can't clone). */
export const cloneOfVoice = (voice: string | undefined): string => platformOf(voice)?.clone?.endpoint ?? "";
