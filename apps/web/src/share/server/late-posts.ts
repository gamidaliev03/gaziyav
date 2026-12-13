// Share → Post through Late's API: no window, no buttons to press on a site. Post now: the exported video is uploaded
// to Late once for every ticked account, then one Late post per account (its own title / caption / privacy) is
// published in the request; a row follows Late's answer (GET /v1/posts/{id}) until the platform gives the post's link.
// Schedule: the same, with Late's own scheduledFor (it goes out even while Gaziyav is closed).
import crypto from "node:crypto";
import { StudioError } from "@/studio/server/errors";
import { captionFor, type Platform, type PostText, youtubeTags, youtubeTitle } from "../caption";
import {
	evaluateScheduleLeadTime,
	isValidMediaRevision,
	lateBody,
	type LateOutcome,
	lateOutcome,
	resolvePublishIntent,
	sha256Hex,
	type TikTokChoice,
	tiktokConsentDigest,
	validateTikTokTarget,
} from "../late";
import type { ArtworkIntent, PostExtra } from "../smm/types";
import type { CancelAccountResult, Post, PublishIntent } from "../types";
import {
	Cancelled,
	classifyCreateError,
	createPost,
	deletePost,
	forgetAccounts,
	getPost,
	LateError,
	lateKey,
	retryPost,
	tiktokInfo,
	uploadFile,
	uploadVideo,
} from "./late";
import { coverInfo } from "./smm";
import {
	assertVideoLeasesValid,
	commitVideoLeases,
	probeVideoArtifactDurationSec,
	pruneVideos,
	readPosts,
	readPostsSafe,
	type StoredPost,
	videoArtifactInfo,
	videoPath,
	writePosts,
} from "./store";

type Stored = StoredPost & {
	mediaUrl?: string;
	mediaAt?: number;
	lateAttempt?: number;
	/** YouTube's cover picture once it is in Late's storage (a retry sends the very same body). */
	thumbUrl?: string;
	/** Canonical payload hash for intent deduplication. */
	payloadHash?: string;
	/** Exact Idempotency-Key frozen while commit status is ambiguous. */
	frozenKey?: string;
	/** Exact request body frozen while commit status is ambiguous. */
	frozenBody?: Record<string, unknown>;
	/** Media duration in seconds for server-side per-account TikTok validation. */
	mediaDurationSec?: number;
	/** Render variant key bound into TikTok consent digest. */
	renderVariant?: string;
	/** Authoritative saved artifact revision identity (sha256 + bytes) verified at handoff & upload. */
	mediaRevision?: string;
};

export interface LateTargetRequest {
	platform: Platform;
	accountId: string;
	accountName?: string;
	/** «Оптимизировать (Claude)»: this platform's own text (else the request's one text) and YouTube's own tags. */
	text?: PostText & { tags?: string[] };
	extra?: PostExtra;
	/** This platform's own file (its own render), else the request's video. */
	video?: string;
	/** Per-account TikTok selection & consent (never shared across accounts). */
	tiktok?: TikTokChoice;
	/** Explicit YouTube audience choice (required boolean for YouTube). */
	madeForKids?: boolean;
	/** Final media duration in seconds for server-side per-account limit validation. */
	mediaDurationSec?: number;
	/** Render variant identifier bound into the TikTok consent digest. */
	renderVariant?: string;
}

export interface LatePostRequest {
	video: string;
	project: string;
	targets: LateTargetRequest[];
	text: PostText;
	privacy?: "public" | "unlisted" | "private";
	/** Explicit publish intent union ("now" vs "schedule"); preferred over legacy `at`. */
	intent?: PublishIntent;
	/** Legacy TikTok choice fallback (single-account callers); per-target `target.tiktok` takes precedence. */
	tiktok?: TikTokChoice;
	/** Explicit YouTube audience fallback when all YouTube targets share one choice. */
	madeForKids?: boolean;
	/** Legacy schedule timestamp; converted to explicit schedule intent and never silently downgraded to now. */
	at?: number | null;
	/** Persistent client intent ID issued before export to deduplicate handoffs across retries. */
	clientIntentId?: string;
}

/** Live progress of the rows being uploaded / published (on disk only on a change of state); `cancellable` while
 *  the video or cover is still going up to Late (nothing posted yet: Cancel stops it whole). */
export const lateLive = new Map<string, { progress: number; stage?: string; cancellable?: boolean }>();
const running = new Set<string>();
/** The upload each row waits on (one for every account of a Post press): Cancel on the last of them stops it. */
const uploads = new Map<string, { ids: string[]; abort: AbortController }>();
/** Active cover-upload abort controllers keyed by post ID so cancel during cover upload aborts cleanly. */
const coverAborts = new Map<string, AbortController>();
const synced = new Map<string, number>();
/** Monotonic per-row poll invalidation epoch: incremented on cancel/retry/reschedule to drop in-flight stale GETs. */
const pollEpoch = new Map<string, number>();
/** Late keeps an upload 7 days; a retry within 6 reuses it. */
const MEDIA_DAYS = 6;

let lateClock: () => number = () => Date.now();
let retryBackoff = { busy: 8000, lost: 3000 };

export function setLateClockForTest(fn: (() => number) | null) {
	lateClock = fn ?? (() => Date.now());
}

export function setLateRetryBackoffForTest(opts: { busy?: number; lost?: number } | null) {
	retryBackoff = { busy: opts?.busy ?? 8000, lost: opts?.lost ?? 3000 };
}

export function resetLateRuntimeForTest() {
	lateLive.clear();
	running.clear();
	uploads.clear();
	coverAborts.clear();
	synced.clear();
	pollEpoch.clear();
}

const now = () => lateClock();
const bumpPollEpoch = (id: string) => {
	const next = (pollEpoch.get(id) ?? 0) + 1;
	pollEpoch.set(id, next);
	return next;
};

const find = (id: string) => readPosts().find((p) => p.id === id) as Stored | undefined;

interface PatchGuard {
	expectedRevision?: number;
	expectedOpId?: string;
	expectedRemoteId?: string;
	allowFromCancelled?: boolean;
}

function patch(id: string, change: Partial<Stored>, guard?: PatchGuard): Stored | null {
	const { posts, health } = readPostsSafe();
	if (health.status === "corrupt" || health.status === "unreadable") return null;
	const list = posts as Stored[];
	const i = list.findIndex((p) => p.id === id);
	if (i < 0) return null;
	const cur = list[i];
	if (guard?.expectedRevision !== undefined && (cur.revision ?? 0) !== guard.expectedRevision) return null;
	if (guard?.expectedOpId !== undefined && cur.opId !== guard.expectedOpId) return null;
	if (guard?.expectedRemoteId !== undefined && cur.remoteId !== guard.expectedRemoteId) return null;
	if (cur.state === "cancelled" && !guard?.allowFromCancelled) return null;
	const next: Stored = {
		...cur,
		...change,
		revision: (cur.revision ?? 0) + 1,
	};
	list[i] = next;
	writePosts(list);
	if (change.state && change.state !== "uploading") {
		lateLive.delete(id);
		pruneVideos(list);
	}
	return next;
}

