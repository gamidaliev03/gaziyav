// Share → Post through Late (getlate.dev, now Zernio): one REST API over YouTube, Instagram and TikTok, the accounts
// connected through each platform's own sign-in (Late's audited apps). Pure: the request a post becomes, and what
// Late's answer means for the post's row. Fields and values are the ones in Late's API reference
// (https://zernio.com/openapi.json: POST /v1/posts, Post, PlatformTarget, YouTubePlatformData, TikTokPlatformData).
import type { Platform } from "./caption";
import type { ArtworkIntent, PostExtra } from "./smm/types";
import type { PublishIntent } from "./types";

export const LATE_API = "https://zernio.com/api/v1";
/** Where the person gets the key (Late's dashboard → API keys). */
export const LATE_KEYS_URL = "https://zernio.com/dashboard/api-keys";
/** Late refused the saved key (401): the sheet and Settings ask for a new one right there, next to the field. */
export const KEY_REFUSED = "Late doesn't accept the saved key any more. Paste a new one.";
/** A key pasted in the field that Late refused: it is not saved (the field says so, under it). */
export const KEY_WRONG = "Late didn't accept this key. Copy the whole key from zernio.com → API keys and paste it again.";
export const LATE_PLATFORMS: Platform[] = ["youtube", "instagram", "tiktok"];
/** Provider requires strictly more than 60 s of lead time for scheduled posts (61 s OK, <= 60 s paused). */
export const MIN_SCHEDULE_LEAD_MS = 60_000;
export const MAX_SCHEDULE_HORIZON_MS = 180 * 86400_000;

/** A connected account as the sheet and Settings show it. */
export interface LateAccount {
	id: string;
	platform: Platform;
	name: string;
	username?: string;
	avatar?: string;
	/** Late says the platform's sign-in has to be renewed. */
	reconnect?: boolean;
}

/** Capabilities fetched from TikTok creator-info, indexed per account ID. */
export interface TikTokCapabilities {
	privacyLevels: Array<{ value: string; label: string }>;
	allow: { comment: boolean; duet: boolean; stitch: boolean };
	maxSeconds: number | null;
	canPostMore: boolean;
}

/** Preview & express consent bound to an immutable digest of finalized video artifact, variant, caption, audience, and account. */
export interface TikTokConsent {
	contentPreviewConfirmed: boolean;
	expressConsentGiven: boolean;
	digest: string;
	/** Immutable finalized artifact / media revision identity (e.g. artifact:sha256:<hex>:<bytes>). */
	mediaRevision: string;
}

/** TikTok's own choices for a post (its rules: the person picks them; nothing is assumed). */
export interface TikTokChoice {
	privacyLevel: string;
	allowComment: boolean;
	allowDuet: boolean;
	allowStitch: boolean;
	consent?: TikTokConsent;
}

export interface TikTokDigestInput {
	accountId: string;
	/** Immutable finalized video artifact identity (never a bare format label like "project"). */
	mediaRevision: string;
	renderVariant: string;
	caption: string;
	privacyLevel: string;
	allowComment: boolean;
	allowDuet: boolean;
	allowStitch: boolean;
}

/** Canonical immutable media revision identity for a staged/rendered video artifact (sha256 + byte length). */
export function artifactMediaRevision(checksum: string, bytes: number): string {
	return `artifact:sha256:${String(checksum ?? "").trim().toLowerCase()}:${Math.max(0, Math.round(bytes))}`;
}

/** Validates that a mediaRevision carries an immutable cryptographic artifact/revision identity (not empty or a format label). */
export function isValidMediaRevision(revision: unknown): revision is string {
	if (typeof revision !== "string") return false;
	const v = revision.trim();
	if (!v) return false;
	return /^(artifact:sha256:[0-9a-f]{64}:\d+|revision:[0-9a-f]{16,64})$/i.test(v);
}

export type TikTokValidationResult =
	| { ok: true; effective: TikTokChoice }
	| { ok: false; reasons: string[]; privacyInvalidated: boolean };

