// Share → Post on the page: Late's key and accounts (connected once through each platform's own sign-in), the posts
// (the server keeps them and sends them through Late's API: no window, nothing to press on a site), the export that
// goes to them (made 9:16 for the posted file only), and the posts mirrored in the job center (header chip, Retry,
// Open, Cancel). Posts queued through the sites by older versions still finish in the Mac app's Share window.
import { type DiskExport, openDiskExport } from "@/export/disk";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Command } from "@/commands";
import type { EditorCore } from "@/core";
import { t, useLang } from "@/i18n";
import { trackClip } from "@/motion/client";
import { applyReframe, locate } from "@/motion/commands";
import { useMotionStore } from "@/motion/store";
import type { Tracker } from "@/motion/types";
import { captionCues } from "@/subtitles/export-file";
import { type Job, jobCenter } from "@/jobs/store";
import { appPrefs } from "@/settings/app-prefs";
import type { VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { captionFor, PLATFORM_LABEL, type Platform, type PostText } from "./caption";
import { cancelHandoffPosts as cancelHandoffPostsCore } from "./cancel-handoff";
import {
	artifactMediaRevision,
	isValidMediaRevision,
	KEY_REFUSED,
	type LateAccount,
	resolvePublishIntent,
	sha256Hex,
	type TikTokChoice,
	tiktokConsentDigest,
} from "./late";
import { postJob, scheduledTime } from "./post-job";
import { renderSpec, type RenderSpec } from "@/platforms/delivery";
import type { PlatformId } from "@/platforms/table";
import { postedDescription, tableIdOf } from "./smm/rules";
import type { ArtworkIntent, PostExtra, SmmEntry } from "./smm/types";
import type { Accounts, CancelAccountResult, LateView, Post, PublishIntent, StoreHealth } from "./types";

interface ShareState {
	accounts: Accounts | null;
	posts: Post[];
	/** Late's key (saved or not) and its connected accounts. */
	late: LateView | null;
	storageHealth?: StoreHealth;
	backupPosts?: Post[];
}

type ShareApp = {
	shareAccounts?: () => Promise<Accounts | null>;
	shareShow?: (postId: string) => Promise<boolean>;
	lateKey?: { set: (key: string) => Promise<{ ok: boolean; error?: string; detail?: string }>; clear: () => Promise<{ ok: boolean }> };
	lateConnect?: (authUrl: string) => Promise<{ ok: boolean; platform?: string; username?: string; error?: string; message?: string; closed?: boolean }>;
};
const shareApp = () => (typeof window === "undefined" ? undefined : (window as unknown as { studioApp?: ShareApp }).studioApp);
/** Late's connect window and key need the Mac app; the web build only shows the list. */
export const canUseLate = () => !!shareApp()?.lateConnect;
/** Posting goes through Late only: without a key that Late takes, the sheet's one step is pasting it (no site window). */
export const needsLateKey = (state: ShareState | null | undefined) => !state?.late?.key || state.late.error === KEY_REFUSED;

const HEADERS = { "X-Studio": "1" };

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response;
	try {
		res = await fetch(`/api/share/${path}`, { ...init, headers: { ...HEADERS, ...(init.headers as Record<string, string>) } });
	} catch {
		throw new Error(t("Gaziyav's local server is not responding. Restart Gaziyav."));
	}
	const data = (await res.json().catch(() => ({}))) as T & { error?: string; detail?: string };
	if (!res.ok || data.error) throw Object.assign(new Error(data.error ? t(data.error) : `Request failed (HTTP ${res.status})`), { detail: data.detail });
	return data;
}
const post = <T>(path: string, body: unknown) => call<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

interface Store {
	state: ShareState | null;
	error: string | null;
	refresh: (fresh?: boolean) => Promise<ShareState | null>;
	set: (state: ShareState) => void;
}

