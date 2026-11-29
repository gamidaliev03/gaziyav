"use client";

// The own card's state on the page: GET /api/own/status (package A's route, docs/OWN-GPU.md §8: the MachineView, the
// balance, the row's settings), read while a machine line or the Settings row is on screen — every 2 s while a machine
// exists or starts, every 15 s while it is off — and at once after an action. One store for every place that shows it.
import { useEffect } from "react";
import { create } from "zustand";
import { setOwnOnOffer } from "../catalog";
import type { MachineState } from "../price";

export interface OwnMachine {
	state: MachineState;
	stage?: string;
	/** The start's ring (package A's MachineView.percent): one whole percent that only grows while the card starts. */
	percent?: number;
	card?: string;
	usdHour?: number;
	since?: number;
	sessionUsd?: number;
	idleReturnsAt?: number;
	words?: string;
}

export interface OwnPrefs {
	card: "auto" | "light" | "fast" | "big";
	hosts: "datacenter" | "verified";
	idleMinutes: 2 | 5 | 10 | 20;
	dayCapUsd: number;
	/** The hourly ceiling of each card class (§4): no offer above it is rented. */
	capUsdHour: { light: number; fast: number; big: number };
	/** The cheap seat (§14.5): interruptible cards (off by default). */
	economy?: boolean;
	/** The card's mode: on with a job / held on / off. */
	mode?: "auto" | "hold" | "off";
	/** Hours the models are kept on the stopped card after it is turned off (0: destroyed at once). */
	keepHours?: 0 | 1 | 2 | 6 | 24;
	remindMinutes?: 5 | 10 | 20;
	autoOff?: boolean;
	/** «Room for all models»: the disk holds the whole list. */
	diskAll?: boolean;
}

export interface OwnStatus {
	key: boolean;
	hint?: string;
	machine: OwnMachine;
	balance: number | null;
	prefs: OwnPrefs;
	/** The price of «Check» before it is pressed (the card's rate for about four minutes), when the host layer knows it. */
	flightUsd?: number;
	/** The last session's ledger and the balance read before and after differ by more than 10 % (§11): by how much (0.15 = 15 %). */
	drift?: number;
	/** The card of the last session (the picker marks it). */
	lastCard?: string;
	/** What the own card cost today (the machine's ledger). */
	todayUsd?: number;
	/** The flight («Check»): running, and its lines. */
	flight?: { running: boolean; lines: string[]; ok?: boolean };
	/** «My machine» (§14.2): the field holds an invite line; its card once it answered. */
	my?: { card?: string; crew?: { people: number; shareUsd?: number } };
	/** The live balance: what is left, about how many hours of this card, low (amber), whether it covers an hour. */
	money?: { usd: number; hours: number | null; low: boolean; coversHour: boolean; billing: string };
	/** The key as the last check left it (one sentence; `keyPage`: the button to Vast's page for a new key). */
	keyState?: { ok: boolean; words?: string; keyPage?: boolean };
	keysPage?: string;
	/** The kept disk: until when, its storage rate and what the time left costs. */
	kept?: { until: number; usdHour: number; usdLeft: number; card: string } | null;
	/** The charging switch: on = a machine exists now and is charged; why it last turned. */
	charging?: { on: boolean; jobs: number; turned?: { on: boolean; why: string; at: number } };
	/** The check's hard cap. */
	flightCapUsd?: number;
	/** The cards on offer now, smallest to largest (shown when the card is turned on), and the one picked for this project. */
	cards?: OwnCard[];
	cardName?: string | null;
	/** The running card's class (its full builds), and whether the free Hugging Face key is in Settings. */
	cardClass?: "light" | "fast" | "big" | null;
	trafficUsd?: number;
	/** Wish 157: what ON will do — the last card back with its models, or a new card that downloads them. */
	resume?: "same" | "new" | null;
	resumeMinutes?: number | null;
	hfKey?: boolean;
	/** The project's models on the card: ready of all (put there in the background at ON). */
	models?: { ready: number; of: number } | null;
	/** The models' volume: kept until (after OFF), in use now, its storage price an hour. */
	volume?: { until: number | null; inUse: boolean; sizeGb: number; usdHour: number | null } | null;
	/** The idle reminder while ON. */
	reminder?: { minutes: number; offAt: number | null; usdHour: number | null } | null;
	/** The disk the app chose: the project's models + ComfyUI + headroom (`all`: no own model picked, the whole list). */
	disk?: { gb: number; modelsGb: number; models: number; all: boolean; usdHour: number | null; allGb?: number; allModels?: number; allUsdHour?: number | null };
	/** The steps of the last check and key check, and the last calls to Vast (no secrets): «⋯ → Details». */
	diag?: {
		start?: { trace: string[]; addr: string | null; log: string };
		check?: { steps: OwnStep[] } | null;
		flight?: { steps: OwnStep[]; destroyed?: boolean | null; usdBefore?: number; usdAfter?: number; spentUsd?: number; running?: boolean } | null;
		calls: Array<{ call: string; status: number; code?: string; ms: number }>;
	};
}