/** Pure synchronous SHA-256 hex digest (works identically in browser and server runtimes). */
export function sha256Hex(message: string): string {
	const bytes = new TextEncoder().encode(message);
	const K = [
		0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
		0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
		0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
		0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
		0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
		0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
		0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
		0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
	];
	let h0 = 0x6a09e667;
	let h1 = 0xbb67ae85;
	let h2 = 0x3c6ef372;
	let h3 = 0xa54ff53a;
	let h4 = 0x510e527f;
	let h5 = 0x9b05688c;
	let h6 = 0x1f83d9ab;
	let h7 = 0x5be0cd19;
	const bitLen = bytes.length * 8;
	const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
	const padded = new Uint8Array(padLen);
	padded.set(bytes);
	padded[bytes.length] = 0x80;
	const view = new DataView(padded.buffer);
	view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
	view.setUint32(padLen - 4, bitLen >>> 0, false);
	const w = new Uint32Array(64);
	const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
	for (let offset = 0; offset < padLen; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
			const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
			w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
		}
		let a = h0;
		let b = h1;
		let c = h2;
		let d = h3;
		let e = h4;
		let f = h5;
		let g = h6;
		let h = h7;
		for (let i = 0; i < 64; i++) {
			const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			const ch = (e & f) ^ (~e & g);
			const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
			const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (S0 + maj) >>> 0;
			h = g;
			g = f;
			f = e;
			e = (d + temp1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (temp1 + temp2) >>> 0;
		}
		h0 = (h0 + a) >>> 0;
		h1 = (h1 + b) >>> 0;
		h2 = (h2 + c) >>> 0;
		h3 = (h3 + d) >>> 0;
		h4 = (h4 + e) >>> 0;
		h5 = (h5 + f) >>> 0;
		h6 = (h6 + g) >>> 0;
		h7 = (h7 + h) >>> 0;
	}
	return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, "0")).join("");
}

/** Immutable digest tying TikTok preview and express consent to account, finalized media artifact, variant, caption, and audience. */
export function tiktokConsentDigest(input: TikTokDigestInput): string {
	const mediaRevision = typeof input.mediaRevision === "string" ? input.mediaRevision.trim() : "";
	return sha256Hex(
		JSON.stringify({
			v: 2,
			accountId: input.accountId,
			mediaRevision,
			renderVariant: input.renderVariant,
			caption: input.caption,
			privacyLevel: input.privacyLevel,
			allowComment: !!input.allowComment,
			allowDuet: !!input.allowDuet,
			allowStitch: !!input.allowStitch,
		}),
	);
}

/**
 * Reconciles a remembered per-account TikTok choice against freshly fetched account capabilities.
 * Never widens a previously chosen privacy level when an option disappears — forces explicit re-selection instead.
 */
export function reconcileTikTokChoice(previous: TikTokChoice | undefined, caps: TikTokCapabilities): { choice: TikTokChoice; invalidated: boolean } {
	const prev = previous ?? { privacyLevel: "", allowComment: false, allowDuet: false, allowStitch: false };
	const allowedValues = new Set(caps.privacyLevels.map((l) => l.value));
	const hadPrivacy = Boolean(prev.privacyLevel);
	const privacyStillValid = hadPrivacy && allowedValues.has(prev.privacyLevel);
	const invalidated = hadPrivacy && !privacyStillValid;
	return {
		invalidated,
		choice: {
			privacyLevel: privacyStillValid ? prev.privacyLevel : "",
			allowComment: prev.allowComment && caps.allow.comment,
			allowDuet: prev.allowDuet && caps.allow.duet,
			allowStitch: prev.allowStitch && caps.allow.stitch,
			// If privacy or disallowed interactions changed, prior consent is invalidated.
			consent: invalidated || (prev.allowComment && !caps.allow.comment) || (prev.allowDuet && !caps.allow.duet) || (prev.allowStitch && !caps.allow.stitch) ? undefined : prev.consent,
		},
	};
}