export const useShare = create<Store>()((set, get) => ({
	state: null,
	error: null,
	refresh: async (fresh = false) => {
		try {
			// (the site accounts of the old Share window: a main process that doesn't answer must not hold the state up)
			const accountsNow = Promise.race([shareApp()?.shareAccounts?.().catch(() => null) ?? Promise.resolve(null), new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
			const [{ posts, late, storageHealth, backupPosts }, accounts] = await Promise.all([
				call<{ posts: Post[]; late?: LateView; storageHealth?: StoreHealth; backupPosts?: Post[] }>(fresh ? "state?fresh=1" : "state", { signal: AbortSignal.timeout(30_000) }),
				accountsNow,
			]);
			const state: ShareState = { posts, accounts: accounts ?? get().state?.accounts ?? null, late: late ?? null, storageHealth, backupPosts };
			set({ state, error: null });
			mirror(posts);
			return state;
		} catch (error) {
			set({ error: (error as Error).message });
			return null;
		}
	},
	set: (state) => {
		set({ state, error: null });
		mirror(state.posts);
	},
}));

/** Strips TikTok preview/express consent before saving or restoring draft preferences (consent is never persisted in drafts). */
export function stripTikTokConsent(choice: TikTokChoice): TikTokChoice {
	return {
		privacyLevel: choice.privacyLevel,
		allowComment: !!choice.allowComment,
		allowDuet: !!choice.allowDuet,
		allowStitch: !!choice.allowStitch,
	};
}

/** What the sheet remembers: the platforms ticked last time and each project's text. */
export const usePostDraft = create<{
	platforms: Platform[];
	texts: Record<string, PostText>;
	/** Late's accounts ticked last time (null: never chosen — every connected one). */
	accounts: string[] | null;
	/** Legacy single TikTok choice (migrated per-account; never silently widened or copied across accounts). */
	tiktok: TikTokChoice | null;
	/** Per-account TikTok choices indexed strictly by account ID (consent is NEVER persisted). */
	tiktokByAccount: Record<string, TikTokChoice>;
	/** Explicit YouTube audience choice (null: not chosen yet; never silently defaulted). */
	youtubeMadeForKids: boolean | null;
	setPlatforms: (p: Platform[]) => void;
	setText: (projectId: string, text: PostText) => void;
	setAccounts: (ids: string[]) => void;
	setTiktok: (choice: TikTokChoice) => void;
	setTiktokFor: (accountId: string, choice: TikTokChoice) => void;
	setYoutubeMadeForKids: (madeForKids: boolean) => void;
}>()(
	persist(
		(set) => ({
			platforms: ["youtube", "instagram"],
			texts: {},
			accounts: null,
			tiktok: null,
			tiktokByAccount: {},
			youtubeMadeForKids: null,
			setPlatforms: (platforms) => set({ platforms }),
			setText: (projectId, text) => set((s) => ({ texts: { ...s.texts, [projectId]: text } })),
			setAccounts: (accounts) => set({ accounts }),
			setTiktok: (tiktok) => set({ tiktok: stripTikTokConsent(tiktok) }),
			setTiktokFor: (accountId, choice) =>
				set((s) => ({ tiktokByAccount: { ...s.tiktokByAccount, [accountId]: stripTikTokConsent(choice) } })),
			setYoutubeMadeForKids: (youtubeMadeForKids) => set({ youtubeMadeForKids }),
		}),
		{
			name: "gaziyav-post-draft",
			partialize: (s) => ({
				platforms: s.platforms,
				texts: s.texts,
				accounts: s.accounts,
				tiktok: s.tiktok ? stripTikTokConsent(s.tiktok) : null,
				tiktokByAccount: Object.fromEntries(
					Object.entries(s.tiktokByAccount).map(([id, choice]) => [id, stripTikTokConsent(choice)]),
				),
				youtubeMadeForKids: s.youtubeMadeForKids,
			}),
			merge: (persisted, current) => {
				const raw = (persisted ?? {}) as Partial<typeof current>;
				const rawByAccount = raw.tiktokByAccount && typeof raw.tiktokByAccount === "object" ? raw.tiktokByAccount : {};
				return {
					...current,
					...raw,
					tiktok: raw.tiktok ? stripTikTokConsent(raw.tiktok) : null,
					tiktokByAccount: Object.fromEntries(
						Object.entries(rawByAccount).map(([id, choice]) => [id, stripTikTokConsent(choice)]),
					),
				};
			},
		},
	),
);

const withPosts = async (path: string, body: Record<string, unknown>) => {
	const data = await post<{ posts: Post[]; result?: CancelAccountResult; storageHealth?: StoreHealth }>(path, body);
	const prev = useShare.getState().state;
	const state: ShareState = {
		posts: data.posts,
		accounts: prev?.accounts ?? null,
		late: prev?.late ?? null,
		storageHealth: data.storageHealth ?? prev?.storageHealth,
		backupPosts: data.storageHealth?.status === "ok" ? undefined : prev?.backupPosts,
	};
	useShare.getState().set(state);
	return { state, result: data.result };
};

export const shareApi = {
	retry: (id: string) => withPosts("retry", { id }).then((r) => r.state),
	cancel: (id: string) => withPosts("cancel", { id }),
	remove: (id: string) => withPosts("remove", { id }).then((r) => r.state),
	reschedule: (id: string, at: number) => withPosts("reschedule", { id, at }).then((r) => r.state),
	publishNow: (id: string, confirm: boolean) => withPosts("publish-now", { id, confirm }).then((r) => r.state),
	retryCover: (id: string, coverImage?: string) => withPosts("retry-cover", { id, ...(coverImage ? { coverImage } : {}) }).then((r) => r.state),
	continueWithoutCover: (id: string, confirm: boolean) => withPosts("continue-without-cover", { id, confirm }).then((r) => r.state),
	recover: (action: "restore-backup" | "reset") => withPosts("recover", { action }).then((r) => r.state),
	renewVideoLeases: (ids: string[]) => post<{ leases: unknown[] }>("video/renew", { ids }),
	releaseVideoLeases: (ids: string[]) => post<{ ok: boolean }>("video/release", { ids }),
	/** The post's Share window to the front (it waits there for the person). */
	show: (id: string) => shareApp()?.shareShow?.(id) ?? Promise.resolve(false),
};

// ───────────────────────── Late ─────────────────────────

/** Waits until the server has the key the app just saved / removed (it arrives as a message a moment later). */
async function awaitLateKey(present: boolean): Promise<ShareState | null> {
	let s: ShareState | null = null;
	for (let i = 0; i < 25; i++) {
		s = await useShare.getState().refresh(true);
		if (!!s?.late?.key === present) break;
		await new Promise((r) => setTimeout(r, 150));
	}
	return s;
}

/** The app asks Late whether it takes the key, and keeps it (Keychain) only then: a refused key is not saved. */
export async function saveLateKey(key: string): Promise<LateView | null> {
	const bridge = shareApp()?.lateKey;
	if (!bridge) throw new Error(t("The key can only be saved in the Mac app."));
	// (the server checks the key for the app: it has to be listening — any state request starts it)
	await useShare.getState().refresh();
	const r = await bridge.set(key);
	if (!r.ok) throw Object.assign(new Error(t(r.error || "The key couldn't be saved.")), { detail: r.detail });
	return (await awaitLateKey(true))?.late ?? null;
}

export async function clearLateKey(): Promise<void> {
	await shareApp()?.lateKey?.clear();
	await awaitLateKey(false);
}

/** The platform's own sign-in (Late's connect URL) in a Gaziyav window; resolves once it's connected (or closed). */
export async function connectLate(platform: Platform, reconnect?: string): Promise<boolean> {
	const app = shareApp();
	if (!app?.lateConnect) throw new Error(t("Posting works in the Gaziyav app."));
	const { authUrl } = await post<{ authUrl: string }>("late/connect", { platform, reconnect });
	const r = await app.lateConnect(authUrl);
	await useShare.getState().refresh(true);
	if (r?.closed) return false;
	if (!r?.ok) {
		const why = r?.error === "oauth_denied" ? t("The sign-in was cancelled, or the permissions weren't given.") : t("The platform didn't connect the account. Try again.");
		throw Object.assign(new Error(why), { detail: [r?.error, r?.message].filter(Boolean).join(" — ") });
	}
	return true;
}

export async function disconnectLate(accountId: string): Promise<void> {
	// (the server answers with Late's accounts asked again, not the minute's cache)
	const { late } = await post<{ late: LateView }>("late/disconnect", { accountId });
	const s = useShare.getState().state;
	if (s) useShare.getState().set({ ...s, late });
	else await useShare.getState().refresh(true);
}

export interface TikTokOptions {
	privacyLevels: Array<{ value: string; label: string }>;
	allow: { comment: boolean; duet: boolean; stitch: boolean };
	maxSeconds: number | null;
	canPostMore: boolean;
}

/** TikTok's own options for an account (asked when the account is ticked). */
export const tiktokOptions = (accountId: string) => call<TikTokOptions>(`late/tiktok?account=${encodeURIComponent(accountId)}`);

// ───────────────────────── the video ─────────────────────────

export const timelineSeconds = (editor: EditorCore) => editor.timeline.getTotalDuration() / TICKS_PER_SECOND;

/** The main track's video clips (what Make vertical reframes). */
export function mainVideoIds(editor: EditorCore): string[] {
	return editor.scenes.getActiveScene().tracks.main.elements.filter((e) => e.type === "video").map((e) => e.id);
}

/** Cancel in the sheet (or the header chip): carries per-account outcomes so partial cancellations are never masked. */
export class PostCancelled extends Error {
	readonly outcomes?: CancelAccountResult[];
	readonly partial: boolean;
	constructor(message?: string, outcomes?: CancelAccountResult[], partial = false) {
		super(message ?? t("Cancelled: nothing was posted."));
		this.outcomes = outcomes;
		this.partial = partial;
	}
}

export async function cancelHandoffPosts(
	posts: Post[],
	cancelOne: (post: Post) => Promise<CancelAccountResult> = async (p) => {
		const r = await shareApi.cancel(p.id);
		return r.result ?? { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
	},
): Promise<{ allCancelled: boolean; outcomes: CancelAccountResult[]; summary: string }> {
	return cancelHandoffPostsCore(posts, cancelOne, () => t("Cancelled: nothing was posted."));
}

/**
 * Make it vertical for the posted file only: the reframe (its trackers found the way Make vertical finds them) is
 * done outside ⌘Z, and the returned `restore` takes it back exactly once the export is made. (Posting left the
 * project at 1080×1920 with the clips at 316 % and their keyframes, and one more step in the history.)
 */
export async function verticalForExport(editor: EditorCore, stopped: () => boolean): Promise<() => void> {
	const plan: Array<{ elementId: string; tracker: Tracker | null; isNew?: boolean }> = [];
	for (const elementId of mainVideoIds(editor)) {
		const clip = locate(editor, elementId)?.element as VideoElement | undefined;
		if (!clip) continue;
		const picked = useMotionStore.getState().selected[elementId];
		const kept = clip.trackers?.find((x) => x.id === picked) ?? clip.trackers?.find((x) => x.kind === "face") ?? clip.trackers?.find((x) => x.kind === "subject") ?? clip.trackers?.[0] ?? null;
		let tracker = kept;
		if (!tracker) tracker = await trackClip({ elementId, kind: "face", quiet: true, add: false }).catch(() => null);
		if (!tracker && !stopped()) tracker = await trackClip({ elementId, kind: "subject", quiet: true, add: false }).catch(() => null);
		if (stopped()) throw new PostCancelled();
		plan.push({ elementId, tracker, isNew: !kept && !!tracker });
	}
	if (!plan.length) throw new Error(t("Put a video clip on the main track first."));
	// applyReframe hands its step to editor.command: here the step is done on the spot and kept, never in the history.
	const steps: Command[] = [];
	const offRecord = new Proxy(editor, {
		get: (target, key) =>
			key === "command"
				? {
						execute: ({ command }: { command: Command }) => {
							command.execute();
							steps.push(command);
							return command;
						},
					}
				: Reflect.get(target, key),
	});
	if (!applyReframe(offRecord, plan, "9:16")) throw new Error(t("The video couldn't be made vertical. Untick «Make it vertical» to post it as it is."));
	return () => {
		for (const step of steps.reverse()) step.undo();
	};
}

/** The whole timeline as an MP4 at the project's size, −14 LUFS (the platforms' loudness); `onProgress` 0..1. */
async function renderVideo(editor: EditorCore, onProgress: (p: number) => void, signal: AbortSignal, cover?: PostInput["cover"]): Promise<ArrayBuffer | DiskExport> {
	if (editor.project.getExportState().isExporting) throw new Error(t("An export is running. Wait for it to finish, then post."));
	if (editor.timeline.getTotalDuration() <= 0) throw new Error(t("The timeline is empty."));
	// (export() clears an earlier cancel request when it starts: a Cancel pressed before it is checked here)
	if (signal.aborted) throw new PostCancelled();
	const prefs = appPrefs();
	const stop = editor.project.subscribe(() => {
		const s = editor.project.getExportState();
		if (s.isExporting) onProgress(s.progress);
	});
	const cancel = () => editor.project.cancelExport();
	signal.addEventListener("abort", cancel, { once: true });
	const disk = await openDiskExport();
	let kept = false;
	try {
		const result = await editor.project.export({ options: { toFile: disk?.writer, format: "mp4", quality: "high", includeAudio: true, normalizeLoudness: true, targetLufs: prefs.targetLufs, hardwareEncoding: prefs.hardwareEncoding, ...(cover ? { cover } : {}) } });
		editor.project.clearExportState();
		if (result.cancelled || signal.aborted) throw new PostCancelled();
		if (!result.success || !(result.buffer || result.bytes)) throw new Error(result.error || t("The video couldn't be exported."));
		if (result.buffer) return result.buffer;
		kept = true;
		return disk as DiskExport;
	} finally {
		if (!kept) disk?.discard();
		stop();
		signal.removeEventListener("abort", cancel);
	}
}

const POST_JOB = "post-export";

export interface StagedVideoArtifact {
	id: string;
	checksum: string;
	bytes: number;
	mediaRevision: string;
	durationSec?: number;
	renderVariant: string;
	previewUrl: string;
	frameArtworks?: Record<string, Extract<ArtworkIntent, { kind: "frame" }>>;
}

export interface PostInput {
	/** Where the sheet shows the export's progress (0..1) and stage. */
	onProgress?: (progress: number, stage: string) => void;
	platforms: Platform[];
	/** The ticked Late accounts (`platforms` is only what they are). */
	targets: LateAccount[];
	/** Legacy single TikTok choice fallback; per-account `tiktokByAccount` takes precedence and consent is never synthesized. */
	tiktok?: TikTokChoice;
	/** Per-account TikTok selections & artifact-bound consent indexed by account ID. */
	tiktokByAccount?: Record<string, TikTokChoice>;
	/** Explicit YouTube audience choice (Made for kids vs Not made for kids). */
	madeForKids?: boolean;
	/** Explicit YouTube artwork intent (auto | frame | custom). */
	youtubeArtwork?: ArtworkIntent;
	text: PostText;
	privacy: "public" | "unlisted" | "private";
	/** Explicit publishing intent union; preferred over legacy `at`. */
	intent?: PublishIntent;
	at: number | null;
	/** Persistent client intent ID issued before export to deduplicate retries safely. */
	clientIntentId?: string;
	/** Pre-staged final video artifacts keyed by renderVariant (reused so TikTok consent binds to the exact previewed bytes). */
	stagedVideos?: Record<string, StagedVideoArtifact>;
	/** Not 9:16 and «Make it vertical» ticked: the posted file is vertical, the project stays as it is. */
	vertical?: boolean;
	/** Cancel in the sheet. */
	signal?: AbortSignal;
	/** The cover the posted file opens with (the Export window's «Add video cover at the beginning»; Claude's post tool). */
	cover?: { image: CanvasImageSource & { width: number; height: number }; seconds: number };
	/** «Оптимизировать (Claude)»: each platform's own text, AI label, cover and file (one render per distinct file). */
	smm?: { entries: SmmEntry[] };
}

/**
 * Recursively canonicalizes arbitrary timeline/project data into a deterministic JSON-safe structure
 * with sorted object keys so every render-affecting field is hashed without manual allowlist drift.
 */
function canonicalJsonValue(value: unknown, seen = new WeakSet<object>()): unknown {
	if (value === null || typeof value === "boolean" || typeof value === "string") return value;
	if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
	if (typeof value === "bigint") return `${value.toString()}n`;
	if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") return undefined;
	if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : "Invalid Date";
	if (typeof Blob !== "undefined" && value instanceof Blob) {
		const f = value as Partial<File>;
		return {
			__blob: {
				size: value.size,
				type: value.type,
				...(typeof f.name === "string" ? { name: f.name } : {}),
				...(typeof f.lastModified === "number" ? { lastModified: f.lastModified } : {}),
			},
		};
	}
	if (ArrayBuffer.isView(value)) {
		return { __typedArray: value.constructor?.name ?? "View", byteLength: value.byteLength };
	}
	if (value instanceof ArrayBuffer) {
		return { __arrayBuffer: value.byteLength };
	}
	if (typeof value !== "object") return String(value);
	if (seen.has(value)) return "[Circular]";
	// Summarize decoded Web Audio AudioBuffer instances without trying to walk native methods/channel arrays.
	const maybeAudio = value as { sampleRate?: unknown; length?: unknown; numberOfChannels?: unknown; getChannelData?: unknown };
	if (typeof maybeAudio.getChannelData === "function" && typeof maybeAudio.sampleRate === "number" && typeof maybeAudio.length === "number") {
		return {
			__audioBuffer: {
				length: maybeAudio.length,
				sampleRate: maybeAudio.sampleRate,
				numberOfChannels: typeof maybeAudio.numberOfChannels === "number" ? maybeAudio.numberOfChannels : 0,
			},
		};
	}
	seen.add(value);
	try {
		if (Array.isArray(value)) {
			return value.map((item) => {
				const normalized = canonicalJsonValue(item, seen);
				return normalized === undefined ? null : normalized;
			});
		}
		if (value instanceof Map) {
			return [...value.entries()]
				.map(([k, v]) => [canonicalJsonValue(k, seen), canonicalJsonValue(v, seen)] as const)
				.sort((a, b) => JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0])));
		}
		if (value instanceof Set) {
			return [...value.values()]
				.map((v) => canonicalJsonValue(v, seen))
				.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
		}
		const rec = value as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(rec).sort()) {
			const normalized = canonicalJsonValue(rec[key], seen);
			if (normalized !== undefined) out[key] = normalized;
		}
		return out;
	} finally {
		seen.delete(value);
	}
}

