// What the server tells the Post sheet, and the site accounts as the Mac app's Share window sees them.
import type { Platform } from "./caption";
import type { LateAccount, TikTokChoice } from "./late";
import type { PostExtra } from "./smm/types";

/** Explicit publishing intent carried through the sheet, handoff, durable row, and provider adapter. */
export type PublishIntent = { kind: "now" } | { kind: "schedule"; scheduledFor: number };

/** Why a post is paused waiting for an explicit user decision (zero create requests sent). */
export type PauseReason = "schedule_lead_time" | "cover_failed";

/** Per-account cancellation outcome so partial/ambiguous cancellations are never masked. */
export type CancelOutcome = "cancelling" | "cancelled" | "too_late" | "confirmation_unknown";

export interface CancelAccountResult {
	postId: string;
	accountId?: string;
	accountName?: string;
	platform: Platform;
	outcome: CancelOutcome;
	url?: string;
	error?: string;
}

export interface RejectedAttempt {
	attempt: number;
	key: string;
	at: number;
	reason?: string;
	status?: number;
}

export type StoreHealth =
	| { status: "ok"; recoveredFromBackup?: boolean }
	| { status: "missing" }
	| { status: "corrupt"; error: string; backupAvailable: boolean; backupCount?: number }
	| { status: "unreadable"; error: string };

/** queued: waits for the Share window now; manual: the window waits for the person to finish on the site. */
export type PostState = "queued" | "scheduled" | "uploading" | "paused" | "cancelling" | "manual" | "done" | "failed" | "cancelled";

export interface Post {
	id: string;
	platform: Platform;
	/** The project's name (the list shows it). */
	project: string;
	title: string;
	caption: string;
	tags: string[];
	privacy: "public" | "unlisted" | "private";
	/** When it goes out (ms). null: now. */
	at: number | null;
	/** Explicit publishing intent; only explicit "now" may ever set publishNow. */
	intent?: PublishIntent;
	/** Exact UTC epoch ms confirmed by the remote provider for a scheduled post. */
	confirmedScheduledFor?: number;
	/** Explicit YouTube audience metadata (required for YouTube targets). */
	madeForKids?: boolean;
	/** Always false now (every schedule is Gaziyav's own queue); kept so older posts.json files still read. */
	native: boolean;
	state: PostState;
	/** Why the row is paused waiting for user action. */
	pauseReason?: PauseReason;
	/** 0..1 while uploading. */
	progress: number;
	/** Through Late, while the video is still going up (nothing posted yet): Cancel stops it. */
	cancellable?: boolean;
	stage?: string;
	/** The post (or the video in YouTube Studio) once it is up. */
	url?: string;
	/** The platform's id of the post / video. */
	remoteId?: string;
	error?: string;
	/** The platform's own words about a failure (Late's errorMessage), under the plain `error`. */
	errorDetail?: string;
	/** "late": posted through Late's API (no window); absent: through the site in the Share window (the fallback). */
	via?: "late";
	/** Late's account id and its name (the list shows which account). */
	accountId?: string;
	accountName?: string;
	tiktok?: TikTokChoice;
	/** «Оптимизировать (Claude)»: the AI label, the cover, YouTube's category and languages sent with it. */
	extra?: PostExtra;
	/** Monotonic row revision incremented on every persisted transition to guard async callbacks. */
	revision?: number;
	/** Current active operation identifier (upload / publish / cancel / retry). */
	opId?: string;
	/** Authoritative per-account cancellation outcome. */
	cancelState?: CancelOutcome;
	/** Actionable warning when cancellation was too late or confirmation is unknown. */
	cancelWarning?: string;
	/** Persistent client intent ID issued before export to deduplicate handoff retries. */
	clientIntentId?: string;
	/** True when the last provider create outcome was ambiguous (key/body frozen for safe reconciliation). */
	ambiguousCommit?: boolean;
	/** Audit trail of definitively rejected attempts prior to a fresh attempt. */
	rejectedAttempts?: RejectedAttempt[];
	createdAt: number;
	finishedAt?: number;
}

/** Late as the page sees it: whether a key is saved (its last 4 only) and the connected accounts. */
export interface LateView {
	key: boolean;
	hint: string | null;
	accounts: LateAccount[];
	error?: string;
}

/** A site account as the Mac app sees it (its Share window's sign-in). */
export interface AccountView {
	connected: boolean;
	name?: string;
	avatar?: string;
}

export type Accounts = Record<Platform, AccountView>;