export interface OwnCard {
	card: string;
	cls: "light" | "fast" | "big";
	vramGb: number;
	usdHour: number;
	offers: number;
	pictureSeconds?: number;
	videoSeconds?: number;
	models: Array<{ id: string; title: string; fit: "full" | "slow" | "no"; seconds?: number; needGb?: number }>;
	recommended?: boolean;
	setupMinutes?: number;
	ramGb?: number;
}

export interface OwnStep {
	step: string;
	verdict: string;
	line?: string;
	status?: number;
	code?: string;
}

const DEFAULT_CAPS: OwnPrefs["capUsdHour"] = { light: 0.6, fast: 1.2, big: 2.5 };
const DEFAULT_PREFS: OwnPrefs = { card: "auto", hosts: "datacenter", idleMinutes: 5, dayCapUsd: 10, capUsdHour: { ...DEFAULT_CAPS }, mode: "hold" };
const STATES: MachineState[] = ["off", "renting", "booting", "ready", "busy", "idle", "returning", "failed"];

/** The route's answer → the page's shape: the MachineView may come flat or under `machine` (both are read). */
export function readStatus(j: unknown): OwnStatus {
	const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
	const m = (o.machine && typeof o.machine === "object" ? o.machine : o) as Record<string, unknown>;
	const state = STATES.includes(m.state as MachineState) ? (m.state as MachineState) : "off";
	const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
	const p = (o.prefs && typeof o.prefs === "object" ? o.prefs : {}) as Partial<OwnPrefs>;
	const bal = n(o.balance) ?? n((o.balance as { usd?: unknown } | undefined)?.usd);
	return {
		key: o.key === true || (o.key === undefined && bal !== undefined),
		...(typeof o.hint === "string" ? { hint: o.hint } : {}),
		machine: {
			state,
			...(typeof m.stage === "string" ? { stage: m.stage } : {}),
			...(n(m.percent) !== undefined ? { percent: n(m.percent) } : {}),
			...(typeof m.card === "string" ? { card: m.card } : {}),
			...(n(m.usdHour) !== undefined ? { usdHour: n(m.usdHour) } : {}),
			...(n(m.since) !== undefined ? { since: n(m.since) } : {}),
			...(n(m.sessionUsd) !== undefined ? { sessionUsd: n(m.sessionUsd) } : {}),
			...(n(m.idleReturnsAt) !== undefined ? { idleReturnsAt: n(m.idleReturnsAt) } : {}),
			...(typeof m.words === "string" ? { words: m.words } : {}),
		},
		balance: bal ?? null,
		prefs: {
			...DEFAULT_PREFS,
			...p,
			capUsdHour: {
				...DEFAULT_CAPS,
				...Object.fromEntries(
					Object.entries((p.capUsdHour ?? {}) as Record<string, unknown>).filter(([k, v]) => k in DEFAULT_CAPS && typeof v === "number" && Number.isFinite(v)),
				),
			},
		},
		...(o.my && typeof o.my === "object"
			? (() => {
					const my = o.my as { card?: unknown; crew?: { people?: unknown; shareUsd?: unknown } };
					const crew =
						my.crew && typeof my.crew.people === "number"
							? { people: my.crew.people, ...(typeof my.crew.shareUsd === "number" ? { shareUsd: my.crew.shareUsd } : {}) }
							: undefined;
					return { my: { ...(typeof my.card === "string" ? { card: my.card } : {}), ...(crew ? { crew } : {}) } };
				})()
			: {}),
		...(n(o.flightUsd) !== undefined ? { flightUsd: n(o.flightUsd) } : {}),
		...(n((o.lastSession as { drift?: unknown } | null | undefined)?.drift) ? { drift: n((o.lastSession as { drift?: unknown }).drift) } : {}),
		...(typeof (o.lastSession as { card?: unknown } | null | undefined)?.card === "string" ? { lastCard: (o.lastSession as { card: string }).card } : {}),
		...(n(o.todayUsd) !== undefined ? { todayUsd: n(o.todayUsd) } : {}),
		...(o.money && typeof o.money === "object" && n((o.money as { usd?: unknown }).usd) !== undefined
			? (() => {
					const mo = o.money as Record<string, unknown>;
					return {
						money: {
							usd: n(mo.usd) as number,
							hours: n(mo.hours) ?? null,
							low: mo.low === true,
							coversHour: mo.coversHour !== false,
							billing: typeof mo.billing === "string" ? mo.billing : "https://cloud.vast.ai/billing/",
						},
					};
				})()
			: {}),
		...(o.keyState && typeof o.keyState === "object"
			? {
					keyState: {
						ok: (o.keyState as { ok?: unknown }).ok === true,
						...(typeof (o.keyState as { words?: unknown }).words === "string" ? { words: (o.keyState as { words: string }).words } : {}),
						...((o.keyState as { keyPage?: unknown }).keyPage === true ? { keyPage: true } : {}),
					},
				}
			: {}),
		...(typeof o.keysPage === "string" ? { keysPage: o.keysPage } : {}),
		...(o.kept && typeof o.kept === "object" ? { kept: o.kept as OwnStatus["kept"] } : {}),
		...(o.charging && typeof o.charging === "object"
			? {
					charging: {
						on: (o.charging as { on?: unknown }).on === true,
						jobs: n((o.charging as { jobs?: unknown }).jobs) ?? 0,
						...((o.charging as { turned?: unknown }).turned && typeof (o.charging as { turned?: unknown }).turned === "object"
							? { turned: (o.charging as { turned: { on: boolean; why: string; at: number } }).turned }
							: {}),
					},
				}
			: {}),
		...(n(o.flightCapUsd) !== undefined ? { flightCapUsd: n(o.flightCapUsd) } : {}),
		...(Array.isArray(o.cards) ? { cards: (o.cards as OwnCard[]).filter((c) => c && typeof c.card === "string" && typeof c.usdHour === "number") } : {}),
		...(typeof o.cardName === "string" || o.cardName === null ? { cardName: o.cardName as string | null } : {}),
		...(typeof o.cardClass === "string" ? { cardClass: o.cardClass as OwnStatus["cardClass"] } : {}),
		...(o.hfKey === true ? { hfKey: true } : {}),
		...(typeof o.trafficUsd === "number" ? { trafficUsd: o.trafficUsd } : {}),
		...(o.resume === "same" || o.resume === "new" ? { resume: o.resume } : {}),
		...(typeof o.resumeMinutes === "number" ? { resumeMinutes: o.resumeMinutes } : {}),
		...(o.models && typeof o.models === "object" ? { models: o.models as OwnStatus["models"] } : {}),
		...(o.volume && typeof o.volume === "object" ? { volume: o.volume as OwnStatus["volume"] } : {}),
		...(o.reminder && typeof o.reminder === "object" ? { reminder: o.reminder as OwnStatus["reminder"] } : {}),
		...(o.disk && typeof o.disk === "object" && n((o.disk as { gb?: unknown }).gb) !== undefined ? { disk: o.disk as OwnStatus["disk"] } : {}),
		...(o.diag && typeof o.diag === "object" ? { diag: o.diag as OwnStatus["diag"] } : {}),
		...(o.flight && typeof o.flight === "object"
			? {
					flight: {
						running: (o.flight as { running?: unknown }).running === true,
						lines: Array.isArray((o.flight as { lines?: unknown }).lines)
							? ((o.flight as { lines: unknown[] }).lines.filter((x) => typeof x === "string") as string[])
							: [],
						...(typeof (o.flight as { ok?: unknown }).ok === "boolean" ? { ok: (o.flight as { ok: boolean }).ok } : {}),
					},
				}
			: {}),
	};
}