/** Computes a deterministic content fingerprint of the complete active project's timeline/media/settings and render configuration. */
export function computeProjectMediaRevision(editor: EditorCore, renderScope: string): string {
	const project = editor.project.getActiveOrNull();
	if (!project) return "";
	let scenePayload: unknown = null;
	let nestedScenesPayload: unknown[] = [];
	try {
		const scene = editor.scenes.getActiveScene();
		scenePayload = scene
			? {
					id: scene.id,
					tracks: canonicalJsonValue(scene.tracks),
				}
			: null;
		const allScenes = Array.isArray(project.scenes) ? project.scenes : [];
		nestedScenesPayload = allScenes
			.filter((s) => s && s.id !== scene?.id && s.nested)
			.sort((a, b) => String(a.id).localeCompare(String(b.id)))
			.map((s) => ({
				id: s.id,
				tracks: canonicalJsonValue(s.tracks),
			}));
	} catch {
		scenePayload = null;
		nestedScenesPayload = [];
	}
	const { defaults: _serviceDefaults, ...renderSettings } = (project.settings ?? {}) as unknown as Record<string, unknown>;
	const assets = editor.media
		.getAssets()
		.map((a) => ({
			id: a.id,
			name: a.name,
			type: a.type,
			duration: a.duration,
			size: a.file?.size,
			lastModified: a.file?.lastModified,
			width: (a as unknown as { width?: unknown }).width,
			height: (a as unknown as { height?: unknown }).height,
			fps: (a as unknown as { fps?: unknown }).fps,
			motionProxy: (a as unknown as { motionProxy?: unknown }).motionProxy,
		}))
		.sort((a, b) => a.id.localeCompare(b.id));
	return `revision:${sha256Hex(
		JSON.stringify(
			canonicalJsonValue({
				projectId: project.metadata.id,
				settings: renderSettings,
				duration: editor.timeline.getTotalDuration(),
				renderScope,
				scene: scenePayload,
				nestedScenes: nestedScenesPayload,
				assets,
			}),
		),
	)}`;
}