/** Validates one TikTok target against its own live capabilities, media duration, and immutable consent digest. */
export function validateTikTokTarget(choice: TikTokChoice | undefined, caps: TikTokCapabilities, mediaSeconds: number | null, digestInput?: Omit<TikTokDigestInput, "privacyLevel" | "allowComment" | "allowDuet" | "allowStitch">): TikTokValidationResult {
	const reasons: string[] = [];
	let privacyInvalidated = false;
	if (!caps.canPostMore) reasons.push("TikTok says this account can't post more right now. Try again later.");
	if (caps.maxSeconds != null && mediaSeconds != null && Number.isFinite(mediaSeconds) && mediaSeconds > caps.maxSeconds) {
		reasons.push(`TikTok: this account can post videos up to ${caps.maxSeconds} s.`);
	}
	const allowedValues = new Set(caps.privacyLevels.map((l) => l.value));
	const privacyLevel = choice?.privacyLevel ?? "";
	if (!privacyLevel) {
		reasons.push("TikTok: choose who can watch.");
	} else if (!allowedValues.has(privacyLevel)) {
		privacyInvalidated = true;
		reasons.push("TikTok: the selected privacy option is no longer available for this account. Choose a new option.");
	}
	if (choice?.allowComment && !caps.allow.comment) reasons.push("TikTok: comments are disabled for this account.");
	if (choice?.allowDuet && !caps.allow.duet) reasons.push("TikTok: duets are disabled for this account.");
	if (choice?.allowStitch && !caps.allow.stitch) reasons.push("TikTok: stitches are disabled for this account.");
	if (digestInput) {
		const mediaRevision = typeof digestInput.mediaRevision === "string" ? digestInput.mediaRevision.trim() : "";
		if (!isValidMediaRevision(mediaRevision)) {
			reasons.push("TikTok: consent must be bound to the finalized video artifact.");
		} else {
			const expected = tiktokConsentDigest({
				...digestInput,
				mediaRevision,
				privacyLevel,
				allowComment: !!choice?.allowComment,
				allowDuet: !!choice?.allowDuet,
				allowStitch: !!choice?.allowStitch,
			});
			const c = choice?.consent;
			if (
				!c ||
				c.contentPreviewConfirmed !== true ||
				c.expressConsentGiven !== true ||
				!isValidMediaRevision(c.mediaRevision) ||
				c.mediaRevision.trim() !== mediaRevision ||
				c.digest !== expected
			) {
				reasons.push("TikTok: preview and confirm consent for this account.");
			}
		}
	}
	if (reasons.length) return { ok: false, reasons, privacyInvalidated };
	return {
		ok: true,
		effective: {
			privacyLevel,
			allowComment: !!choice?.allowComment,
			allowDuet: !!choice?.allowDuet,
			allowStitch: !!choice?.allowStitch,
			...(choice?.consent ? { consent: choice.consent } : {}),
		},
	};
}

export type ScheduleLeadResult =
	| { ok: true; kind: "now" }
	| { ok: true; kind: "schedule"; scheduledFor: number; remainingMs: number }
	| { ok: false; reason: "invalid_time" | "lead_time_too_short" | "horizon_too_far"; scheduledFor: number; remainingMs: number };

/** Evaluates whether a PublishIntent satisfies provider scheduling lead-time rules (> 60 s remaining). */
export function evaluateScheduleLeadTime(intent: PublishIntent, nowMs: number): ScheduleLeadResult {
	if (intent.kind === "now") return { ok: true, kind: "now" };
	const scheduledFor = Math.round(intent.scheduledFor);
	if (!Number.isFinite(scheduledFor)) return { ok: false, reason: "invalid_time", scheduledFor: Number.NaN, remainingMs: Number.NaN };
	const remainingMs = scheduledFor - nowMs;
	if (remainingMs <= MIN_SCHEDULE_LEAD_MS) return { ok: false, reason: "lead_time_too_short", scheduledFor, remainingMs };
	if (remainingMs > MAX_SCHEDULE_HORIZON_MS) return { ok: false, reason: "horizon_too_far", scheduledFor, remainingMs };
	return { ok: true, kind: "schedule", scheduledFor, remainingMs };
}