const isPlatform = (p: unknown): p is Platform => p === "youtube" || p === "instagram" || p === "tiktok";

function cleanExtra(x: PostExtra, platform: Platform): PostExtra {
	const out: PostExtra = {};
	if (x.ai === true) out.ai = true;
	if (Number.isFinite(x.coverMs) && (x.coverMs as number) >= 0) out.coverMs = Math.round(x.coverMs as number);
	// Never silently strip coverImage — missing/invalid covers must pause the target rather than sending without artwork.
	if (typeof x.coverImage === "string" && x.coverImage.trim()) out.coverImage = x.coverImage.trim();
	if (typeof x.madeForKids === "boolean") out.madeForKids = x.madeForKids;
	if (x.artwork && typeof x.artwork === "object") {
		if (x.artwork.kind === "auto") {
			out.artwork = { kind: "auto" };
		} else if (x.artwork.kind === "frame") {
			const frameMs = Number.isFinite(x.artwork.frameMs) ? Math.max(0, Math.round(x.artwork.frameMs)) : 0;
			out.artwork = {
				kind: "frame",
				frameMs,
				...(typeof x.artwork.coverImage === "string" && x.artwork.coverImage.trim() ? { coverImage: x.artwork.coverImage.trim() } : {}),
				...(typeof x.artwork.checksum === "string" && x.artwork.checksum ? { checksum: x.artwork.checksum } : {}),
				...(typeof x.artwork.error === "string" && x.artwork.error.trim() ? { error: x.artwork.error.trim().slice(0, 300) } : {}),
			};
		} else if (x.artwork.kind === "custom") {
			out.artwork = {
				kind: "custom",
				coverImage: typeof x.artwork.coverImage === "string" ? x.artwork.coverImage.trim() : "",
				...(typeof x.artwork.checksum === "string" && x.artwork.checksum ? { checksum: x.artwork.checksum } : {}),
			};
		}
	} else if (platform === "youtube") {
		if (out.coverImage) {
			out.artwork = out.coverMs !== undefined ? { kind: "frame", frameMs: out.coverMs, coverImage: out.coverImage } : { kind: "custom", coverImage: out.coverImage };
		} else {
			out.artwork = { kind: "auto" };
		}
	}
	for (const k of ["category", "language", "audioLanguage"] as const) if (typeof x[k] === "string" && x[k] && (x[k] as string).length <= 12) out[k] = x[k];
	return out;
}

function targetPayloadHash(input: {
	platform: Platform;
	accountId: string;
	video: string;
	mediaRevision?: string;
	title: string;
	caption: string;
	tags: string[];
	privacy: string;
	madeForKids?: boolean;
	tiktok?: TikTokChoice;
	extra?: PostExtra;
	intent: PublishIntent;
}): string {
	return sha256Hex(
		JSON.stringify({
			platform: input.platform,
			accountId: input.accountId,
			video: input.video,
			mediaRevision: input.mediaRevision ?? null,
			title: input.title,
			caption: input.caption,
			tags: input.tags,
			privacy: input.privacy,
			madeForKids: input.madeForKids ?? null,
			tiktok: input.tiktok
				? {
						privacyLevel: input.tiktok.privacyLevel,
						allowComment: input.tiktok.allowComment,
						allowDuet: input.tiktok.allowDuet,
						allowStitch: input.tiktok.allowStitch,
						consentDigest: input.tiktok.consent?.digest ?? null,
						consentMediaRevision: input.tiktok.consent?.mediaRevision ?? null,
					}
				: null,
			extra: input.extra ?? null,
			intent: input.intent,
		}),
	);
}