export interface TikTokPreviewGroup {
	artifact: StagedVideoArtifact;
	accountIds: string[];
	accountNames: string[];
}

/**
 * Selects the exact finalized TikTok preview artifact(s) bound to the selected TikTok accounts,
 * deduplicated by artifact ID. Never falls back to non-TikTok artifacts (e.g., YouTube 16:9 renders
 * in multi-variant SMM batches).
 */
export function resolveTikTokPreviewArtifacts(
	tiktokAccounts: ReadonlyArray<{ id: string; name?: string }>,
	artifactByAccountId: Readonly<Record<string, { artifact: StagedVideoArtifact | null } | undefined>>,
): TikTokPreviewGroup[] {
	const groups = new Map<string, TikTokPreviewGroup>();
	for (const acc of tiktokAccounts) {
		const artifact = artifactByAccountId[acc.id]?.artifact ?? null;
		if (!artifact) continue;
		const existing = groups.get(artifact.id);
		if (existing) {
			existing.accountIds.push(acc.id);
			existing.accountNames.push(acc.name || acc.id);
		} else {
			groups.set(artifact.id, {
				artifact,
				accountIds: [acc.id],
				accountNames: [acc.name || acc.id],
			});
		}
	}
	return [...groups.values()];
}

async function stageRenderedVideo(
	rendered: { buffer?: ArrayBuffer | null; disk?: DiskExport | null },
	clientIntentId: string,
	renderVariant: string,
	signal: AbortSignal,
): Promise<StagedVideoArtifact> {
	const intentParam = `intentId=${encodeURIComponent(clientIntentId)}`;
	const saved = await (rendered.disk
		? call<{ id: string; checksum: string; bytes?: number; mediaRevision?: string; durationSec?: number }>(
				`video?from=${encodeURIComponent(await rendered.disk.path())}&${intentParam}`,
				{ method: "POST", signal },
			)
		: call<{ id: string; checksum: string; bytes?: number; mediaRevision?: string; durationSec?: number }>(
				`video?${intentParam}`,
				{ method: "POST", headers: { "Content-Type": "video/mp4" }, body: rendered.buffer as ArrayBuffer, signal },
			)
	).finally(() => rendered.disk?.discard());
	const bytes = typeof saved.bytes === "number" ? saved.bytes : rendered.buffer?.byteLength ?? 0;
	const mediaRevision = saved.mediaRevision || artifactMediaRevision(saved.checksum, bytes);
	return {
		id: saved.id,
		checksum: saved.checksum,
		bytes,
		mediaRevision,
		...(typeof saved.durationSec === "number" && Number.isFinite(saved.durationSec) ? { durationSec: saved.durationSec } : {}),
		renderVariant,
		previewUrl: `/api/share/video?id=${encodeURIComponent(saved.id)}`,
	};
}

/**
 * Renders and stages the final video artifact(s) ahead of publish so TikTok preview & express consent can be
 * cryptographically bound to the exact immutable artifact bytes before handoff.
 */