/** Derives a PublishIntent from either an explicit intent union or legacy `at` field (never downgrades a schedule to now). */
export function resolvePublishIntent(intent: PublishIntent | undefined, legacyAt: number | null | undefined): PublishIntent {
	if (intent) {
		if (intent.kind === "now") return { kind: "now" };
		if (intent.kind === "schedule") return { kind: "schedule", scheduledFor: Math.round(intent.scheduledFor) };
		throw new Error("Invalid publishing intent.");
	}
	if (legacyAt !== undefined && legacyAt !== null) return { kind: "schedule", scheduledFor: Math.round(legacyAt) };
	return { kind: "now" };
}

export interface LateTarget {
	platform: Platform;
	accountId: string;
	/** YouTube's title (youtubeTitle). */
	title: string;
	/** The description and the hashtags (captionFor). */
	caption: string;
	/** YouTube's tags (youtubeTags). */
	tags: string[];
	privacy: "public" | "unlisted" | "private";
	/** Explicit YouTube audience choice (required boolean for YouTube; never hardcoded silently). */
	madeForKids?: boolean;
	/** Explicit YouTube artwork intent (auto | frame | custom). */
	artwork?: ArtworkIntent;
	tiktok?: TikTokChoice;
	/** «Оптимизировать (Claude)»: the AI label, the cover, YouTube's category and languages, in the platform's own fields. */
	extra?: PostExtra;
	/** YouTube's cover picture, uploaded to Late's storage (its public URL). */
	thumbnail?: string;
}

const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

/** The body of POST /v1/posts for one account: requires an explicit PublishIntent union (only "now" sets publishNow). */
export function lateBody(t: LateTarget, mediaUrl: string, intent: PublishIntent): Record<string, unknown> {
	if (!intent || (intent.kind !== "now" && intent.kind !== "schedule")) {
		throw new Error("Explicit publish intent ('now' or 'schedule') is required.");
	}
	const target: Record<string, unknown> = {
		platform: t.platform,
		accountId: t.accountId,
	};
	const x = t.extra ?? {};
	const coverMs = Number.isFinite(x.coverMs) ? Math.max(0, Math.round(x.coverMs as number)) : undefined;
	if (t.platform === "youtube") {
		const madeForKids = typeof t.madeForKids === "boolean" ? t.madeForKids : typeof x.madeForKids === "boolean" ? x.madeForKids : undefined;
		if (typeof madeForKids !== "boolean") {
			throw new Error("YouTube: choose the audience (Made for kids or Not made for kids).");
		}
		const artwork = t.artwork ?? x.artwork;
		const requiresThumb = artwork?.kind === "custom" || artwork?.kind === "frame";
		if (requiresThumb && !t.thumbnail) {
			throw new Error("YouTube: selected cover thumbnail is missing.");
		}
		target.platformSpecificData = {
			title: t.title,
			visibility: t.privacy,
			madeForKids,
			// Late's YouTubePlatformData: «AI-generated content disclosure… YouTube may add a label».
			...(x.ai ? { containsSyntheticMedia: true } : {}),
			...(x.category && /^\d{1,3}$/.test(x.category) ? { categoryId: x.category } : {}),
			...(x.language && LANG.test(x.language) ? { defaultLanguage: x.language } : {}),
			...(x.audioLanguage && LANG.test(x.audioLanguage) ? { defaultAudioLanguage: x.audioLanguage } : {}),
		};
	}
	// A single video on Instagram is a Reel: only the AI label (isAiGenerated) and the cover frame (thumbOffset) to add.
	if (t.platform === "instagram" && (x.ai || coverMs !== undefined))
		target.platformSpecificData = {
			...(x.ai ? { isAiGenerated: true } : {}),
			...(coverMs !== undefined ? { thumbOffset: coverMs } : {}),
		};
	if (t.platform === "tiktok") {
		if (!t.tiktok?.privacyLevel) throw new Error("TikTok: choose who can watch.");
		const consent = t.tiktok.consent;
		if (
			!consent ||
			consent.contentPreviewConfirmed !== true ||
			consent.expressConsentGiven !== true ||
			!consent.digest ||
			!isValidMediaRevision(consent.mediaRevision)
		) {
			throw new Error("TikTok: preview and confirm consent for this account.");
		}
		target.platformSpecificData = {
			privacyLevel: t.tiktok.privacyLevel,
			allowComment: t.tiktok.allowComment,
			allowDuet: t.tiktok.allowDuet,
			allowStitch: t.tiktok.allowStitch,
			contentPreviewConfirmed: true,
			expressConsentGiven: true,
			...(x.ai ? { videoMadeWithAi: true } : {}),
			...(coverMs !== undefined ? { videoCoverTimestampMs: coverMs } : {}),
		};
	}
	const body: Record<string, unknown> = {
		content: t.caption,
		mediaItems: [{ type: "video", url: mediaUrl, ...(t.platform === "youtube" && t.thumbnail ? { thumbnail: t.thumbnail } : {}) }],
		platforms: [target],
	};
	if (t.platform === "youtube" && t.tags.length) body.tags = t.tags;
	if (intent.kind === "schedule") {
		if (!Number.isFinite(intent.scheduledFor)) {
			throw new Error("Scheduled publication requires a valid UTC timestamp.");
		}
		body.scheduledFor = new Date(intent.scheduledFor).toISOString();
		body.timezone = "UTC";
	} else {
		body.publishNow = true;
	}
	return body;
}