/** One row per ticked account; the upload and the posts run in the background (the sheet watches the rows). */
export function createLate(req: LatePostRequest): Post[] {
	if (!lateKey()) throw new StudioError("Add your Late API key first: Settings → Share.");
	const { posts: existingPosts, health } = readPostsSafe();
	if (health.status === "corrupt" || health.status === "unreadable") {
		throw new StudioError("Post queue storage is corrupted or unreadable. Recover before creating new posts.");
	}
	const seen = new Set<string>();
	const targets = req.targets.filter((t) => isPlatform(t.platform) && t.accountId && !seen.has(t.accountId) && seen.add(t.accountId));
	if (!targets.length) throw new StudioError("Choose where to post.");

	// Explicit intent union: NEVER downgrade a schedule to "now".
	const intent = resolvePublishIntent(req.intent, req.at);
	const lead = evaluateScheduleLeadTime(intent, now());
	if (!lead.ok) {
		if (lead.reason === "horizon_too_far") throw new StudioError("Pick a time within the next 6 months.");
		throw new StudioError("Pick a time more than 1 minute from now.");
	}
	const at = lead.kind === "schedule" ? lead.scheduledFor : null;

	// Validate all video files and staging leases up front before writing any row.
	const allVideos = [req.video, ...targets.map((t) => t.video).filter((v): v is string => !!v)];
	assertVideoLeasesValid(allVideos);

	const existing = existingPosts as Stored[];
	const created: Stored[] = [];
	const returned: Stored[] = [];
	const clientIntentId = typeof req.clientIntentId === "string" && req.clientIntentId.trim() ? req.clientIntentId.trim() : undefined;

	const tiktokTargetCount = targets.filter((t) => t.platform === "tiktok").length;
	const artifactCache = new Map<string, ReturnType<typeof videoArtifactInfo>>();
	const artifactFor = (videoId: string) => {
		let info = artifactCache.get(videoId);
		if (!info) {
			info = videoArtifactInfo(videoId);
			artifactCache.set(videoId, info);
		}
		return info;
	};

	for (const t of targets) {
		const videoId = t.video || req.video;
		const title = t.platform === "youtube" ? youtubeTitle(t.text ?? req.text, req.project) : "";
		const caption = captionFor(t.text ?? req.text);
		const tags = t.platform === "youtube" ? (t.text?.tags?.length ? ownTags(t.text.tags) : youtubeTags(t.text ?? req.text)) : [];
		const privacy = req.privacy ?? "public";
		const extra = t.extra ? cleanExtra(t.extra, t.platform) : t.platform === "youtube" ? { artwork: { kind: "auto" } as ArtworkIntent } : undefined;
		const renderVariant = t.renderVariant ?? videoId;

		let madeForKids: boolean | undefined;
		if (t.platform === "youtube") {
			const explicitAudience = typeof t.madeForKids === "boolean" ? t.madeForKids : typeof extra?.madeForKids === "boolean" ? extra.madeForKids : typeof req.madeForKids === "boolean" ? req.madeForKids : undefined;
			if (typeof explicitAudience !== "boolean") {
				throw new StudioError("YouTube: choose the audience (Made for kids or Not made for kids).");
			}
			madeForKids = explicitAudience;
		}

		let tiktok: TikTokChoice | undefined;
		let mediaRevision: string | undefined;
		let effectiveDurationSec = Number.isFinite(t.mediaDurationSec) ? t.mediaDurationSec : undefined;
		if (t.platform === "tiktok") {
			// Multi-account batches must supply explicit per-account choices; never fall back to a shared req.tiktok.
			const rawChoice = t.tiktok ?? (tiktokTargetCount === 1 ? req.tiktok : undefined);
			if (!rawChoice?.privacyLevel) throw new StudioError("TikTok: choose who can watch.");
			const artifact = artifactFor(videoId);
			mediaRevision = artifact.mediaRevision;
			if (artifact.durationSec !== null) {
				effectiveDurationSec = effectiveDurationSec !== undefined ? Math.max(artifact.durationSec, effectiveDurationSec) : artifact.durationSec;
			}
			const consent = rawChoice.consent;
			const privacyLevel = String(rawChoice.privacyLevel);
			const allowComment = !!rawChoice.allowComment;
			const allowDuet = !!rawChoice.allowDuet;
			const allowStitch = !!rawChoice.allowStitch;
			const expectedDigest = tiktokConsentDigest({
				accountId: t.accountId,
				mediaRevision: artifact.mediaRevision,
				renderVariant,
				caption,
				privacyLevel,
				allowComment,
				allowDuet,
				allowStitch,
			});
			if (
				!consent ||
				consent.contentPreviewConfirmed !== true ||
				consent.expressConsentGiven !== true ||
				!isValidMediaRevision(consent.mediaRevision) ||
				consent.mediaRevision.trim() !== artifact.mediaRevision ||
				consent.digest !== expectedDigest
			) {
				throw new StudioError("TikTok: preview and confirm consent for this account.");
			}
			tiktok = {
				privacyLevel,
				allowComment,
				allowDuet,
				allowStitch,
				consent: {
					contentPreviewConfirmed: true,
					expressConsentGiven: true,
					mediaRevision: artifact.mediaRevision,
					digest: expectedDigest,
				},
			};
		}

		const hash = targetPayloadHash({
			platform: t.platform,
			accountId: t.accountId,
			video: videoId,
			mediaRevision,
			title,
			caption,
			tags,
			privacy,
			madeForKids,
			tiktok,
			extra,
			intent,
		});

		// Deduplicate handoffs by (clientIntentId, accountId, payloadHash).
		if (clientIntentId) {
			const prior = existing.find(
				(row) => row.clientIntentId === clientIntentId && row.accountId === t.accountId && row.state !== "cancelled" && !(row.state === "failed" && !row.ambiguousCommit),
			);
			if (prior) {
				if (prior.payloadHash && prior.payloadHash !== hash) {
					throw new StudioError("The post details changed since the previous attempt. Confirm as a new post to continue.");
				}
				returned.push(prior);
				continue;
			}
		}

		const row: Stored = {
			id: crypto.randomUUID(),
			platform: t.platform,
			video: videoId,
			project: req.project.slice(0, 200),
			title,
			caption,
			tags,
			privacy,
			at,
			intent,
			...(madeForKids !== undefined ? { madeForKids } : {}),
			native: false,
			state: "uploading",
			progress: 0,
			stage: "Uploading the video to Late",
			via: "late",
			accountId: t.accountId,
			accountName: (t.accountName ?? "").slice(0, 120) || undefined,
			tiktok,
			...(extra ? { extra } : {}),
			revision: 1,
			opId: crypto.randomUUID(),
			...(clientIntentId ? { clientIntentId } : {}),
			payloadHash: hash,
			...(effectiveDurationSec !== undefined ? { mediaDurationSec: effectiveDurationSec } : {}),
			renderVariant,
			...(mediaRevision ? { mediaRevision } : {}),
			createdAt: now(),
		};
		created.push(row);
		returned.push(row);
	}

	if (created.length) {
		writePosts([...created, ...existing]);
		// Atomically transition staging leases into committed row references after rows are persisted.
		commitVideoLeases(created.map((m) => m.video));
		// One upload per file: the accounts that share a render share its upload.
		const byVideo = new Map<string, string[]>();
		for (const m of created) byVideo.set(m.video, [...(byVideo.get(m.video) ?? []), m.id]);
		for (const ids of byVideo.values()) void runGroup(ids);
	}
	return returned;
}