export async function prepareStagedPostMedia(
	editor: EditorCore,
	opts: {
		targets: LateAccount[];
		vertical?: boolean;
		youtubeArtwork?: ArtworkIntent;
		smm?: { entries: SmmEntry[] };
		cover?: PostInput["cover"];
		clientIntentId?: string;
		signal?: AbortSignal;
		onProgress?: (progress: number, stage: string) => void;
	},
): Promise<{ clientIntentId: string; byVariant: Record<string, StagedVideoArtifact> }> {
	if (editor.project.getExportState().isExporting) throw new Error(t("An export is running. Wait for it to finish, then post."));
	const clientIntentId =
		opts.clientIntentId ?? (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `intent-${Date.now()}-${Math.random().toString(36).slice(2)}`);
	const abort = new AbortController();
	const cancel = () => abort.abort();
	if (opts.signal?.aborted) cancel();
	opts.signal?.addEventListener("abort", cancel, { once: true });
	const stagedIds: string[] = [];
	const byVariant: Record<string, StagedVideoArtifact> = {};
	try {
		if (opts.smm?.entries.length) {
			const { renderFor, frameJpeg, uploadCoverWithChecksum } = await import("./smm/client");
			const list = smmTargets(editor, opts.targets, opts.smm.entries, !!opts.vertical);
			const blocked = list.find((x) => x.spec.blocked);
			if (blocked?.spec.blocked) throw new Error(t(blocked.spec.blocked.text, blocked.spec.blocked.vars));
			const groups = new Map<string, typeof list>();
			for (const x of list) groups.set(x.spec.key, [...(groups.get(x.spec.key) ?? []), x]);
			let n = 0;
			for (const [specKey, group] of groups.entries()) {
				if (stagedIds.length) void shareApi.renewVideoLeases(stagedIds).catch(() => {});
				const stage = group[0].spec.vertical ? t("Making it vertical…") : t("Exporting the video");
				const frameArtworks: Record<string, Extract<ArtworkIntent, { kind: "frame" }>> = {};
				const file = await renderFor(
					editor,
					group[0].spec,
					(p) => opts.onProgress?.(((n + p) / groups.size) * 0.9, stage),
					abort.signal,
					async () => {
						for (const x of group) {
							if (x.account.platform !== "youtube" || frameArtworks[x.account.id]) continue;
							if (opts.youtubeArtwork?.kind === "custom" || opts.youtubeArtwork?.kind === "auto") continue;
							if (opts.youtubeArtwork?.kind === "frame") {
								frameArtworks[x.account.id] = opts.youtubeArtwork.coverImage
									? opts.youtubeArtwork
									: await prepareYouTubeFrameArtwork({
											frameMs: opts.youtubeArtwork.frameMs,
											captureFrame: () => frameJpeg(editor, opts.youtubeArtwork!.kind === "frame" ? opts.youtubeArtwork!.frameMs / 1000 : 0, editor.project.getActive().settings.canvasSize),
											uploadFrameCover: uploadCoverWithChecksum,
										});
								continue;
							}
							if (x.entry?.cover === null || x.entry?.cover === undefined) continue;
							const coverSeconds = x.entry.cover;
							frameArtworks[x.account.id] = await prepareYouTubeFrameArtwork({
								frameMs: Math.round(coverSeconds * 1000),
								captureFrame: () => frameJpeg(editor, coverSeconds, editor.project.getActive().settings.canvasSize),
								uploadFrameCover: uploadCoverWithChecksum,
							});
						}
					},
				);
				n++;
				if (abort.signal.aborted) throw new PostCancelled();
				opts.onProgress?.(Math.min(0.95, (n / groups.size) * 0.92), t("Preparing preview…"));
				const artifact = await stageRenderedVideo(file, clientIntentId, specKey, abort.signal);
				if (Object.keys(frameArtworks).length) artifact.frameArtworks = frameArtworks;
				stagedIds.push(artifact.id);
				byVariant[specKey] = artifact;
			}
		} else {
			let rendered: ArrayBuffer | DiskExport;
			let restore: (() => void) | null = null;
			const renderVariant = opts.vertical ? "vertical-9:16" : "project";
			try {
				if (opts.vertical) {
					opts.onProgress?.(0, t("Making it vertical…"));
					restore = await verticalForExport(editor, () => abort.signal.aborted);
				}
				opts.onProgress?.(0, t("Exporting the video"));
				rendered = await renderVideo(
					editor,
					(p) => opts.onProgress?.(p * 0.9, t("Exporting the video")),
					abort.signal,
					opts.cover,
				);
			} finally {
				restore?.();
			}
			opts.onProgress?.(0.95, t("Preparing preview…"));
			const disk = rendered instanceof ArrayBuffer ? null : rendered;
			const artifact = await stageRenderedVideo(
				disk ? { disk } : { buffer: rendered as ArrayBuffer },
				clientIntentId,
				renderVariant,
				abort.signal,
			);
			stagedIds.push(artifact.id);
			byVariant[renderVariant] = artifact;
		}
		opts.onProgress?.(1, t("Preview ready"));
		return { clientIntentId, byVariant };
	} catch (error) {
		if (stagedIds.length) void shareApi.releaseVideoLeases(stagedIds).catch(() => {});
		if (abort.signal.aborted && !(error instanceof PostCancelled)) throw new PostCancelled();
		throw error;
	} finally {
		opts.signal?.removeEventListener("abort", cancel);
	}
}

/** The ticked accounts with their platform's entry and file (the table platform: Shorts, Reels, TikTok, YouTube…). */
export function smmTargets(editor: EditorCore, targets: LateAccount[], entries: SmmEntry[], vertical: boolean) {
	const project = editor.project.getActive();
	const canvas = project.settings.canvasSize;
	const seconds = timelineSeconds(editor);
	const facts = { canvas, fps: project.settings.fps.numerator / project.settings.fps.denominator, seconds };
	const upright = isVerticalCanvas(canvas);
	return targets.map((account) => {
		const id: PlatformId = tableIdOf(account.platform, upright || vertical, seconds);
		const entry = entries.find((e) => e.platform === id);
		let spec: RenderSpec = renderSpec(id, facts);
		// «Make it vertical» unticked: the file goes as it is
		if (!upright && !vertical && spec.vertical) spec = { ...spec, vertical: false, key: `as-is:${spec.key}` };
		return { account, id, entry, spec };
	});
}

const isVerticalCanvas = (size: { width: number; height: number }) => size.height > size.width && Math.abs(size.width / size.height - 9 / 16) < 0.02;

/**
 * Resolves and validates per-account TikTok consent against the exact immutable staged artifact revision.
 * NEVER synthesizes `contentPreviewConfirmed` or `expressConsentGiven` when consent is missing or stale.
 */
export function resolveTargetTikTok(
	accountId: string,
	input: Pick<PostInput, "tiktok" | "tiktokByAccount">,
	caption: string,
	renderVariant: string,
	mediaRevision: string,
): TikTokChoice {
	const raw = input.tiktokByAccount?.[accountId] ?? input.tiktok;
	if (!raw || !raw.privacyLevel) {
		throw new Error("TikTok: choose who can watch.");
	}
	const consent = raw.consent;
	if (
		!consent ||
		consent.contentPreviewConfirmed !== true ||
		consent.expressConsentGiven !== true ||
		!isValidMediaRevision(mediaRevision) ||
		!isValidMediaRevision(consent.mediaRevision) ||
		consent.mediaRevision.trim() !== mediaRevision.trim()
	) {
		throw new Error("TikTok: preview and confirm consent for this account.");
	}
	const expected = tiktokConsentDigest({
		accountId,
		mediaRevision: mediaRevision.trim(),
		renderVariant,
		caption,
		privacyLevel: raw.privacyLevel,
		allowComment: raw.allowComment,
		allowDuet: raw.allowDuet,
		allowStitch: raw.allowStitch,
	});
	if (consent.digest !== expected) {
		throw new Error("TikTok: preview and confirm consent for this account.");
	}
	return {
		privacyLevel: raw.privacyLevel,
		allowComment: !!raw.allowComment,
		allowDuet: !!raw.allowDuet,
		allowStitch: !!raw.allowStitch,
		consent: {
			contentPreviewConfirmed: true,
			expressConsentGiven: true,
			mediaRevision: mediaRevision.trim(),
			digest: expected,
		},
	};
}

/**
 * Prepares a YouTube frame cover without ever silently downgrading explicit `kind: "frame"` intent to `"auto"`.
 * On frame capture or upload failure, returns a `frame` intent carrying the error so the server pauses the target
 * (`pauseReason: "cover_failed"`) with zero publish requests until Retry or explicit Continue without cover.
 */