/** Late's account (SocialAccount) → the row Settings and the sheet show; other platforms and ads-only ones → null. */
export function accountView(a: Record<string, unknown>): LateAccount | null {
	const platform = String(a.platform ?? "") as Platform;
	if (!LATE_PLATFORMS.includes(platform) || !a._id || a.enabled === false) return null;
	const username = typeof a.username === "string" && a.username ? a.username : undefined;
	const name = (typeof a.displayName === "string" && a.displayName) || username || platform;
	return {
		id: String(a._id),
		platform,
		name,
		username,
		avatar: typeof a.profilePicture === "string" && /^https:\/\//.test(a.profilePicture) ? a.profilePicture : undefined,
		reconnect: a.needsReconnection === true || a.isActive === false ? true : undefined,
	};
}

export type LateState = "scheduled" | "uploading" | "done" | "failed" | "cancelled";

export interface LateOutcome {
	state: LateState;
	url?: string;
	remoteId?: string;
	confirmedScheduledFor?: number;
	stage?: string;
	/** Plain words (an i18n key); the platform's own text goes to `detail`. */
	error?: string;
	detail?: string;
}

/** Late's error category of a failed platform entry (PlatformTarget.errorCategory) in plain words. */
export function plainError(category: unknown): string {
	switch (category) {
		case "auth_expired":
			return "The account's sign-in has expired. Connect it again in Settings → Share, then press Retry.";
		case "user_content":
			return "The platform refused this video or its text. Change what the details say, then press Retry.";
		case "user_abuse":
		case "platform_rate_limit":
			return "The platform limits how often you can post. Press Retry a bit later.";
		case "account_issue":
			return "The account isn't set up for posting. The details say what to change.";
		case "platform_rejected":
			return "The platform rejected the post under its rules.";
		case "platform_error":
		case "quota_exhausted":
		case "system_error":
			return "The platform or Late is having trouble right now. Press Retry in a few minutes.";
		default:
			return "The post failed.";
	}
}

