// The own card's diagnostics, without secrets: the last calls to the host (call name, status code, the host's own error
// code, milliseconds — never the key, a token or a body), the steps of the last key check and of the last flight. Shown
// in the row's «⋯ → Details» in plain words, and given to Claude's connector (`status`: the own-card block), so a check
// on the owner's own app can be read without opening his profile. Pure state (no Node imports).
import type { HostCall } from "./host/types";

export type Verdict = "ok" | "refused" | "no answer" | "unreadable" | "skipped" | "failed" | "running";

export interface DiagStep {
	step: string;
	verdict: Verdict;
	/** One plain line about it (prices, the card, seconds). */
	line?: string;
	status?: number;
	/** The host's own error code (e.g. auth_error) and its message. */
	code?: string;
	msg?: string;
	at: number;
	ms?: number;
}

export interface DiagRun {
	at: number;
	steps: DiagStep[];
	ok?: boolean;
	running?: boolean;
	usdBefore?: number;
	usdAfter?: number;
	spentUsd?: number;
	capUsd?: number;
	destroyed?: boolean | null;
	/** The start's step-by-step trace (instance states, port, handshake, bundle, health, model download speed). */
	trace?: string[];
	}

type Holder = { __gzOwnDiag?: { calls: HostCall[]; check?: DiagRun; flight?: DiagRun } };
const g = globalThis as Holder;
const box = () => (g.__gzOwnDiag ??= { calls: [] });

/** A call to the host (vast.ts `onCall`). The last 40 are kept. */
export function noteCall(c: HostCall): void {
	const b = box();
	b.calls.push({ call: c.call, status: c.status, ...(c.code ? { code: String(c.code).slice(0, 40) } : {}), ...(c.msg ? { msg: String(c.msg).slice(0, 160) } : {}), ms: c.ms, at: c.at });
	if (b.calls.length > 40) b.calls.splice(0, b.calls.length - 40);
}

export const lastCalls = (): HostCall[] => [...box().calls];

/** The calls made since `t` (a step's own calls). */
export const callsSince = (t: number): HostCall[] => box().calls.filter((c) => c.at >= t);

export function setCheckRun(r: DiagRun): void {
	box().check = r;
}
export function setFlightRun(r: DiagRun): void {
	box().flight = r;
}
export const checkRun = (): DiagRun | undefined => box().check;
export const flightRun = (): DiagRun | undefined => box().flight;

/** A step from what the host answered: ok, or the refusal / silence of the last call it made. */
export function stepOf(step: string, t0: number, ok: boolean, line?: string, now = Date.now()): DiagStep {
	const calls = callsSince(t0);
	const last = calls.at(-1);
	const bad = [...calls].reverse().find((c) => c.status === 0 || c.status >= 400);
	const verdict: Verdict = ok ? "ok" : !bad ? "failed" : bad.status === 0 || bad.status === 429 || bad.status >= 500 ? "no answer" : bad.status === 401 || bad.status === 403 ? "refused" : "failed";
	return {
		step,
		verdict,
		...(line ? { line } : {}),
		...((ok ? last : bad) ? { status: (ok ? last : bad)?.status } : {}),
		...((ok ? undefined : bad?.code) ? { code: bad?.code } : {}),
		...((ok ? undefined : bad?.msg) ? { msg: bad?.msg } : {}),
		at: now,
		ms: Math.max(0, now - t0),
	};
}

/** A run as plain lines (the connector's block, the row's details). */
export function runLines(r: DiagRun | undefined): string[] {
	if (!r) return [];
	return r.steps.map((s) => `${s.step}: ${s.verdict}${s.line ? ` — ${s.line}` : ""}${s.status ? ` [${s.status}${s.code ? ` ${s.code}` : ""}${s.msg ? ` «${s.msg}»` : ""}]` : ""}`);
}