export async function prepareYouTubeFrameArtwork(opts: {
	frameMs: number;
	captureFrame: () => Promise<Blob>;
	uploadFrameCover: (blob: Blob) => Promise<{ id: string; checksum?: string }>;
}): Promise<Extract<ArtworkIntent, { kind: "frame" }>> {
	const frameMs = Number.isFinite(opts.frameMs) ? Math.max(0, Math.round(opts.frameMs)) : 0;
	let blob: Blob;
	try {
		blob = await opts.captureFrame();
		if (!blob || blob.size <= 0) throw new Error("Captured cover frame was empty.");
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error || "Frame capture failed");
		return { kind: "frame", frameMs, error: `Frame capture failed: ${msg}` };
	}
	try {
		const uploaded = await opts.uploadFrameCover(blob);
		if (!uploaded?.id) throw new Error("Cover upload returned no image ID.");
		return {
			kind: "frame",
			frameMs,
			coverImage: uploaded.id,
			...(uploaded.checksum ? { checksum: uploaded.checksum } : {}),
		};
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error || "Cover upload failed");
		return { kind: "frame", frameMs, error: `Cover upload failed: ${msg}` };
	}
}

/** The SMM way: one render per distinct file, each handed over once; each account with its own text and fields. */
async function smmHandOver(
	editor: EditorCore,
	input: PostInput,
	clientIntentId: string,
	stagedVideoIds: string[],
	abort: AbortController,
	progress: (p: number, stage: string) => void,
) {
	const { renderFor, frameJpeg, uploadCoverWithChecksum } = await import("./smm/client");
	const seconds = timelineSeconds(editor);
	const list = smmTargets(editor, input.targets, input.smm?.entries ?? [], !!input.vertical);
	const blocked = list.find((x) => x.spec.blocked);
	if (blocked?.spec.blocked) throw new Error(t(blocked.spec.blocked.text, blocked.spec.blocked.vars));
	const groups = new Map<string, typeof list>();
	for (const x of list) groups.set(x.spec.key, [...(groups.get(x.spec.key) ?? []), x]);
	const out: Array<Record<string, unknown>> = [];
	let n = 0;
	for (const group of groups.values()) {
		// Renew already-staged video leases while rendering subsequent platform groups.
		if (stagedVideoIds.length) {
			void shareApi.renewVideoLeases(stagedVideoIds).catch(() => {});
		}
		const specKey = group[0].spec.key;
		const preStaged = input.stagedVideos?.[specKey];
		const stage = group[0].spec.vertical ? t("Making it vertical…") : t("Exporting the video");
		const frameArtworks = new Map<string, Extract<ArtworkIntent, { kind: "frame" }>>(
			Object.entries(preStaged?.frameArtworks ?? {}),
		);
		let artifact: StagedVideoArtifact;
		if (preStaged) {
			await shareApi.renewVideoLeases([preStaged.id]);
			artifact = preStaged;
			n++;
			progress(Math.min(0.92, (n / groups.size) * 0.9), t("Handing the video over"));
		} else {
			const file = await renderFor(
				editor,
				group[0].spec,
				(p) => progress(((n + p) / groups.size) * 0.9, stage),
				abort.signal,
				async () => {
					// YouTube's cover: a picture of the posted frame (TikTok and Instagram take the frame's time instead)
					for (const x of group) {
						if (x.account.platform !== "youtube" || frameArtworks.has(x.account.id)) continue;
						if (input.youtubeArtwork?.kind === "custom" || input.youtubeArtwork?.kind === "auto") continue;
						if (input.youtubeArtwork?.kind === "frame") {
							if (input.youtubeArtwork.coverImage) {
								frameArtworks.set(x.account.id, input.youtubeArtwork);
							} else {
								const frameMs = input.youtubeArtwork.frameMs;
								const art = await prepareYouTubeFrameArtwork({
									frameMs,
									captureFrame: () => frameJpeg(editor, frameMs / 1000, editor.project.getActive().settings.canvasSize),
									uploadFrameCover: uploadCoverWithChecksum,
								});
								frameArtworks.set(x.account.id, art);
							}
							continue;
						}
						if (x.entry?.cover === null || x.entry?.cover === undefined) continue;
						const coverSeconds = x.entry.cover;
						const art = await prepareYouTubeFrameArtwork({
							frameMs: Math.round(coverSeconds * 1000),
							captureFrame: () => frameJpeg(editor, coverSeconds, editor.project.getActive().settings.canvasSize),
							uploadFrameCover: uploadCoverWithChecksum,
						});
						frameArtworks.set(x.account.id, art);
					}
				},
			);
			n++;
			if (abort.signal.aborted) throw new PostCancelled();
			progress(Math.min(0.92, (n / groups.size) * 0.9), t("Handing the video over"));
			artifact = await stageRenderedVideo(file, clientIntentId, specKey, abort.signal);
			stagedVideoIds.push(artifact.id);
		}
		for (const x of group) {
			const e = x.entry;
			const targetText = e ? { title: e.title, description: postedDescription(e, seconds), hashtags: e.hashtags.join(" "), tags: e.tags } : undefined;
			const targetCaption = captionFor(targetText ?? input.text);
			const preparedFrame = frameArtworks.get(x.account.id);
			const ytArtwork: ArtworkIntent | undefined =
				x.account.platform === "youtube"
					? input.youtubeArtwork?.kind === "custom" || input.youtubeArtwork?.kind === "auto"
						? input.youtubeArtwork
						: preparedFrame ?? (input.youtubeArtwork?.kind === "frame" ? input.youtubeArtwork : e && e.cover !== null ? { kind: "frame", frameMs: Math.round(e.cover * 1000) } : { kind: "auto" })
					: undefined;
			const coverId = ytArtwork && ytArtwork.kind !== "auto" ? ytArtwork.coverImage : undefined;
			const extra: PostExtra | undefined =
				e || ytArtwork || input.madeForKids !== undefined
					? {
							...(e?.ai ? { ai: true } : {}),
							...(e && e.cover !== null ? { coverMs: Math.round(e.cover * 1000) } : {}),
							...(coverId ? { coverImage: coverId } : {}),
							...(ytArtwork ? { artwork: ytArtwork } : {}),
							...(x.account.platform === "youtube" && typeof input.madeForKids === "boolean" ? { madeForKids: input.madeForKids } : {}),
							...(e?.category ? { category: e.category } : {}),
							...(e?.language ? { language: e.language } : {}),
							...(e?.audioLanguage ? { audioLanguage: e.audioLanguage } : {}),
						}
					: undefined;
			const tkChoice = x.account.platform === "tiktok" ? resolveTargetTikTok(x.account.id, input, targetCaption, specKey, artifact.mediaRevision) : undefined;
			out.push({
				platform: x.account.platform,
				accountId: x.account.id,
				accountName: x.account.name,
				video: artifact.id,
				mediaDurationSec: artifact.durationSec ?? seconds,
				renderVariant: specKey,
				...(targetText ? { text: targetText } : {}),
				...(extra ? { extra } : {}),
				...(tkChoice ? { tiktok: tkChoice } : {}),
				...(x.account.platform === "youtube" && typeof input.madeForKids === "boolean" ? { madeForKids: input.madeForKids } : {}),
			});
		}
	}
	return { video: String(out[0]?.video ?? ""), targets: out };
}

/**
 * (Made vertical →) export → store the file → one post per account. The job center shows the export with Cancel;
 * each post then has its own line. Cancel stops the export or the hand-over; rows already made are cancelled with
 * authoritative per-account reporting (never swallowing cancellation errors).
 */