/** What Late's post (POST /v1/posts, GET /v1/posts/{id}) means for this platform's row. */
export function lateOutcome(post: Record<string, unknown> | undefined, platform: Platform, intent: PublishIntent | boolean): LateOutcome {
	const scheduled = typeof intent === "boolean" ? intent : intent.kind === "schedule";
	const expectedScheduledFor = typeof intent === "object" && intent.kind === "schedule" ? intent.scheduledFor : undefined;
	const remoteId = post?._id ? String(post._id) : undefined;
	const entries = (Array.isArray(post?.platforms) ? post.platforms : []) as Array<Record<string, unknown>>;
	const entry = entries.find((e) => e.platform === platform) ?? entries[0];
	const status = String(entry?.status ?? "");
	const postStatus = String(post?.status ?? "");
	if (status === "published" || (!entry && postStatus === "published")) {
		const url = typeof entry?.platformPostUrl === "string" && /^https:\/\//.test(entry.platformPostUrl) ? entry.platformPostUrl : undefined;
		return {
			state: "done",
			remoteId,
			url,
			stage: url ? undefined : platform === "tiktok" ? "TikTok shows the link a few minutes after posting." : "Posted. The platform hasn't given the link yet.",
		};
	}
	if (status === "failed" || (!entry && postStatus === "failed")) {
		const detail = typeof entry?.errorMessage === "string" ? entry.errorMessage.slice(0, 600) : undefined;
		return {
			state: "failed",
			remoteId,
			error: plainError(entry?.errorCategory),
			detail,
		};
	}
	if (status === "cancelled" || postStatus === "cancelled") return { state: "cancelled", remoteId };
	if (scheduled && postStatus === "scheduled") {
		const remoteScheduledAt = typeof post?.scheduledFor === "string" ? Date.parse(post.scheduledFor) : Number.NaN;
		const idOk = Boolean(remoteId);
		const timeOk =
			expectedScheduledFor === undefined
				? Number.isFinite(remoteScheduledAt) || post?.scheduledFor === undefined
				: Number.isFinite(remoteScheduledAt) && Math.abs(remoteScheduledAt - expectedScheduledFor) < 1000;
		if (!idOk || !timeOk) {
			return {
				state: "failed",
				remoteId,
				error: "Provider did not confirm the requested schedule ID and UTC time.",
				detail: `remoteId=${remoteId ?? "missing"}, scheduledFor=${String(post?.scheduledFor ?? "missing")}`,
			};
		}
		return {
			state: "scheduled",
			remoteId,
			confirmedScheduledFor: Number.isFinite(remoteScheduledAt) ? remoteScheduledAt : expectedScheduledFor,
		};
	}
	// pending / processing / uploading, or the inline publish hit a passing error (207 «scheduled»: Late retries it).
	const note = typeof entry?.errorMessage === "string" && entry.errorMessage ? entry.errorMessage.slice(0, 300) : undefined;
	return {
		state: "uploading",
		remoteId,
		stage: postStatus === "scheduled" && !scheduled ? "The platform had a hiccup: Late tries again by itself." : "The platform is processing the video.",
		detail: note,
	};
}

/** Late's HTTP refusal in plain words (an i18n key); Late's own message goes to the details. */
export function lateHttpError(status: number, body: Record<string, unknown>): string {
	const code = String(body.code ?? "");
	// (not «Paste it again in Settings → Share»: the person reads it in Settings → Share, or in the sheet's own key field)
	if (status === 401) return KEY_REFUSED;
	if (status === 402) return "Your Late plan has no posts or accounts left. Upgrade it in Late's dashboard, or wait for next month.";
	if (status === 403 && code === "ACCOUNT_DISCONNECTED") return "The account's sign-in has expired. Connect it again in Settings → Share, then press Retry.";
	if (status === 403 && code === "PROFILE_OVER_LIMIT") return "Your Late plan doesn't cover this many accounts. Disconnect one, or upgrade the plan.";
	if (status === 403) return "Late refused this. The details say why.";
	if (status === 404) return "Late doesn't know this account or post any more. Connect the account again in Settings → Share.";
	if (status === 409) return "The same video and text went to this account within the last day. Change the text to post it again.";
	if (status === 429) return "Too many posts for now (Late allows 25 an hour per account). Press Retry later.";
	if (status >= 500) return "Late isn't answering right now. Press Retry in a few minutes.";
	return "Late refused the post. The details say why.";
}
