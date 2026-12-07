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
 * Generative rows choose a model only. Search/stock rows retain their service and model choices.
 * «Text» is not a row: the AI agent's model is chosen in its own settings (agent-providers.ts, one key per provider).
 * The old row offered WaveSpeed-shipped models with a «needs a WaveSpeed key» line for a service that no longer exists
 * — a dead default the owner saw in Settings.
 */
export const JOBS: Array<{ id: JobId; title: string }> = [
	{ id: "image", title: "Pictures" },
	{ id: "video", title: "Video" },
	{ id: "tts", title: "Voice" },
	{ id: "clone", title: "Voice clone" },
	{ id: "lipsync", title: "Lipsync" },
	{ id: "image-search", title: "Picture search" },
	{ id: "video-search", title: "Video search" },
	{ id: "web-search", title: "Web search" },
];

export const isJob = (v: unknown): v is JobId => JOBS.some((j) => j.id === v);
export const isModelJob = (v: unknown): v is ModelJob => (MODEL_JOBS as readonly string[]).includes(String(v));
export const isServiceJob = (v: unknown): v is ServiceJob => (SERVICE_JOBS as readonly string[]).includes(String(v));

/** How an option is priced: the unit of priceLine() in fal/models.ts, or «run» (one generated result). */
export interface JobPrice {
	usd: number;
	unit: "clip" | "second" | "5s" | "1k-chars" | "image" | "voice" | "minute" | "tokens" | "run";
	included?: number;
	extra?: number;
	/** A list price that depends on the request: shown as «from». */
	from?: boolean;
}

export interface JobOption {
	id: string;
	title: string;
	titleRu?: string;
	maker?: string;
	/** "modal" for media, the separate text-agent api for Text, or a search/stock service id. */
	api?: string;
	/** The service whose key it needs (null: none). */
	needs: string | null;
	/** Its key is in (or it needs none). */
	usable: boolean;
	free?: boolean;
	price?: JobPrice | null;
}

/** A search/stock service, or the single Modal service exposed to compatibility callers. */
export interface JobService {
	/** "modal", the text-agent api, a search service id, or a keyless option id ("gaziyav", "free-media"…). */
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
	/** Modal alone for media; the actual selectable services for search/stock. */
	services: JobService[];
	/** Settings' service (the service of `app`). */
	service: string;
	/** The open project's service (null: it follows Settings). */
	projectService: string | null;
	/** Legacy response field read by older Claude status code; Modal-only jobRows never emits it. */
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

/** Display names for the remaining search/stock keys and the separate text-agent credential. */
export const KEY_NAMES: Record<string, string> = { modal: "Modal", wavespeed: "WaveSpeed", pexels: "Pexels", pixabay: "Pixabay", brave: "Brave Search", tavily: "Tavily", keenable: "Keenable" };

/** Kept for Claude's status text; media has no alternative service names. */
export const SERVICE_NAMES: Record<string, string> = { modal: "Modal", wavespeed: "WaveSpeed" };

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

/** The credential name associated with an API; media defaults to the Modal connection rather than a legacy media key. */
export const keyOfApi = (api: string | undefined): string => api || "modal";

/** One row of «API keys» as the server reports it. */
export interface KeyRowState {
	id: string;
	name: string;
	keysUrl: string;
	key: boolean;
	hint: string | null;
	keyless?: boolean;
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