export async function startPost(editor: EditorCore, input: PostInput): Promise<Post[]> {
	const project = editor.project.getActive();
	// (before the faces are looked for: that work would be thrown away)
	if (editor.project.getExportState().isExporting) throw new Error(t("An export is running. Wait for it to finish, then post."));
	const clientIntentId =
		input.clientIntentId ?? (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `intent-${Date.now()}-${Math.random().toString(36).slice(2)}`);
	const intent = resolvePublishIntent(input.intent, input.at);
	const seconds = timelineSeconds(editor);
	const stagedVideoIds: string[] = [];
	const abort = new AbortController();
	const cancel = () => abort.abort();
	if (input.signal?.aborted) cancel();
	input.signal?.addEventListener("abort", cancel, { once: true });
	const stopped = () => abort.signal.aborted;
	// Cancel while the faces are being found: the tracking stops too.
	const ids = input.vertical ? mainVideoIds(editor) : [];
	abort.signal.addEventListener("abort", () => {
		for (const id of ids) useMotionStore.getState().jobs[`track:${id}`]?.cancel?.();
	});
	const first = input.vertical ? t("Making it vertical…") : t("Exporting the video");
	jobCenter.remove(POST_JOB);
	jobCenter.start({ id: POST_JOB, kind: "export", title: t("Post"), stage: first, progress: 0, cancel });
	let handoffCommitted = false;
	try {
		if (input.smm?.entries.length) {
			const handed = await smmHandOver(editor, input, clientIntentId, stagedVideoIds, abort, (p, stage) => {
				jobCenter.update(POST_JOB, { progress: p, stage });
				input.onProgress?.(p, stage);
			});
			if (stopped()) throw new PostCancelled();
			const { posts } = await post<{ posts: Post[] }>("post", {
				video: handed.video,
				project: project.metadata.name,
				platforms: input.platforms,
				text: input.text,
				privacy: input.privacy,
				intent,
				at: intent.kind === "schedule" ? intent.scheduledFor : null,
				targets: handed.targets,
				...(typeof input.madeForKids === "boolean" ? { madeForKids: input.madeForKids } : {}),
				clientIntentId,
			});
			handoffCommitted = true;
			if (stopped()) {
				const report = await cancelHandoffPosts(posts);
				await useShare.getState().refresh(true);
				throw new PostCancelled(report.summary, report.outcomes, !report.allCancelled);
			}
			input.onProgress?.(1, t("Handed over"));
			jobCenter.remove(POST_JOB);
			await useShare.getState().refresh();
			return posts;
		}
		const renderVariant = input.vertical ? "vertical-9:16" : "project";
		const preStaged = input.stagedVideos?.[renderVariant];
		let resolvedYoutubeArtwork: ArtworkIntent | undefined = input.youtubeArtwork;
		let artifact: StagedVideoArtifact;
		if (preStaged) {
			if (
				resolvedYoutubeArtwork?.kind === "frame" &&
				!resolvedYoutubeArtwork.coverImage &&
				input.targets.some((a) => a.platform === "youtube")
			) {
				let restore: (() => void) | null = null;
				try {
					if (input.vertical) restore = await verticalForExport(editor, stopped);
					const { frameJpeg, uploadCoverWithChecksum } = await import("./smm/client");
					const frameMs = resolvedYoutubeArtwork.frameMs;
					resolvedYoutubeArtwork = await prepareYouTubeFrameArtwork({
						frameMs,
						captureFrame: () => frameJpeg(editor, frameMs / 1000, editor.project.getActive().settings.canvasSize),
						uploadFrameCover: uploadCoverWithChecksum,
					});
				} finally {
					restore?.();
				}
			}
			await shareApi.renewVideoLeases([preStaged.id]);
			artifact = preStaged;
		} else {
			let rendered: ArrayBuffer | DiskExport;
			let restore: (() => void) | null = null;
			try {
				if (input.vertical) {
					input.onProgress?.(0, first);
					restore = await verticalForExport(editor, stopped);
				}
				if (
					resolvedYoutubeArtwork?.kind === "frame" &&
					!resolvedYoutubeArtwork.coverImage &&
					input.targets.some((a) => a.platform === "youtube")
				) {
					const { frameJpeg, uploadCoverWithChecksum } = await import("./smm/client");
					const frameMs = resolvedYoutubeArtwork.frameMs;
					resolvedYoutubeArtwork = await prepareYouTubeFrameArtwork({
						frameMs,
						captureFrame: () => frameJpeg(editor, frameMs / 1000, editor.project.getActive().settings.canvasSize),
						uploadFrameCover: uploadCoverWithChecksum,
					});
				}
				jobCenter.update(POST_JOB, { stage: t("Exporting the video") });
				input.onProgress?.(0, t("Exporting the video"));
				rendered = await renderVideo(
					editor,
					(p) => {
						jobCenter.update(POST_JOB, { progress: p * 0.9 });
						input.onProgress?.(p * 0.9, t("Exporting the video"));
					},
					abort.signal,
					input.cover,
				);
			} finally {
				// The project exactly as it was before Post: its size, the clips, their keyframes; the history never had it.
				restore?.();
			}
			jobCenter.update(POST_JOB, { stage: t("Handing the video over"), progress: 0.92 });
			input.onProgress?.(0.95, t("Handing the video over"));
			const disk = rendered instanceof ArrayBuffer ? null : rendered;
			artifact = await stageRenderedVideo(
				disk ? { disk } : { buffer: rendered as ArrayBuffer },
				clientIntentId,
				renderVariant,
				abort.signal,
			);
			stagedVideoIds.push(artifact.id);
		}
		if (stopped()) throw new PostCancelled();
		const sharedCaption = captionFor(input.text);
		const targets = input.targets.map((a) => {
			const tkChoice = a.platform === "tiktok" ? resolveTargetTikTok(a.id, input, sharedCaption, renderVariant, artifact.mediaRevision) : undefined;
			const ytExtra: PostExtra | undefined =
				a.platform === "youtube"
					? {
							...(resolvedYoutubeArtwork ? { artwork: resolvedYoutubeArtwork } : { artwork: { kind: "auto" } }),
							...(resolvedYoutubeArtwork && resolvedYoutubeArtwork.kind !== "auto" && resolvedYoutubeArtwork.coverImage ? { coverImage: resolvedYoutubeArtwork.coverImage } : {}),
							...(typeof input.madeForKids === "boolean" ? { madeForKids: input.madeForKids } : {}),
						}
					: undefined;
			return {
				platform: a.platform,
				accountId: a.id,
				accountName: a.name,
				mediaDurationSec: artifact.durationSec ?? seconds,
				renderVariant,
				...(tkChoice ? { tiktok: tkChoice } : {}),
				...(ytExtra ? { extra: ytExtra } : {}),
				...(a.platform === "youtube" && typeof input.madeForKids === "boolean" ? { madeForKids: input.madeForKids } : {}),
			};
		});
		// Not aborted halfway: the server would have the rows without the page knowing. A Cancel meanwhile cancels them.
		const { posts } = await post<{ posts: Post[] }>("post", {
			video: artifact.id,
			project: project.metadata.name,
			platforms: input.platforms,
			text: input.text,
			privacy: input.privacy,
			intent,
			at: intent.kind === "schedule" ? intent.scheduledFor : null,
			targets,
			...(typeof input.madeForKids === "boolean" ? { madeForKids: input.madeForKids } : {}),
			clientIntentId,
		});
		handoffCommitted = true;
		if (stopped()) {
			const report = await cancelHandoffPosts(posts);
			await useShare.getState().refresh(true);
			throw new PostCancelled(report.summary, report.outcomes, !report.allCancelled);
		}
		input.onProgress?.(1, t("Handed over"));
		jobCenter.remove(POST_JOB);
		await useShare.getState().refresh();
		return posts;
	} catch (error) {
		if (!handoffCommitted && stagedVideoIds.length) {
			void shareApi.releaseVideoLeases(stagedVideoIds).catch(() => {});
		}
		if (error instanceof PostCancelled) {
			if (error.partial) {
				jobCenter.fail(POST_JOB, error.message);
			} else {
				jobCenter.remove(POST_JOB);
			}
			throw error;
		}
		if (stopped()) {
			jobCenter.remove(POST_JOB);
			throw new PostCancelled();
		}
		jobCenter.fail(POST_JOB, (error as Error).message);
		jobCenter.update(POST_JOB, { retry: () => void startPost(editor, { ...input, clientIntentId, signal: undefined }).catch(() => {}) });
		throw error;
	}
}