/** YouTube's tags as written: each up to 100 characters, 500 in all (a tag with a space counts its quotes). */
function ownTags(list: string[]): string[] {
	const out: string[] = [];
	let total = 0;
	for (const raw of list.map((x) => String(x).replace(/^#/, "").replace(/[<>,]/g, "").trim().slice(0, 100)).filter(Boolean)) {
		total += raw.length + (raw.includes(" ") ? 2 : 0) + (out.length ? 1 : 0);
		if (total > 500) break;
		out.push(raw);
	}
	return out;
}

/**
 * Failure handler separating definitive provider rejections from ambiguous commits.
 * Only a definitive rejection advances `lateAttempt` (recording an audit entry); ambiguous commits keep
 * the idempotency key and request body frozen so retries safely reconcile without duplicating posts.
 */
function failed(
	id: string,
	error: unknown,
	ctx?: { opId?: string; key?: string; body?: Record<string, unknown>; beforeCreate?: boolean },
) {
	if (error instanceof Cancelled) return;
	const p = find(id);
	if (!p || p.state !== "uploading") return;
	if (ctx?.opId && p.opId !== ctx.opId) return;
	const isLate = error instanceof LateError;
	if (isLate && (error.status === 401 || error.status === 403 || error.status === 404)) forgetAccounts();

	// Failures before createPost (upload / validation) never created a remote post; keep attempt unchanged.
	if (ctx?.beforeCreate) {
		patch(
			id,
			{
				state: "failed",
				error: (error as Error)?.message || "The post failed.",
				errorDetail: isLate ? error.detail : undefined,
				stage: undefined,
				cancellable: false,
				finishedAt: now(),
			},
			ctx.opId ? { expectedOpId: ctx.opId } : undefined,
		);
		return;
	}

	const errClass = classifyCreateError(error);
	if (errClass === "ambiguous_commit") {
		const frozenKey = ctx?.key ?? p.frozenKey ?? `gaziyav-${p.id}-${p.lateAttempt ?? 0}`;
		const frozenBody = ctx?.body ?? p.frozenBody;
		patch(
			id,
			{
				state: "failed",
				error:
					isLate && error.status === 409
						? "The provider is still processing the previous attempt. Press Retry to safely reconcile."
						: "Publication status is unknown (the provider's reply was lost or unreadable). Press Retry to check without duplicating.",
				errorDetail: isLate ? error.detail : (error as Error)?.message,
				stage: undefined,
				cancellable: false,
				finishedAt: now(),
				ambiguousCommit: true,
				frozenKey,
				...(frozenBody ? { frozenBody } : {}),
				// NEVER advance lateAttempt on an ambiguous commit.
				lateAttempt: p.lateAttempt ?? 0,
			},
			ctx?.opId ? { expectedOpId: ctx.opId } : undefined,
		);
		return;
	}

	// Definitive rejection: record audit link to rejected attempt and advance lateAttempt.
	const rejectedKey = ctx?.key ?? `gaziyav-${p.id}-${p.lateAttempt ?? 0}`;
	const rejected = [
		...(p.rejectedAttempts ?? []),
		{
			attempt: p.lateAttempt ?? 0,
			key: rejectedKey,
			at: now(),
			reason: (error as Error)?.message,
			...(isLate ? { status: error.status } : {}),
		},
	];
	patch(
		id,
		{
			state: "failed",
			error: (error as Error)?.message || "The post failed.",
			errorDetail: isLate ? error.detail : undefined,
			stage: undefined,
			cancellable: false,
			finishedAt: now(),
			ambiguousCommit: false,
			frozenKey: undefined,
			frozenBody: undefined,
			rejectedAttempts: rejected,
			lateAttempt: (p.lateAttempt ?? 0) + 1,
		},
		ctx?.opId ? { expectedOpId: ctx.opId } : undefined,
	);
}

function apply(id: string, o: LateOutcome, guard?: PatchGuard) {
	const p = find(id);
	if (!p) return;
	if (p.state === "cancelled" && !guard?.allowFromCancelled) return;
	if (guard?.expectedRevision !== undefined && (p.revision ?? 0) !== guard.expectedRevision) return;
	if (guard?.expectedOpId !== undefined && p.opId !== guard.expectedOpId) return;
	if (guard?.expectedRemoteId !== undefined && p.remoteId !== guard.expectedRemoteId) return;

	if (o.state === "failed" && /sign-in has expired/.test(o.error ?? "")) forgetAccounts();
	if (o.state === "uploading") {
		lateLive.set(id, { progress: 0.9, stage: o.stage });
		if (o.remoteId && o.remoteId !== p.remoteId) patch(id, { remoteId: o.remoteId, ambiguousCommit: false, frozenKey: undefined, frozenBody: undefined }, guard);
		return;
	}
	const rejected =
		o.state === "failed"
			? [
					...(p.rejectedAttempts ?? []),
					{
						attempt: p.lateAttempt ?? 0,
						key: p.frozenKey ?? `gaziyav-${p.id}-${p.lateAttempt ?? 0}`,
						at: now(),
						reason: o.error,
					},
				]
			: p.rejectedAttempts;
	patch(
		id,
		{
			state: o.state,
			remoteId: o.remoteId ?? p.remoteId,
			...(o.confirmedScheduledFor !== undefined ? { confirmedScheduledFor: o.confirmedScheduledFor } : {}),
			progress: o.state === "done" ? 1 : p.progress,
			url: o.url ?? p.url,
			stage: o.stage,
			cancellable: false,
			error: o.state === "failed" ? (o.error ?? "The post failed.") : undefined,
			errorDetail: o.state === "failed" ? o.detail : undefined,
			finishedAt: o.state === "scheduled" ? undefined : now(),
			ambiguousCommit: false,
			frozenKey: undefined,
			frozenBody: undefined,
			rejectedAttempts: rejected,
			lateAttempt: o.state === "failed" ? (p.lateAttempt ?? 0) + 1 : p.lateAttempt,
		},
		guard,
	);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Validates each TikTok target server-side against live account capabilities, saved artifact identity, actual duration, and consent digest BEFORE uploading. */
async function validateTikTokTargetsBeforeUpload(ids: string[], opById: Map<string, string>): Promise<string[]> {
	const ready: string[] = [];
	const artifactCache = new Map<string, { info: ReturnType<typeof videoArtifactInfo>; durationSec: number | null }>();
	for (const id of ids) {
		const p = find(id);
		const opId = opById.get(id);
		if (!p || p.state !== "uploading" || (opId && p.opId !== opId)) continue;
		if (p.platform !== "tiktok" || (p.ambiguousCommit && p.frozenKey && p.frozenBody)) {
			ready.push(id);
			continue;
		}
		if (!p.accountId) {
			failed(id, new StudioError("TikTok: missing account ID."), { opId, beforeCreate: true });
			continue;
		}
		try {
			let cached = artifactCache.get(p.video);
			if (!cached) {
				const info = videoArtifactInfo(p.video);
				const durationSec = await probeVideoArtifactDurationSec(info.path);
				cached = { info, durationSec };
				artifactCache.set(p.video, cached);
			}
			const caps = await tiktokInfo(p.accountId);
			let effectiveDurationSec: number | null;
			if (cached.durationSec !== null) {
				effectiveDurationSec =
					p.mediaDurationSec !== undefined && Number.isFinite(p.mediaDurationSec)
						? Math.max(cached.durationSec, p.mediaDurationSec)
						: cached.durationSec;
			} else if (process.env.STUDIO_TEST !== "1" && caps.maxSeconds != null) {
				failed(id, new StudioError("TikTok: could not verify the saved video duration."), { opId, beforeCreate: true });
				continue;
			} else {
				effectiveDurationSec = p.mediaDurationSec ?? null;
			}
			const check = validateTikTokTarget(p.tiktok, caps, effectiveDurationSec, {
				accountId: p.accountId,
				mediaRevision: cached.info.mediaRevision,
				renderVariant: p.renderVariant ?? p.video,
				caption: p.caption,
			});
			if (!check.ok) {
				failed(id, new StudioError(check.reasons.join(" ")), { opId, beforeCreate: true });
				continue;
			}
			ready.push(id);
		} catch (error) {
			failed(id, error, { opId, beforeCreate: true });
		}
	}
	return ready;
}

async function runGroup(ids: string[]) {
	const first = find(ids[0]);
	if (!first) return;
	const opById = new Map<string, string>();
	const group = { ids, abort: new AbortController() };
	for (const id of ids) {
		running.add(id);
		const row = find(id);
		if (row?.opId) opById.set(id, row.opId);
		uploads.set(id, group);
		lateLive.set(id, { progress: 0.02, stage: "Uploading the video to Late", cancellable: true });
	}
	try {
		// Server-side per-account TikTok validation BEFORE uploading any video bytes.
		const validIds = await validateTikTokTargetsBeforeUpload(ids, opById);
		for (const id of ids) if (!validIds.includes(id) && uploads.get(id) === group) uploads.delete(id);
		if (!validIds.length) return;
		group.ids = validIds;

		const leadRow = find(validIds[0]);
		if (!leadRow) return;

		// If every active row in this group is replaying a frozen ambiguous commit body, skip re-uploading.
		const allFrozen = validIds.every((id) => {
			const r = find(id);
			return !!(r?.ambiguousCommit && r.frozenKey && r.frozenBody);
		});

		let media = leadRow.mediaUrl && leadRow.mediaAt && now() - leadRow.mediaAt < MEDIA_DAYS * 86400_000 ? leadRow.mediaUrl : undefined;
		if (!media && !allFrozen) {
			const file = videoPath(leadRow.video);
			const live = (progress: number) => {
				// (a row cancelled meanwhile keeps its own state: no live line for it)
				for (const id of validIds) if (uploads.get(id) === group) lateLive.set(id, { progress, stage: "Uploading the video to Late", cancellable: true });
			};
			live(0.02);
			media = await uploadVideo(file, (p) => live(0.02 + p * 0.68), group.abort.signal);
			for (const id of validIds) uploads.delete(id);
			// Kept before the post is made: a retry or reschedule reuses this upload.
			const uploadedAt = now();
			for (const id of validIds) {
				const opId = opById.get(id);
				patch(id, { mediaUrl: media, mediaAt: uploadedAt }, opId ? { expectedOpId: opId } : undefined);
			}
		} else {
			for (const id of validIds) uploads.delete(id);
		}
		const url = media ?? "";
		await Promise.all(
			validIds.map((id) => {
				const opId = opById.get(id);
				return publish(id, url, opId).catch((error) => failed(id, error, { opId, beforeCreate: false }));
			}),
		);
	} catch (error) {
		for (const id of group.ids) failed(id, error, { opId: opById.get(id), beforeCreate: true });
	} finally {
		for (const id of ids) {
			running.delete(id);
			if (uploads.get(id) === group) uploads.delete(id);
		}
	}
}

function youtubeNeedsCover(p: Stored): { required: boolean; coverId?: string; expectedChecksum?: string; preparationError?: string } {
	if (p.platform !== "youtube") return { required: false };
	const artwork = p.extra?.artwork;
	if (artwork?.kind === "auto") return { required: false };
	if (artwork?.kind === "custom") return { required: true, coverId: artwork.coverImage || p.extra?.coverImage, expectedChecksum: artwork.checksum };
	if (artwork?.kind === "frame") {
		return {
			required: true,
			coverId: artwork.coverImage || p.extra?.coverImage,
			expectedChecksum: artwork.checksum,
			preparationError: artwork.error,
		};
	}
	if (p.extra?.coverImage) return { required: true, coverId: p.extra.coverImage };
	return { required: false };
}

async function publish(id: string, mediaUrl: string, opId?: string) {
	let p = find(id);
	if (!p || p.state !== "uploading") return;
	if (opId && p.opId !== opId) return;

	// Replay a frozen ambiguous commit using the EXACT frozen key & request body.
	if (p.ambiguousCommit && p.frozenKey && p.frozenBody) {
		const intent = resolvePublishIntent(p.intent, p.at);
		lateLive.set(id, { progress: 0.8, stage: "Reconciling previous publish attempt" });
		await dispatchCreate(id, p.platform, intent, p.frozenBody, p.frozenKey, opId);
		return;
	}

	const intent = resolvePublishIntent(p.intent, p.at);

	// 1. YouTube cover preparation (never silently dropped; cancellable; pauses target on missing/invalid/failed upload).
	let thumbUrl = p.thumbUrl;
	const coverReq = youtubeNeedsCover(p);
	if (coverReq.required && !thumbUrl) {
		const info = coverReq.coverId ? coverInfo(coverReq.coverId) : null;
		const checksumMismatch = !!(info && coverReq.expectedChecksum && info.checksum !== coverReq.expectedChecksum);
		if (!info || checksumMismatch) {
			patch(
				id,
				{
					state: "paused",
					pauseReason: "cover_failed",
					stage: "YouTube cover missing or invalid",
					error: checksumMismatch
						? "Selected YouTube cover checksum did not match. Retry cover or continue without cover."
						: "Selected YouTube cover is missing or unreadable. Retry cover or continue without cover.",
					...(coverReq.preparationError ? { errorDetail: coverReq.preparationError } : {}),
					cancellable: false,
				},
				opId ? { expectedOpId: opId } : undefined,
			);
			return;
		}
		const coverAbort = new AbortController();
		coverAborts.set(id, coverAbort);
		lateLive.set(id, { progress: 0.72, stage: "Uploading YouTube cover", cancellable: true });
		try {
			thumbUrl = await uploadFile(info.path, "image/jpeg", "cover.jpg", () => {}, coverAbort.signal);
		} catch (error) {
			coverAborts.delete(id);
			if (error instanceof Cancelled || coverAbort.signal.aborted) return;
			patch(
				id,
				{
					state: "paused",
					pauseReason: "cover_failed",
					stage: "YouTube cover upload failed",
					error: "YouTube cover upload failed. Retry cover or continue without cover.",
					errorDetail: error instanceof LateError ? error.detail : (error as Error)?.message,
					cancellable: false,
				},
				opId ? { expectedOpId: opId } : undefined,
			);
			return;
		} finally {
			coverAborts.delete(id);
		}
		const afterCover = patch(id, { thumbUrl }, opId ? { expectedOpId: opId } : undefined);
		if (!afterCover || afterCover.state !== "uploading") return;
		p = afterCover;
	}

	// Re-check row state after cover upload (cancel during cover upload must send zero create requests).
	p = find(id);
	if (!p || p.state !== "uploading" || (opId && p.opId !== opId)) return;

	// 2. Revalidate provider lead time AFTER video upload and cover preparation.
	if (intent.kind === "schedule") {
		const lead = evaluateScheduleLeadTime(intent, now());
		if (!lead.ok) {
			patch(
				id,
				{
					state: "paused",
					pauseReason: "schedule_lead_time",
					stage: "Scheduled time is too close — reschedule or publish now",
					error: "Scheduled time is now 60 seconds or less away. Reschedule for a later time or explicitly choose Publish now.",
					cancellable: false,
				},
				opId ? { expectedOpId: opId } : undefined,
			);
			return;
		}
	}

	lateLive.set(id, {
		progress: 0.75,
		stage: intent.kind === "schedule" ? "Scheduling on Late" : "Publishing on the platform",
		cancellable: false,
	});

	const madeForKids = typeof p.madeForKids === "boolean" ? p.madeForKids : typeof p.extra?.madeForKids === "boolean" ? p.extra.madeForKids : undefined;
	const body = lateBody(
		{
			platform: p.platform,
			accountId: p.accountId ?? "",
			title: p.title,
			caption: p.caption,
			tags: p.tags ?? [],
			privacy: p.privacy,
			madeForKids,
			artwork: p.extra?.artwork,
			tiktok: p.tiktok,
			extra: p.extra,
			thumbnail: thumbUrl,
		},
		mediaUrl,
		intent,
	);
	const key = `gaziyav-${p.id}-${p.lateAttempt ?? 0}`;
	await dispatchCreate(id, p.platform, intent, body, key, opId);
}

async function dispatchCreate(
	id: string,
	platform: Platform,
	intent: PublishIntent,
	body: Record<string, unknown>,
	key: string,
	opId?: string,
) {
	for (let attempt = 1; ; attempt++) {
		const cur = find(id);
		if (!cur || cur.state !== "uploading" || (opId && cur.opId !== opId)) return;
		try {
			const r = await createPost(body, key);
			apply(
				id,
				r.post ? lateOutcome(r.post, platform, intent) : { state: "failed", error: "The post failed.", detail: r.error },
				opId ? { expectedOpId: opId } : undefined,
			);
			return;
		} catch (error) {
			// The same key is still being processed (409 idempotency_conflict), or the answer was lost: ask again with the SAME key & body.
			const busy = error instanceof LateError && error.status === 409 && /idempotency/i.test(error.code ?? "");
			const lost = !(error instanceof LateError);
			if (attempt < 4 && (busy || lost)) {
				await sleep(busy ? retryBackoff.busy : retryBackoff.lost);
				continue;
			}
			failed(id, error, { opId, key, body });
			return;
		}
	}
}

/** Follows Late's posts the rows wait on (guarded by revision, remoteId, opId, and poll epoch). */
export function syncLate() {
	const currentNow = now();
	for (const p of readPosts() as Stored[]) {
		if (p.via !== "late" || !p.remoteId || running.has(p.id)) continue;
		const waiting =
			p.state === "uploading" ||
			p.state === "cancelling" ||
			(p.state === "scheduled" && !!p.at && p.at <= currentNow + 30_000) ||
			(p.state === "done" && !p.url && currentNow - (p.finishedAt ?? 0) < 3600_000);
		if (!waiting) continue;
		const gap = p.state === "done" ? 20_000 : 4000;
		if (currentNow - (synced.get(p.id) ?? 0) < gap) continue;
		synced.set(p.id, currentNow);
		const captured = {
			id: p.id,
			remoteId: p.remoteId,
			revision: p.revision ?? 0,
			opId: p.opId,
			epoch: pollEpoch.get(p.id) ?? 0,
			platform: p.platform,
			state: p.state,
			intent: resolvePublishIntent(p.intent, p.at),
		};
		void getPost(captured.remoteId)
			.then((post) => {
				const cur = find(captured.id);
				if (!cur) return;
				// Reject stale replies whose poll epoch, revision, remoteId, or opId no longer match.
				if ((pollEpoch.get(captured.id) ?? 0) !== captured.epoch) return;
				if ((cur.revision ?? 0) !== captured.revision || cur.remoteId !== captured.remoteId || cur.opId !== captured.opId) return;
				// Cancelled is authoritative and can never revert from a delayed GET.
				if (cur.state === "cancelled") return;
				if (!post) return;
				const o = lateOutcome(post, captured.platform, captured.intent);
				if (cur.state === "done") {
					if (o.url) patch(captured.id, { url: o.url, stage: undefined }, { expectedRevision: captured.revision, expectedOpId: captured.opId, expectedRemoteId: captured.remoteId });
					return;
				}
				if (cur.state === "cancelling") {
					if (o.state === "cancelled") {
						patch(
							captured.id,
							{ state: "cancelled", cancelState: "cancelled", cancelWarning: undefined, stage: undefined, finishedAt: now() },
							{ expectedRevision: captured.revision, expectedOpId: captured.opId, expectedRemoteId: captured.remoteId },
						);
						return;
					}
					if (o.state === "done") {
						patch(
							captured.id,
							{
								state: "done",
								progress: 1,
								url: o.url ?? cur.url,
								stage: o.stage,
								cancelState: "too_late",
								cancelWarning: "This account was already published before cancellation completed.",
								finishedAt: now(),
							},
							{ expectedRevision: captured.revision, expectedOpId: captured.opId, expectedRemoteId: captured.remoteId },
						);
					}
					return;
				}
				apply(captured.id, o, { expectedRevision: captured.revision, expectedOpId: captured.opId, expectedRemoteId: captured.remoteId });
			})
			.catch((error) => {
				// Reconcile a 404 on a cancelling row as confirmed deletion.
				if (captured.state === "cancelling" && error instanceof LateError && error.status === 404) {
					const cur = find(captured.id);
					if (!cur || (pollEpoch.get(captured.id) ?? 0) !== captured.epoch || (cur.revision ?? 0) !== captured.revision || cur.opId !== captured.opId) return;
					patch(
						captured.id,
						{ state: "cancelled", cancelState: "cancelled", cancelWarning: undefined, stage: undefined, finishedAt: now() },
						{ expectedRevision: captured.revision, expectedOpId: captured.opId, expectedRemoteId: captured.remoteId },
					);
				}
			});
	}
}

/** Reschedules a lead-time-paused or failed scheduled post, reusing the retained upload. */
export async function rescheduleLate(id: string, scheduledFor: number) {
	const p = find(id);
	if (!p || (p.state !== "paused" && p.state !== "failed")) {
		throw new StudioError("Only a paused or failed post can be rescheduled.");
	}
	if (!lateKey()) throw new StudioError("Add your Late API key first: Settings → Share.");
	const intent: PublishIntent = { kind: "schedule", scheduledFor: Math.round(scheduledFor) };
	const lead = evaluateScheduleLeadTime(intent, now());
	if (!lead.ok || lead.kind !== "schedule") {
		if (!lead.ok && lead.reason === "horizon_too_far") throw new StudioError("Pick a time within the next 6 months.");
		throw new StudioError("Pick a time more than 1 minute from now.");
	}
	const mediaOk = p.mediaUrl && p.mediaAt && now() - p.mediaAt < MEDIA_DAYS * 86400_000;
	if (!mediaOk) videoPath(p.video);
	bumpPollEpoch(id);
	const nextOpId = crypto.randomUUID();
	patch(id, {
		state: "uploading",
		intent,
		at: lead.scheduledFor,
		pauseReason: undefined,
		error: undefined,
		errorDetail: undefined,
		stage: "Scheduling on Late",
		progress: 0.75,
		finishedAt: undefined,
		ambiguousCommit: false,
		frozenKey: undefined,
		frozenBody: undefined,
		opId: nextOpId,
	});
	lateLive.set(id, { progress: 0.75, stage: "Scheduling on Late" });
	void runGroup([id]);
}

/** Explicitly switches a schedule-paused post to immediate publication ("now" intent), reusing the retained upload. */
export async function publishNowLate(id: string, confirm: boolean) {
	if (confirm !== true) throw new StudioError("Explicit confirmation is required to publish immediately.");
	const p = find(id);
	if (!p || p.state !== "paused" || p.pauseReason !== "schedule_lead_time") {
		throw new StudioError("Only a post paused for schedule lead time can be switched to Publish now.");
	}
	if (!lateKey()) throw new StudioError("Add your Late API key first: Settings → Share.");
	const mediaOk = p.mediaUrl && p.mediaAt && now() - p.mediaAt < MEDIA_DAYS * 86400_000;
	if (!mediaOk) videoPath(p.video);
	bumpPollEpoch(id);
	const nextOpId = crypto.randomUUID();
	patch(id, {
		state: "uploading",
		intent: { kind: "now" },
		at: null,
		pauseReason: undefined,
		error: undefined,
		errorDetail: undefined,
		stage: "Publishing on the platform",
		progress: 0.75,
		finishedAt: undefined,
		ambiguousCommit: false,
		frozenKey: undefined,
		frozenBody: undefined,
		opId: nextOpId,
	});
	lateLive.set(id, { progress: 0.75, stage: "Publishing on the platform" });
	void runGroup([id]);
}

/** Retries uploading the selected (or replacement) YouTube cover on a cover-paused post, reusing the retained video upload. */
export async function retryCoverLate(id: string, coverImage?: string) {
	const p = find(id);
	if (!p || p.state !== "paused" || p.pauseReason !== "cover_failed") {
		throw new StudioError("Only a post paused for a cover failure can retry its cover.");
	}
	if (!lateKey()) throw new StudioError("Add your Late API key first: Settings → Share.");
	const mediaOk = p.mediaUrl && p.mediaAt && now() - p.mediaAt < MEDIA_DAYS * 86400_000;
	if (!mediaOk) videoPath(p.video);
	bumpPollEpoch(id);
	const nextOpId = crypto.randomUUID();
	const nextExtra: PostExtra = { ...(p.extra ?? {}) };
	if (typeof coverImage === "string" && coverImage.trim()) {
		const cleanId = coverImage.trim();
		const info = coverInfo(cleanId);
		nextExtra.coverImage = cleanId;
		nextExtra.artwork =
			p.extra?.artwork?.kind === "frame"
				? { kind: "frame", frameMs: p.extra.artwork.frameMs, coverImage: cleanId, ...(info ? { checksum: info.checksum } : {}) }
				: { kind: "custom", coverImage: cleanId, ...(info ? { checksum: info.checksum } : {}) };
	}
	patch(id, {
		state: "uploading",
		pauseReason: undefined,
		error: undefined,
		errorDetail: undefined,
		extra: nextExtra,
		thumbUrl: undefined,
		stage: "Uploading YouTube cover",
		progress: 0.72,
		finishedAt: undefined,
		opId: nextOpId,
	});
	lateLive.set(id, { progress: 0.72, stage: "Uploading YouTube cover", cancellable: true });
	void runGroup([id]);
}

/** Explicitly continues publishing a cover-paused YouTube post without custom artwork (switches artwork intent to auto). */
export async function continueWithoutCoverLate(id: string, confirm: boolean) {
	if (confirm !== true) throw new StudioError("Explicit confirmation is required to continue without a cover.");
	const p = find(id);
	if (!p || p.state !== "paused" || p.pauseReason !== "cover_failed") {
		throw new StudioError("Only a post paused for a cover failure can continue without cover.");
	}
	if (!lateKey()) throw new StudioError("Add your Late API key first: Settings → Share.");
	const mediaOk = p.mediaUrl && p.mediaAt && now() - p.mediaAt < MEDIA_DAYS * 86400_000;
	if (!mediaOk) videoPath(p.video);
	bumpPollEpoch(id);
	const nextOpId = crypto.randomUUID();
	const nextExtra: PostExtra = { ...(p.extra ?? {}), artwork: { kind: "auto" } };
	delete nextExtra.coverImage;
	patch(id, {
		state: "uploading",
		pauseReason: undefined,
		error: undefined,
		errorDetail: undefined,
		extra: nextExtra,
		thumbUrl: undefined,
		stage: "Publishing on the platform",
		progress: 0.75,
		finishedAt: undefined,
		opId: nextOpId,
	});
	lateLive.set(id, { progress: 0.75, stage: "Publishing on the platform" });
	void runGroup([id]);
}

/** Retry: Late's own retry for a post it has; frozen idempotent replay for ambiguous commits; otherwise the same flow. */
export async function retryLate(id: string) {
	const p = find(id);
	if (!p || p.state !== "failed") throw new StudioError("Only a failed post can be tried again.");
	if (!lateKey()) throw new StudioError("Add your Late API key first: Settings → Share.");
	const hasFrozen = !!(p.ambiguousCommit && p.frozenKey && p.frozenBody);
	const mediaOk = hasFrozen || (p.mediaUrl && p.mediaAt && now() - p.mediaAt < MEDIA_DAYS * 86400_000);
	if (!mediaOk) videoPath(p.video);
	bumpPollEpoch(id);
	const nextOpId = crypto.randomUUID();
	patch(id, {
		state: "uploading",
		error: undefined,
		errorDetail: undefined,
		stage: hasFrozen ? "Reconciling previous publish attempt" : "Publishing on the platform",
		progress: 0.75,
		finishedAt: undefined,
		opId: nextOpId,
	});
	lateLive.set(id, { progress: 0.75, stage: hasFrozen ? "Reconciling previous publish attempt" : "Publishing on the platform" });
	if (p.remoteId) {
		running.add(id);
		const intent = resolvePublishIntent(p.intent, p.at);
		const run = p.ambiguousCommit
			? getPost(p.remoteId).then((post) => apply(id, post ? lateOutcome(post, p.platform, intent) : { state: "failed", error: "The post failed." }, { expectedOpId: nextOpId }))
			: retryPost(p.remoteId).then((post) => apply(id, post ? lateOutcome(post, p.platform, intent) : { state: "failed", error: "The post failed." }, { expectedOpId: nextOpId }));
		void run
			.catch((error) => {
				// Late can't retry this one (its state, or it's gone): record rejection audit and start a fresh attempt.
				if (!p.ambiguousCommit && error instanceof LateError && (error.status === 400 || error.status === 404)) {
					const cur = find(id);
					const rejected = [
						...(cur?.rejectedAttempts ?? []),
						{ attempt: cur?.lateAttempt ?? 0, key: `gaziyav-${id}-${cur?.lateAttempt ?? 0}`, at: now(), reason: error.message, status: error.status },
					];
					patch(id, { remoteId: undefined, rejectedAttempts: rejected, lateAttempt: (cur?.lateAttempt ?? 0) + 1 }, { expectedOpId: nextOpId });
					running.delete(id);
					return runGroup([id]);
				}
				failed(id, error, { opId: nextOpId });
			})
			.finally(() => running.delete(id));
		return;
	}
	void runGroup([id]);
}

/**
 * Authoritative cancellation for one account: invalidates active polls, tracks cancelling / cancelled / too_late /
 * confirmation_unknown, reconciles ambiguous DELETE outcomes with a fresh status lookup, and preserves late published URLs.
 */
export async function cancelLate(id: string): Promise<CancelAccountResult> {
	bumpPollEpoch(id);
	const p = find(id);
	const group = uploads.get(id);
	const coverAbort = coverAborts.get(id);

	if (p?.state === "uploading" && (group || coverAbort)) {
		if (group) {
			uploads.delete(id);
			if (!group.ids.some((other) => uploads.get(other) === group)) group.abort.abort();
		}
		if (coverAbort) {
			coverAborts.delete(id);
			coverAbort.abort();
		}
		patch(id, {
			state: "cancelled",
			cancelState: "cancelled",
			cancelWarning: undefined,
			cancellable: false,
			stage: undefined,
			opId: crypto.randomUUID(),
			finishedAt: now(),
		});
		return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
	}
	if (p?.state === "uploading") {
		throw new StudioError("It is already being published on the platform: it can't be stopped now.");
	}
	if (p?.state === "paused") {
		patch(id, {
			state: "cancelled",
			cancelState: "cancelled",
			cancelWarning: undefined,
			pauseReason: undefined,
			stage: undefined,
			opId: crypto.randomUUID(),
			finishedAt: now(),
		});
		return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
	}
	if (!p || (p.state !== "scheduled" && p.state !== "cancelling")) {
		throw new StudioError("Only a post that hasn't started can be cancelled.");
	}

	const cancelOpId = crypto.randomUUID();
	const entered = patch(id, {
		state: "cancelling",
		cancelState: "cancelling",
		stage: "Cancelling on Late",
		opId: cancelOpId,
	});
	if (!entered) {
		const latest = find(id);
		if (latest?.state === "cancelled") {
			return { postId: latest.id, accountId: latest.accountId, accountName: latest.accountName, platform: latest.platform, outcome: "cancelled" };
		}
		throw new StudioError("Only a post that hasn't started can be cancelled.");
	}
	const cancellingRev = entered.revision ?? 0;

	if (!p.remoteId) {
		patch(
			id,
			{ state: "cancelled", cancelState: "cancelled", cancelWarning: undefined, stage: undefined, finishedAt: now() },
			{ expectedRevision: cancellingRev, expectedOpId: cancelOpId },
		);
		return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
	}

	try {
		await deletePost(p.remoteId);
		bumpPollEpoch(id);
		patch(
			id,
			{ state: "cancelled", cancelState: "cancelled", cancelWarning: undefined, stage: undefined, finishedAt: now() },
			{ expectedRevision: cancellingRev, expectedOpId: cancelOpId, expectedRemoteId: p.remoteId },
		);
		return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
	} catch (deleteError) {
		// Reconcile ambiguous or failed DELETE with a fresh provider status lookup.
		const errMsg = (deleteError as Error)?.message || "Cancellation could not be confirmed.";
		try {
			const remote = await getPost(p.remoteId);
			bumpPollEpoch(id);
			const intent = resolvePublishIntent(p.intent, p.at);
			if (remote) {
				const o = lateOutcome(remote, p.platform, intent);
				if (o.state === "cancelled") {
					patch(
						id,
						{ state: "cancelled", cancelState: "cancelled", cancelWarning: undefined, stage: undefined, finishedAt: now() },
						{ expectedRevision: cancellingRev, expectedOpId: cancelOpId, expectedRemoteId: p.remoteId },
					);
					return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
				}
				if (o.state === "done") {
					const warning = "This account was already published before cancellation completed.";
					patch(
						id,
						{
							state: "done",
							progress: 1,
							url: o.url ?? p.url,
							stage: o.stage,
							cancelState: "too_late",
							cancelWarning: warning,
							finishedAt: now(),
						},
						{ expectedRevision: cancellingRev, expectedOpId: cancelOpId, expectedRemoteId: p.remoteId },
					);
					return {
						postId: p.id,
						accountId: p.accountId,
						accountName: p.accountName,
						platform: p.platform,
						outcome: "too_late",
						url: o.url ?? p.url,
						error: warning,
					};
				}
			}
			const warning = "Cancellation was not confirmed by the provider. The post may still be scheduled.";
			patch(
				id,
				{
					state: "cancelling",
					cancelState: "confirmation_unknown",
					cancelWarning: warning,
					error: errMsg,
					stage: "Cancellation unconfirmed",
				},
				{ expectedRevision: cancellingRev, expectedOpId: cancelOpId, expectedRemoteId: p.remoteId },
			);
			return {
				postId: p.id,
				accountId: p.accountId,
				accountName: p.accountName,
				platform: p.platform,
				outcome: "confirmation_unknown",
				error: errMsg,
			};
		} catch (lookupError) {
			if (lookupError instanceof LateError && lookupError.status === 404) {
				bumpPollEpoch(id);
				patch(
					id,
					{ state: "cancelled", cancelState: "cancelled", cancelWarning: undefined, stage: undefined, finishedAt: now() },
					{ expectedRevision: cancellingRev, expectedOpId: cancelOpId, expectedRemoteId: p.remoteId },
				);
				return { postId: p.id, accountId: p.accountId, accountName: p.accountName, platform: p.platform, outcome: "cancelled" };
			}
			const warning = "Cancellation could not be confirmed because the provider did not respond. Retry cancel or check status.";
			patch(
				id,
				{
					state: "cancelling",
					cancelState: "confirmation_unknown",
					cancelWarning: warning,
					error: errMsg,
					stage: "Cancellation unconfirmed",
				},
				{ expectedRevision: cancellingRev, expectedOpId: cancelOpId, expectedRemoteId: p.remoteId },
			);
			return {
				postId: p.id,
				accountId: p.accountId,
				accountName: p.accountName,
				platform: p.platform,
				outcome: "confirmation_unknown",
				error: errMsg,
			};
		}
	}
}