async function call(path: string, body?: unknown): Promise<unknown> {
	const res = await fetch(`/api/own/${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: { "Content-Type": "application/json", "X-Studio": "1" },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	const j = (await res.json().catch(() => ({}))) as { error?: string };
	if (!res.ok || (j && typeof j === "object" && typeof j.error === "string" && j.error)) throw new Error(j?.error || "The own card did not answer.");
	return j;
}

interface Store {
	status: OwnStatus | null;
	load: () => Promise<OwnStatus | null>;
	release: () => Promise<void>;
	start: () => Promise<void>;
	setPrefs: (p: Partial<OwnPrefs>) => Promise<void>;
	check: () => Promise<{ ok: boolean; usd?: number; words?: string; keyPage?: boolean; card?: string }>;
	/** «Make all and give the card back» (§14.4): this session's card goes back 2 min after the last job. */
	giveBackAfter: () => Promise<void>;
	flight: () => Promise<string[]>;
	/** The charging switch: on starts a card now; off destroys it and waits for Vast to confirm. */
	switchCharging: (on: boolean) => Promise<void>;
	/** Read the balance now (Settings opened, after a job). */
	fresh: () => Promise<void>;
	/** «Invite» (the crew's card, §14.3): a line another Gaziyav pastes to use this card. */
	invite: () => Promise<{ line?: string; words?: string }>;
	/** The card for the open project (null: the app's choice). */
	setCard: (name: string | null) => Promise<void>;
	/** «Delete the saved models»: the volume (and a stopped card) deleted now. */
	forgetModels: () => Promise<void>;
	/** «Ещё работаю». */
	snooze: () => Promise<void>;
	/** The reminder's «Нет»: paused, the mode «Авто». */
	pause: () => Promise<void>;
}

export const useOwn = create<Store>()((set, get) => ({
	status: null,
	load: async () => {
		try {
			const s = readStatus(await call("status"));
			setOwnOnOffer(s.key);
			set({ status: s });
			return s;
		} catch {
			return get().status;
		}
	},
	release: async () => {
		await call("release", {}).catch(() => {});
		await get().load();
	},
	start: async () => {
		await call("start", {}).catch(() => {});
		await get().load();
	},
	setPrefs: async (p) => {
		await call("prefs", p);
		await get().load();
	},
	check: async () => {
		const j = (await call("check", {}).catch((e) => ({ ok: false, words: (e as Error).message }))) as {
			ok?: boolean;
			usd?: number;
			words?: string;
			keyPage?: boolean;
			my?: { card?: string };
		};
		await get().load();
		return {
			ok: j.ok === true,
			...(typeof j.usd === "number" ? { usd: j.usd } : {}),
			...(typeof j.words === "string" ? { words: j.words } : {}),
			...(j.keyPage === true ? { keyPage: true } : {}),
			...(typeof j.my?.card === "string" ? { card: j.my.card } : {}),
		};
	},
	switchCharging: async (on) => {
		await call("switch", { on }).catch(() => {});
		await get().load();
	},
	invite: async () => (await call("invite", {}).catch((e) => ({ words: (e as Error).message }))) as { line?: string; words?: string },
	pause: async () => {
		try {
			set({ status: readStatus(await call("pause", {})) });
		} catch {}
	},
	snooze: async () => {
		try {
			set({ status: readStatus(await call("snooze", {})) });
		} catch {}
	},
	forgetModels: async () => {
		try {
			set({ status: readStatus(await call("forget-models", {})) });
		} catch {}
	},
	setCard: async (name) => {
		try {
			set({ status: readStatus(await call("card", { name })) });
		} catch {}
	},
	fresh: async () => {
		try {
			const s = readStatus(await call("status?fresh=1"));
			set({ status: s });
		} catch {}
	},
	giveBackAfter: async () => {
		await call("prefs", { giveBack: true }).catch(() => {});
	},
	flight: async () => {
		// it starts and answers at once; its lines come in the status while it runs (a few minutes)
		const j = (await call("flight", {})) as { started?: boolean; words?: string };
		if (j.started === false) return [j.words || "The own card did not answer."];
		const until = Date.now() + 15 * 60_000;
		for (;;) {
			await new Promise((r) => setTimeout(r, 2000));
			const s = await get().load();
			if (!s?.flight?.running || Date.now() > until) return s?.flight?.lines ?? [];
		}
	},
}));

const LIVE: MachineState[] = ["renting", "booting", "ready", "busy", "idle", "returning"];

/** The status, kept fresh while the calling component is on screen. */
export function useOwnStatus(): OwnStatus | null {
	const status = useOwn((s) => s.status);
	const live = !!status && LIVE.includes(status.machine.state);
	useEffect(() => {
		void useOwn.getState().load();
		const timer = window.setInterval(() => void useOwn.getState().load(), live ? 2000 : 15000);
		return () => window.clearInterval(timer);
	}, [live]);
	return status;
}
