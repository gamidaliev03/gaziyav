// The shared types and input validation for Settings → Services' Modal connection.
export const DEFAULT_MODAL_DAILY_LIMIT = 0.8;
export const MODAL_TOKEN_ID_KEY = "modal-token-id";
export const MODAL_TOKEN_SECRET_KEY = "modal-token-secret";

export type ModalPhase =
	| "disconnected"
	| "checking"
	| "deploying"
	| "ready"
	| "error";

export type ModalSetupStage = "runtime" | "workspace" | "deploy" | "verify";

export interface ModalModelReadiness {
	id: string;
	title: string;
	gpu?: string;
	weights?: "cached" | "first-run";
}

export interface ModalView {
	/** A saved token pair or an already prepared private deployment. */
	configured: boolean;
	/** The local profile holds a deployment URL and access key, even during an outage. */
	deployed?: boolean;
	pendingPairing?: string;
	pendingDailyLimit?: number;
	/** Whether the Mac app has handed both Modal tokens to the server. Never includes either token. */
	credentials: boolean;
	/** Opaque workspace identity used to scope monthly billing responses. */
	billingAccount?: string;
	/** Last-four hints are the only credential details the services API may return. */
	tokenIdHint?: string | null;
	tokenSecretHint?: string | null;
	ready: boolean;
	spent: number | null;
	limit: number;
	version?: string;
	updateAvailable?: boolean;
	models?: number;
	modelReadiness?: ModalModelReadiness[];
	setupStage?: ModalSetupStage;
}

export function modalLimitDraft(view: Pick<ModalView, "pendingPairing" | "pendingDailyLimit" | "limit">): string {
	return view.pendingPairing ? String(view.pendingDailyLimit ?? "") : String(view.limit);
}

export const MAX_MODAL_DAILY_LIMIT_CENTS = 100_000_000;

export type ModalDailyLimitChoice =
	| { mode: "capped"; cents: number; usd: number; unlimited: false }
	| { mode: "unlimited"; cents: 0; usd: 0; unlimited: true };

const PLAIN_DECIMAL_RE = /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Strict validated money parser for daily spend limits (integer cents / exact 2-decimal USD).
 * Rejects booleans, non-finite values, negative values (including -0), underflow, and fractional cents.
 * Accepts `{ unlimited: true }` as the explicit unlimited choice and retains deliberate numeric `0` compatibility.
 */
export function parseStrictModalDailyLimit(value: unknown): ModalDailyLimitChoice | null {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		const record = value as Record<string, unknown>;
		if (record.unlimited === true) {
			if (
				(record.daily_cap_usd !== undefined && record.daily_cap_usd !== 0) ||
				(record.daily_cap_cents !== undefined && record.daily_cap_cents !== 0)
			) {
				return null;
			}
			return { mode: "unlimited", cents: 0, usd: 0, unlimited: true };
		}
		return null;
	}
	if (typeof value === "boolean" || value === null || value === undefined) return null;
	if (typeof value === "number") {
		if (!Number.isFinite(value) || value < 0 || Object.is(value, -0)) return null;
		if (value === 0) return { mode: "unlimited", cents: 0, usd: 0, unlimited: true };
		if (value < 0.01) return null;
		const cents = Math.round(value * 100);
		if (!Number.isSafeInteger(cents) || cents < 1 || cents > MAX_MODAL_DAILY_LIMIT_CENTS) return null;
		if (cents / 100 !== value) return null;
		return { mode: "capped", cents, usd: cents / 100, unlimited: false };
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!trimmed || !PLAIN_DECIMAL_RE.test(trimmed)) return null;
		const normalized = trimmed.replace(/^\+/, "");
		const [wholeRaw, fracRaw = ""] = normalized.split(".");
		const fracTrimmed = fracRaw.replace(/0+$/, "");
		if (fracTrimmed.length > 2) return null;
		const whole = Number(wholeRaw || "0");
		const frac = Number(fracTrimmed.padEnd(2, "0") || "0");
		if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(frac)) return null;
		const cents = whole * 100 + frac;
		if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_MODAL_DAILY_LIMIT_CENTS) return null;
		if (cents === 0) return { mode: "unlimited", cents: 0, usd: 0, unlimited: true };
		return { mode: "capped", cents, usd: cents / 100, unlimited: false };
	}
	return null;
}

/** A non-negative dollar amount kept to cents. Only explicit zero disables the cap. */
export function parseModalDailyLimit(value: unknown): number | null {
	if (typeof value === "boolean" || value === null || value === undefined) return null;
	if (typeof value === "number") {
		if (!Number.isFinite(value) || value < 0 || Object.is(value, -0)) return null;
		if (value === 0) return 0;
		const cents = Math.round(value * 100);
		return Number.isSafeInteger(cents) && value >= 0.01 && cents <= MAX_MODAL_DAILY_LIMIT_CENTS ? cents / 100 : null;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!trimmed || trimmed.startsWith("-") || /^0[xbo]/i.test(trimmed)) return null;
		const number = Number(trimmed);
		if (number === 0) {
			// Very small nonzero strings can underflow when converted to a Number.
			return /^\+?(?:0+(?:\.0*)?|\.0+)(?:e[+-]?\d+)?$/i.test(trimmed) ? 0 : null;
		}
		const cents = Math.round(number * 100);
		return Number.isSafeInteger(cents) && number >= 0.01 && cents <= MAX_MODAL_DAILY_LIMIT_CENTS ? cents / 100 : null;
	}
	return null;
}

function numberAt(
	source: Record<string, unknown> | null,
	names: string[],
): number | null {
	for (const name of names) {
		const value = source?.[name];
		const number =
			typeof value === "number"
				? value
				: typeof value === "string" && value.trim()
					? Number(value)
					: Number.NaN;
		if (Number.isFinite(number) && number >= 0) return number;
	}
	return null;
}

/**
 * Modal's stats have used snake_case and camelCase over the bundled backend's lifetime. Read today's spend only: the
 * all-time local ledger is not a daily number. A missing statistic stays unknown instead of being shown as zero.
 */
export function modalSpendView(
	stats: Record<string, unknown> | null,
	fallbackLimit: number,
): Pick<ModalView, "spent" | "limit"> {
	const today =
		stats?.today && typeof stats.today === "object"
			? (stats.today as Record<string, unknown>)
			: null;
	const daily =
		stats?.daily && typeof stats.daily === "object"
			? (stats.daily as Record<string, unknown>)
			: null;
	const spentNames = [
		"spent_today_usd",
		"spent_today",
		"today_usd",
		"todayUsd",
		"today_spent_usd",
		"todaySpentUsd",
		"daily_spent_usd",
		"dailySpentUsd",
	];
	const nestedSpentNames = [
		...spentNames,
		"cost_usd",
		"costUsd",
		"usd",
		"spent",
	];
	const spent =
		numberAt(stats, spentNames) ??
		numberAt(today, nestedSpentNames) ??
		numberAt(daily, nestedSpentNames);
	const limitNames = [
		"daily_cap_usd",
		"day_cap_usd",
		"daily_limit_usd",
		"dailyLimitUsd",
		"dayCapUsd",
		"dailyCapUsd",
		"cap_usd",
	];
	const limit =
		numberAt(stats, limitNames) ?? numberAt(daily, limitNames) ?? fallbackLimit;
	return { spent, limit };
}
/** Match the format accepted by the desktop credential store. */
export function serviceCredential(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const key = value.trim().replace(/^Bearer\s+/i, "");
	return key.length >= 8 && key.length <= 400 && !/\s/.test(key) ? key : null;
}