// ───────────────────────── Gaziyav AI writes the post ─────────────────────────

/** What the project says, for "Gaziyav AI": its captions / speech, the text on screen, the clips' names. */
export function projectMaterial(editor: EditorCore): string {
	const tracks = editor.scenes.getActiveScene().tracks;
	const all: Array<{ type: string; name: string; params?: { content?: unknown } }> = [tracks.main, ...(tracks.overlay ?? []), ...(tracks.audio ?? [])].flatMap((tr) => tr.elements as unknown as Array<{ type: string; name: string }>);
	const speech = captionCues(tracks).map((c) => c.text).join(" ");
	const onScreen = all.filter((e) => e.type === "text").map((e) => String(e.params?.content ?? e.name ?? "")).filter(Boolean);
	const clips = all.filter((e) => e.type === "video" || e.type === "audio" || e.type === "image").map((e) => e.name.replace(/\.[a-z0-9]{2,4}$/i, ""));
	return [
		`Project: ${editor.project.getActive().metadata.name}`,
		speech && `Speech / captions: ${speech}`,
		onScreen.length ? `Text on screen: ${[...new Set(onScreen)].join(" | ")}` : "",
		clips.length ? `Clips: ${[...new Set(clips)].slice(0, 30).join(", ")}` : "",
		`Length: ${Math.round(timelineSeconds(editor))} s`,
	]
		.filter(Boolean)
		.join("\n");
}

/** The post's language: the one the person already wrote the title / description in, else the interface's. */
export function postLanguage(existing: Partial<PostText> | undefined, ui: string): "ru" | "en" {
	// the title is prefilled with the project's name (often Latin): only a description the person wrote speaks for them
	const own = existing?.description ?? "";
	const cyr = (own.match(/[а-яё]/gi) ?? []).length;
	const lat = (own.match(/[a-z]/gi) ?? []).length;
	if (cyr + lat >= 12) return cyr >= lat ? "ru" : "en";
	return ui === "en" ? "en" : "ru";
}

/** Title, description and hashtags from Gaziyav AI; `setup` when no AI is set up (the sheet offers Settings → Services). */
export async function writeWithAgent(editor: EditorCore, platforms: Platform[], existing?: Partial<PostText>): Promise<PostText> {
	try {
		const r = await post<PostText>("write", { material: projectMaterial(editor), platforms, lang: postLanguage(existing, useLang.getState().lang) });
		return { title: r.title ?? "", description: r.description ?? "", hashtags: r.hashtags ?? "" };
	} catch (error) {
		// Gaziyav AI's own «has no AI yet» line: the sheet offers Settings → Services instead of Retry.
		const message = (error as Error).message;
		throw Object.assign(new Error(message), { setup: /has no AI yet/i.test(message) });
	}
}

// ───────────────────────── the job center ─────────────────────────

const mirrored = new Map<string, string>();

/** Each upload in the header chip: progress (Cancel while it is still going up), then «Open» or the reason with Retry.
 *  A scheduled post's line ends once Late has it («Scheduled for 14:30»): waiting is not progress. */
function mirror(posts: Post[]) {
	for (const p of posts) {
		const id = `post-${p.id}`;
		const key = `${p.state}:${Math.round(p.progress * 100)}:${p.stage ?? ""}:${p.error ?? ""}:${p.cancellable ? 1 : 0}`;
		if (mirrored.get(id) === key) continue;
		const known = mirrored.has(id);
		mirrored.set(id, key);
		const title = `${t("Post")} · ${PLATFORM_LABEL[p.platform]}${p.accountName ? ` · ${p.accountName}` : ""}`;
		const job = postJob(p, known);
		if (job?.status === "running") {
			jobCenter.upsert(id, {
				id,
				kind: "export",
				title,
				stage: t(job.stage),
				progress: job.progress,
				status: "running",
				cancel: job.cancellable ? () => void shareApi.cancel(p.id).catch((e) => console.warn("[share] cancel", e)) : undefined,
				...(job.manual ? { reveal: () => void shareApi.show(p.id), revealLabel: "Show the window" } : {}),
			});
		} else if (job?.status === "scheduled") {
			jobCenter.update(id, { status: "done", progress: 1, cancel: undefined, message: t("Scheduled for {time}", { time: scheduledTime(job.at) }), messageDetail: undefined, endedAt: Date.now() });
		} else if (job?.status === "paused") {
			jobCenter.update(id, { status: "error", cancel: undefined, message: t(job.stage), messageDetail: p.errorDetail, endedAt: Date.now() });
		} else if (job?.status === "done") {
			// (a post that finished before this page saw it run — an earlier launch — is not news any more)
			const patch: Partial<Job> = { status: "done", progress: 1, cancel: undefined, message: p.cancelWarning ? t(p.cancelWarning) : t("Posted"), messageDetail: p.stage ? t(p.stage) : undefined, endedAt: Date.now() };
			if (p.url) Object.assign(patch, { reveal: () => window.open(p.url, "_blank"), revealLabel: "Open the post" });
			jobCenter.update(id, patch);
		} else if (job?.status === "failed") {
			jobCenter.update(id, { status: "error", cancel: undefined, message: p.error ? t(p.error) : t("The post failed."), messageDetail: p.errorDetail, endedAt: Date.now(), retry: () => void shareApi.retry(p.id).catch(() => {}) });
		} else if (job?.status === "gone") {
			jobCenter.remove(id);
		}
	}
}

let timer: ReturnType<typeof setInterval> | null = null;
let watchers = 0;

/** Keeps the state fresh while something is uploading or the sheet is open (the sheet passes `fast`). */
export function watchShare(fast = false): () => void {
	watchers += fast ? 1 : 0;
	void useShare.getState().refresh();
	if (!timer) {
		timer = setInterval(() => {
			const s = useShare.getState().state;
			const busy = s?.posts.some((p) => p.state === "uploading" || p.state === "queued" || p.state === "manual" || (p.state === "scheduled" && p.at && p.at <= Date.now() + 30_000));
			if (busy || watchers > 0 || !s) void useShare.getState().refresh();
		}, 1500);
	}
	return () => {
		watchers -= fast ? 1 : 0;
	};
}
