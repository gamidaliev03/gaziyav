// The own card's API inside the app (docs/OWN-GPU.md §8): package C's provider calls this, the /api/own routes and the
// shell's hooks (GaziyavShell/modules/own-gpu.js) reach it. One controller per server process, kept on globalThis
// (Next loads a module once per route bundle). Data in the app's data folder: own-gpu.json (the ledger),
// own-gpu-hosts.json (the host book), own-gpu-prefs.json (the row's settings).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { currentProxy } from "@/net/proxy";
import { supportDir } from "@/platform/paths";
import { StudioError } from "@/studio/server/errors";
import { serviceKey } from "@/studio/server/providers/services";
import { HostBook } from "./host/hostbook";
import { formatInvite } from "./host/invite";
import { listenForVastKey, myInvite, onVastKey, vastApiKey, vastHint, vastKey } from "./host/key";
import { ManualHost, PickHost } from "./host/manual";
import type { CardClass, Host } from "./host/types";
import { cachedOffers, OFFERS_TTL_MS, ONSTART_EXTRA, VAST_BILLING_PAGE, VAST_KEYS_PAGE, VastHost } from "./host/vast";
import { classOf } from "./host/offers";
import { cardChoices, diskPlanGb } from "./cards";
import { type Clock, realClock } from "./machine/clock";
import { G } from "./machine/guards";
import {
	CAP_USD_HOUR,
	Controller,
	DEFAULT_PREFS,
	type EnsureOptions,
	type MachineNeed,
	type MachineView,
	type OwnPrefs,
	type Road,
	type WorkerBundle,
} from "./machine/controller";
import { checkRun, type DiagStep, flightRun, lastCalls, noteCall, runLines, setCheckRun, stepOf } from "./diag";
import { FLIGHT_CAP_USD, type FlightResult, flightQuote, runFlight } from "./machine/flight";
import { Ledger } from "./machine/ledger";
import { balanceDrift } from "./machine/session";
import { hello, send, sendJson, setProxySource } from "./transport/client";
import { myMachineWords } from "./words";
import { download, upload } from "./transport/files";

export type { MachineView, OwnPrefs } from "./machine/controller";
export type { CardClass } from "./host/types";
export { OwnLost } from "./machine/controller";

type Port = {
	on: (e: string, f: (m: unknown) => void) => void;
	postMessage: (m: unknown) => void;
};
type Holder = {
	__gzOwn?: {
		c: Controller;
		prefsFile: string | null;
		prefs: OwnPrefs;
		balance?: {
			ok: boolean;
			usd?: number;
			words?: string;
			fault?: string;
			at: number;
		};
		/** The last key check's answer (the row's word and sentence); when Vast did not answer, it is checked again by itself. */
		keyState?: { ok: boolean; words?: string; keyPage?: boolean; at: number };
		recheck?: ReturnType<typeof setTimeout>;
		/** When Claude's connector last started a batch (generate {items}): its own jobs give the card back after it. */
		batchAt?: number;
		/** After the card went back: the balance read at once and again a minute later (no money may move between them). */
		afterReturn?: Array<{ at: number; usd?: number }>;
		/** The last look at the host for machines of this install's label: when, and how many. */
		machinesNow?: { at: number; count: number | null };
		flight?: { running: boolean; lines: string[]; result?: FlightResult };
		listening?: boolean;
		/** The open project's own-card models (its Services picks), read in the background: the disk plan and the card list. */
		scope?: {
			projectId: string | null;
			ids: string[];
			image?: string;
			video?: string;
			at: number;
		};
		/** The background read of the card offers (one at a time, through the app-wide Vast gate). */
		offersAt?: number;
		offersRun?: Promise<void>;
		volumeSyncAt?: number;
		/** Wish 157: would ON get the same stopped card back (read every minute while one is kept and the card is off). */
		resume?: { value: "same" | "new" | null; at: number };
		balanceRun?: Promise<unknown>;
	};
};
const g = globalThis as Holder;

/** A unit test without a data folder of its own must not touch the profile of the Mac it runs on (paid-jobs.ts's rule). */
const sandboxed = () => process.env.NODE_ENV === "test" && !process.env.LIPSYNC_HOME && !process.env.STUDIO_SUPPORT_DIR && !process.env.STUDIO_DATA_DIR;
const dataDir = () => process.env.LIPSYNC_HOME || supportDir();
const dataFile = (name: string) => (sandboxed() ? null : path.join(dataDir(), name));

/** The image when the bundle's metadata names none: a host-cached public base image (B pins the real one by digest). */
const FALLBACK_IMAGE = "vastai/pytorch:latest";
const MAX_BOOT = 4048;

let bundleCache: { key: string; b: WorkerBundle } | null = null;

/**
 * The worker the app uploads itself (§5): `<public>/own-gpu/worker.tgz` (built by gaziyav-gpu-worker/pack.mjs), its
 * metadata `worker-bundle.json` beside it ({sha256, version, image, boot}) — or, when the metadata lacks them, the
 * sha256 computed here and the boot command made here from `bootstrap.py` beside it (zlib + base64, ≤ 4048 characters).
 */
export function workerBundle(): WorkerBundle {
	// GZ_OWN_BUNDLE_DIR: self-tests only (a stand-in bundle when the build carries none yet)
	const dir = (process.env.STUDIO_TEST === "1" && process.env.GZ_OWN_BUNDLE_DIR) || path.join(process.cwd(), "public", "own-gpu");
	const file = path.join(dir, "worker.tgz");
	let st: fs.Stats;
	try {
		st = fs.statSync(file);
	} catch {
		throw new StudioError("The own card's worker is missing from this build.", {
			plain: true,
		});
	}
	const key = `${file}:${st.size}:${st.mtimeMs}`;
	if (bundleCache?.key === key) return bundleCache.b;
	// the metadata: beside the tarball (the built app), or src/owngpu/worker-bundle.json (package B's pack.mjs, development)
	let meta: {
		sha256?: string;
		version?: string;
		image?: string;
		boot?: string;
	} = {};
	for (const f of [path.join(dir, "worker-bundle.json"), path.join(process.cwd(), "src", "owngpu", "worker-bundle.json")]) {
		try {
			meta = JSON.parse(fs.readFileSync(f, "utf8"));
			break;
		} catch {}
	}
	const sha256 = /^[0-9a-f]{64}$/.test(meta.sha256 ?? "") ? (meta.sha256 as string) : crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
	let boot = meta.boot ?? "";
	if (!boot) {
		let py: Buffer;
		try {
			py = fs.readFileSync(path.join(dir, "bootstrap.py"));
		} catch {
			throw new StudioError("The own card's worker is missing from this build.", { plain: true });
		}
		// as gaziyav-gpu-worker/tools/oneline.py does: lines starting with «#» and blank lines dropped, zlib level 9, base64
		const body = `${py
			.toString("utf8")
			.split(/\r?\n/)
			.filter((l) => l.trim() && !l.startsWith("#"))
			.join("\n")}\n`;
		const b64 = zlib.deflateSync(Buffer.from(body, "utf8"), { level: 9 }).toString("base64");
		boot = `python3 -c "import zlib,base64;exec(zlib.decompress(base64.b64decode('${b64}')))"`;
	}
	// the bootstrap rides in the instance's onstart, with its background wrapper: the whole within Vast's 4048 characters
	if (boot.length + ONSTART_EXTRA > MAX_BOOT)
		throw new StudioError("The own card's worker is missing from this build.", {
			plain: true,
		});
	const b: WorkerBundle = {
		file,
		sha256,
		image: meta.image || process.env.GZ_OWN_IMAGE || FALLBACK_IMAGE,
		boot,
		version: meta.version,
	};
	bundleCache = { key, b };
	return b;
}

const testMode = () => process.env.STUDIO_TEST === "1";

/**
 * Self-tests only (STUDIO_TEST=1, the harness's own-gpu-loop.mjs): a short idle return and a short lease, so «given back
 * when idle» and «returns itself when the app is killed» are seen in seconds. Never read outside a test.
 */
function testTimers() {
	if (!testMode()) return;
	const idle = Number(process.env.GZ_OWN_TEST_IDLE_S);
	if (idle > 0) G.idleOverrideMin = idle / 60;
	const remind = Number(process.env.GZ_OWN_TEST_HOLD_REMIND_S);
	if (remind > 0) G.holdRemindMs = remind * 1000;
	const lease = Number(process.env.GZ_OWN_TEST_LEASE_S);
	if (lease > 0) {
		G.leaseSeconds = lease;
		G.leaseEveryMs = Math.max(1000, Math.round((lease * 1000) / 4));
		G.silentMs = Math.max(3000, lease * 1000);
	}
}

function readPrefs(file: string | null): OwnPrefs {
	if (!file) return { ...DEFAULT_PREFS };
	try {
		return cleanPrefs({
			...DEFAULT_PREFS,
			...JSON.parse(fs.readFileSync(file, "utf8")),
		});
	} catch {
		return { ...DEFAULT_PREFS };
	}
}

function cleanPrefs(p: Partial<OwnPrefs>): OwnPrefs {
	const card = ["auto", "light", "fast", "big"].includes(String(p.card)) ? (p.card as OwnPrefs["card"]) : DEFAULT_PREFS.card;
	const hosts = "verified" as const;
	void p.hosts;
	const idleMinutes = ([2, 5, 10, 20] as const).find((m) => m === Number(p.idleMinutes)) ?? DEFAULT_PREFS.idleMinutes;
	const cap = Number(p.dayCapUsd);
	const least = testMode() ? 0.0001 : 0.5;
	const dayCapUsd = Number.isFinite(cap) && cap >= least && cap <= 500 ? Math.round(cap * 100) / 100 : DEFAULT_PREFS.dayCapUsd;
	const caps = (p.capUsdHour ?? {}) as Partial<Record<CardClass, unknown>>;
	const capUsdHour = { ...CAP_USD_HOUR };
	for (const k of ["light", "fast", "big"] as CardClass[]) {
		const n = Number(caps[k]);
		if (Number.isFinite(n) && n >= 0.05 && n <= 20) capUsdHour[k] = Math.round(n * 100) / 100;
	}
	const mode = p.mode === "auto" || p.mode === "off" ? p.mode : "hold";
	// nothing is kept after off or quit: the card and its disk go together (the owner, 29.11: «чтоб вырубалось при
	const keepHours = 0 as const;
	void p.keepHours;
	const cardName = typeof p.cardName === "string" && /^[A-Za-z0-9 .\-]{2,40}$/.test(p.cardName) ? p.cardName : undefined;
	const used: Record<string, string[]> = {};
	for (const [k, v] of Object.entries((p as { usedByProject?: Record<string, unknown> }).usedByProject ?? {}))
		if (Array.isArray(v) && Object.keys(used).length < 200) used[k] = v.filter((x): x is string => typeof x === "string" && x.startsWith("own/")).slice(0, 60);
	const byProject: Record<string, string> = {};
	for (const [k, v] of Object.entries((p as { cardByProject?: Record<string, unknown> }).cardByProject ?? {}))
		if (typeof v === "string" && /^[A-Za-z0-9 .\-]{2,40}$/.test(v) && Object.keys(byProject).length < 200) byProject[k] = v;
	return {
		card,
		hosts,
		idleMinutes,
		dayCapUsd,
		capUsdHour,
		economy: p.economy === true,
		mode,
		keepHours,
		...(cardName ? { cardName } : {}),
		cardByProject: byProject,
		usedByProject: used,
		remindMinutes: ([5, 10, 20] as const).find((m) => m === Number((p as { remindMinutes?: unknown }).remindMinutes)) ?? 10,
		autoOff: (p as { autoOff?: unknown }).autoOff !== false,
		...((p as { volume?: unknown }).volume === true ? { volume: true } : {}),
		...(p.diskAll === true ? { diskAll: true } : {}),
	};
}

const realRoad: Road = {
	hello: (addr, token, o) => hello(addr, token, o),
	json: (link, method, p, body, o) => sendJson(link, method, p, body, o),
	send: (link, method, p, o) => send(link, method, p, o),
	upload: (link, file, sha, o) => upload(link, file, sha, o),
	download: (link, jobId, n, dest, o) => download(link, jobId, n, dest, o),
};

function tellShell(m: MachineView, busy: boolean) {
	const port = (process as unknown as { parentPort?: Port }).parentPort;
	try {
		port?.postMessage({
			type: "own-gpu-state",
			state: m.state,
			busy,
			exists: m.state !== "off" && m.state !== "failed",
		});
	} catch {}
}

/** Builds the controller (tests may pass their own host, road, clock and bundle). */
export function makeController(
	o: {
		host?: Host;
		road?: Road;
		clock?: Clock;
		bundle?: () => WorkerBundle;
		prefs?: () => OwnPrefs;
		ledgerFile?: string | null;
		bookFile?: string | null;
	} = {},
): Controller {
	const clock = o.clock ?? realClock;
	return new Controller({
		// the field holds a Vast.ai key or the invite line of «My machine» (§14.2): the host follows what it holds
		host: o.host ?? new PickHost(new VastHost({ key: vastApiKey, onCall: noteCall }), new ManualHost({ invite: myInvite })),
		ledger: new Ledger(o.ledgerFile === undefined ? dataFile("own-gpu.json") : o.ledgerFile),
		book: new HostBook(o.bookFile === undefined ? dataFile("own-gpu-hosts.json") : o.bookFile),
		clock,
		road: o.road ?? realRoad,
		bundle: o.bundle ?? workerBundle,
		prefs: o.prefs ?? (() => state().prefs),
		diskPlan: (cls) => diskNow(cls).gb,
		turnOff: async () => {
			await pauseCard();
			state().c.tell(W_AUTO_OFF);
		},
		emitRemind: (minutes, usdHour) => {
			try {
				void minutes;
				void usdHour;
				const body = "Карта включена. Вы ещё здесь? Без ответа она выключится через минуту.";
				(process as unknown as { parentPort?: Port }).parentPort?.postMessage({ type: "own-gpu-remind", body });
			} catch {}
		},
		// pay as you grow: the models' volume holds what this project uses now (+25 %), nothing reserved ahead
		volumePlan: (cls) => {
			const s = state();
			const pid = s.scope?.projectId;
			return diskPlanGb(cls, s.scope?.ids ?? [], { used: pid ? (s.prefs.usedByProject?.[pid] ?? []) : [] }).gb;
		},
		onModel: (model) => noteUsed(model),
		emit: tellShell,
		// the user's own Hugging Face key (Settings → Services) opens gated weights; it goes to the card with the packs only
		hfToken: () => serviceKey("huggingface") || null,
		log: (line) => console.warn(line),
	});
}

function state(): NonNullable<Holder["__gzOwn"]> {
	if (g.__gzOwn) return g.__gzOwn;
	const prefsFile = dataFile("own-gpu-prefs.json");
	const read = readPrefs(prefsFile);
	// a launch has no card (the quit deleted it): «Keep on» is not kept across a restart — back to «Auto» (the owner, 29.11:
	// «при выходе из Газиява отрубаться должно; какого хуя карта в режиме On, хотя карты нету после перезапуска»)
	// (29.11 «вкл и выкл, без авто»: a launch starts with the card off; ON is one press)
	const holder = { prefsFile, prefs: read.mode !== "off" ? cleanPrefs({ ...read, mode: "off" }) : read } as NonNullable<Holder["__gzOwn"]>;
	g.__gzOwn = holder;
	testTimers();
	setProxySource(currentProxy);
	holder.c = makeController();
	holder.c.d.ledger.ensureSaved();
	holder.c.armKept();
	// the models are kept only while Gaziyav is open: a launch deletes what a crash or a forced quit left
	void holder.c.forgetAll("launch").catch(() => {});
	// money must provably not leak: when the card has gone back, the balance is read at once and again later
	let was = holder.c.view().state;
	holder.c.on((m) => {
		const before = was;
		was = m.state;
		if (m.state !== "off" || before === "off" || before === "failed" || myInvite()) return;
		const read = async () => {
			const b = await holder.c.d.host.check().catch(() => null);
			(holder.afterReturn ??= []).push({
				at: Date.now(),
				...(b?.ok && b.usd !== undefined ? { usd: b.usd } : {}),
			});
			if (holder.afterReturn.length > 4) holder.afterReturn.splice(0, holder.afterReturn.length - 4);
		};
		holder.afterReturn = [];
		void read();
		setTimeout(() => void read(), testMode() ? 4000 : 60_000);
		void machinesNow().catch(() => {});
	});
	listenShell();
	// the sweep and the take-back after a restart, as soon as the key is there (it comes from the shell as a message)
	const begin = () => {
		if (!vastKey()) return;
		void holder.c.reattach().finally(() => holder.c.startSweeps());
	};
	onVastKey(begin);
	listenForVastKey();
	begin();
	return holder;
}

/** Quit, sleep and wake from the shell (GaziyavShell/modules/own-gpu.js), on the channel the keys already use. */
function listenShell() {
	const holder = g.__gzOwn;
	const port = (process as unknown as { parentPort?: Port }).parentPort;
	if (!port || !holder || holder.listening) return;
	holder.listening = true;
	port.on("message", (m) => {
		const d = ((m as { data?: unknown })?.data ?? m) as {
			type?: string;
			event?: string;
		};
		if (d?.type !== "own-gpu") return;
		const c = holder.c;
		const done = () => port.postMessage({ type: "own-gpu-done", event: d.event });
		if (d.event === "quit")
			void c
				.release("quit")
				.then(() => c.forgetAll("quit"))
				.finally(done);
		else if (d.event === "sleep") void c.sleep().finally(done);
		else if (d.event === "wake") void c.wake().finally(done);
		else if (d.event === "state") tellShell(c.view(), c.jobs.size > 0);
	});
}

// ───────────────────────── §8 ─────────────────────────

export function machine(): MachineView {
	return state().c.view();
}

export function onMachine(cb: (m: MachineView) => void): () => void {
	return state().c.on(cb);
}

/**
 * §8, with three optional additions (named in the report): `need.also` (lighter classes the model also runs on),
 * `need.loadSeconds` (the manifest's load time: the ring's last stage), `o.onPercent` (the start's ring, §11: one whole
 * percent that only grows; it keeps coming through the model's load after this resolves, until the ring is full) and
 * `o.giveBack` («and give back»: a 2 min idle).
 */
export async function ensureMachine(
	need: {
		model: string;
		cls: CardClass;
		packs: string[];
		downloadGb: number;
		also?: CardClass[];
		loadSeconds?: number;
	},
	o: {
		signal?: AbortSignal;
		onStage?: (s: string) => void;
		onPercent?: (pct: number) => void;
		giveBack?: boolean;
	} = {},
): Promise<void> {
	const s = state();
	if (s.flight?.running) throw new StudioError("The own card is being checked; it is free again in a few minutes.", { plain: true });
	return s.c.ensureMachine(need as MachineNeed, o as EnsureOptions);
}

export async function own(p: string, init?: RequestInit & { timeoutMs?: number }): Promise<Response> {
	return state().c.own(p, init);
}

export async function sendFile(file: string): Promise<string> {
	return state().c.sendFile(file);
}

export async function fetchResult(jobId: string, n: number, dest: string, o?: { signal?: AbortSignal; expect?: string }): Promise<void> {
	return state().c.fetchResult(jobId, n, dest, o);
}

export function jobStarted(id: string): void {
	const s = state();
	// a batch from Claude's connector (generate {items}, §14.4) asked for the card back right after it: its own jobs
	// start within a minute of that ask and the session's card then goes back 2 min after the last one
	if (s.batchAt && Date.now() - s.batchAt < 60_000) giveBackAfterBatch();
	s.c.jobStarted(id);
}

/** The connector's `generate {items}` (§14.4): the own jobs of this batch give the card back 2 min after the last. */
export function batchGiveBack(): void {
	state().batchAt = Date.now();
}

/** The card's probe (Python, torch, CUDA, compute level, wheels): for Claude's connector, when a card is on. */
export async function probeCard(): Promise<{ ok: boolean; probe?: unknown; words?: string }> {
	const c = state().c;
	if (!c.isUp() || !c.link) return { ok: false, words: "Turn the card on first: the probe reads the card that is on." };
	const r = await c.d.road.json(c.link, "GET", "/v1/probe", undefined, { timeoutMs: 600_000 }).catch((e) => ({ error: String((e as Error).message) }));
	return { ok: !(r as { error?: string }).error, probe: r };
}

/** The card's own log (the worker's lines: a failed run's real reason), for Claude and the diagnostics; the card that is on. */
export async function cardLog(lines = 300): Promise<{ ok: boolean; lines?: string[]; words?: string }> {
	const c = state().c;
	if (!c.isUp() || !c.link) return { ok: false, words: "Turn the card on first: the log is read from the card that is on." };
	const r = (await c.d.road.json(c.link, "GET", `/v1/log?lines=${Math.max(20, Math.min(2000, Math.round(lines)))}`, undefined, { timeoutMs: 30_000 }).catch((e) => ({
		error: String((e as Error).message),
	}))) as { lines?: string[]; error?: string };
	return r.error ? { ok: false, words: r.error } : { ok: true, lines: r.lines ?? [] };
}

const W_AUTO_OFF = "The card stood idle and was turned off by itself; your models are kept, ON brings it back quickly.";

/**
 * The reminder's «Нет» or its silent minute (wish 160): the card is paused (stopped, its models kept) and the mode becomes
 * «Авто» — the next Generate restarts the paused card by itself with no download. Only the switch's «Выкл.» blocks starts.
 */
export async function pauseCard(): Promise<void> {
	const s = state();
	await s.c.release("user");
	// the switch has two states now (29.11 «вкл и выкл, без авто»): «Нет» turns it off, as the switch shows
	if (s.prefs.mode !== "off") {
		s.prefs = cleanPrefs({ ...s.prefs, mode: "off" });
		try {
			if (s.prefsFile) fs.writeFileSync(s.prefsFile, JSON.stringify(s.prefs), { mode: 0o600 });
		} catch {}
	}
}

/** WISHES 161: the library voices' samples made on the card that is on (each missing one from its description). */
export async function makeVoiceLibrary(
	o: { ids?: string[]; signal?: AbortSignal; shipTo?: string } = {},
): Promise<{ made: string[]; failed: Array<{ id: string; why: string }>; have: string[]; shipped?: number; words?: string }> {
	const { VOICE_LIBRARY } = await import("./voice-library");
	const { libraryDir, librarySample } = await import("./voice-library-files");
	// the release build's copy (nobody copies out of the data folder by hand): only a web tree's public/own-voices folder
	let ship: string | null = null;
	if (o.shipTo) {
		const to = path.resolve(o.shipTo);
		const data = path.resolve(libraryDir(), "..");
		const ok =
			path.isAbsolute(o.shipTo) &&
			!o.shipTo.split(/[\\/]/).includes("..") &&
			/[\\/]apps[\\/]web[\\/]public[\\/]own-voices$/.test(to) &&
			!to.startsWith(data + path.sep) &&
			to !== data;
		if (!ok)
			return {
				made: [],
				failed: [],
				have: [],
				words: "shipTo must be an absolute …/apps/web/public/own-voices folder of a source tree, outside the app's data.",
			};
		fs.mkdirSync(to, { recursive: true });
		ship = to;
	}
	const { runModal, fetchModalResult } = await import("@/modal/provider");
	fs.mkdirSync(libraryDir(), { recursive: true });
	const made: string[] = [];
	const failed: Array<{ id: string; why: string }> = [];
	const have: string[] = [];
	for (const v of VOICE_LIBRARY) {
		if (o.ids?.length && !o.ids.includes(v.id)) continue;
		if (librarySample(v.id)) {
			have.push(v.id);
			continue;
		}
		try {
			const a = await runModal("modal/qwen3-tts-design", { text: v.line, language: v.lang, instruct: v.instruct, tts_mode: "design" }, "audio", { signal: o.signal });
			if (!a.audio?.url) throw new Error("no file");
			await fetchModalResult(a.audio.url, path.join(libraryDir(), `${v.id}.wav`), o.signal);
			made.push(v.id);
			if (ship) fs.copyFileSync(path.join(libraryDir(), `${v.id}.wav`), path.join(ship, `${v.id}.wav`));
		} catch (e) {
			failed.push({ id: v.id, why: String((e as Error).message).slice(0, 120) });
		}
	}
	// the ones made earlier go to the release build's folder too
	let shipped = made.length;
	if (ship)
		for (const id of have) {
			const f = librarySample(id);
			if (f && path.dirname(f) !== ship) {
				fs.copyFileSync(f, path.join(ship, `${id}.wav`));
				shipped++;
			}
		}
	return { made, failed, have, ...(ship ? { shipped } : {}) };
}

/** «Ещё работаю»: the idle reminder goes until new idle time. */
export function snooze(): void {
	state().c.snooze();
}

/** «Delete the saved models»: the card (if any) is given back, the volume deleted at once and confirmed gone. */
export async function forgetModels(): Promise<{ ok: boolean }> {
	const c = state().c;
	if (c.exists()) await switchCharging(false);
	const k = c.kept();
	if (k) await c.dropKept("user");
	return { ok: await c.dropVolume("user") };
}

/** The packs on the running card now (none while it is off), and its class: «+ the model loads» only for the rest. */
export function onCard(): { up: boolean; cls?: CardClass; packs: string[]; mbps?: number } {
	const c = state().c;
	return { up: c.isUp(), ...(c.cls ? { cls: c.cls } : {}), packs: [...c.packsReady], ...(c.offer ? { mbps: c.d.book.downMBps(c.offer.host) } : {}) };
}

/**
 * Wish 163: the card a job's time is told for — the one that is on, else the one picked, else the cheapest offer seen of
 * that class on which the need runs in a sensible time (what «Auto» takes); null when no offer was read yet.
 */
export function cardFor(cls: CardClass, slow?: (card: string, vramGb: number) => boolean): { card: string; vramGb: number } | null {
	const c = state().c;
	if (c.isUp() && c.offer) return { card: c.offer.card, vramGb: c.offer.vramMb / 1024 };
	const list = c.lastOffers.get(cls) ?? [];
	const picked = state().prefs.cardName;
	const o = (picked && list.find((x) => x.card === picked)) || list.find((x) => !slow?.(x.card, x.vramMb / 1024)) || list[0];
	return o ? { card: o.card, vramGb: o.vramMb / 1024 } : null;
}

/** A job's own timing line into the card's trace (status diag.start.trace). */
/**
 * Wish 164 («можно же всегда Cancel нажать»): a card still starting for the jobs (not by the owner's switch) stops at once —
 * what was rented is destroyed, nothing more is charged. True when one was stopped.
 */
export async function cancelJobStart(): Promise<boolean> {
	const c = state().c;
	if (c.isUp() || !c.exists() || c.turned?.why !== "job") return false;
	await c.release("user");
	return true;
}

export function jobNote(line: string): void {
	state().c.note(line);
}

/** `gpuSeconds` (optional): the worker's figure for the job, for the per-job split of the session's dollars. */
export function jobEnded(id: string, gpuSeconds?: number): void {
	const s = state();
	s.c.jobEnded(id, gpuSeconds);
	// the balance is read again after every job
	if (s.balance) s.balance.at = 0;
}

export async function release(why: "user" | "idle" | "quit" | "sleep" | "cap"): Promise<void> {
	return state().c.release(why);
}

/** `usdHour`: the rate of the offer the start would take (0 on «My machine»). */
export function startEstimate(need: { cls: CardClass; downloadGb: number }): { seconds: number; usd: number; usdHour?: number } | null {
	const c = state().c;
	const e = c.startEstimate(need);
	// nothing read yet: the one background read of the offers (never a Vast call per price label), the next price has them
	if (!e && vastKey() && !c.lastOffers.has(need.cls)) readOffersSoon();
	return e;
}

export function prefs(): OwnPrefs {
	return { ...state().prefs };
}

export function setPrefs(p: Partial<OwnPrefs> & { giveBack?: boolean }): void {
	const s = state();
	// «Make all and give the card back» (§14.4): not a setting — this session's card goes back 2 min after the last job
	if (p.giveBack === true) {
		giveBackAfterBatch();
		const { giveBack: _g, ...rest } = p;
		p = rest;
		if (!Object.keys(p).length) return;
	}
	const was = s.prefs.mode ?? "hold";
	s.prefs = cleanPrefs({ ...s.prefs, ...p });
	const mode = s.prefs.mode ?? "hold";
	if (mode !== was) {
		s.c.clearFailure();
		// one truth: the mode moves the card at once — hold turns it on (no new rent between jobs), off destroys it
		if (mode === "hold" && !s.c.exists()) void warmUp("fast").catch((e) => s.c.tell((e as Error).message));
		if (mode === "off" && s.c.exists()) void switchCharging(false).catch(() => {});
	}
	if (s.prefsFile) {
		try {
			fs.mkdirSync(path.dirname(s.prefsFile), { recursive: true });
			fs.writeFileSync(s.prefsFile, JSON.stringify(s.prefs), { mode: 0o600 });
		} catch {}
	}
	if (s.c.isUp() && !s.c.jobs.size) s.c.armIdle();
}

/**
 * The batch (§14.4): the card of this session — the one running, or the one the batch's first job starts — is given back
 * 2 min after the last job ends, not after the row's idle time. Ends with that session.
 */
export function giveBackAfterBatch(): void {
	const c = state().c;
	c.giveBack = true;
	if (c.isUp() && !c.jobs.size) c.armIdle();
}

/** «My machine» is in the field (an invite line, §14.2): its card's name once it answered. */
export function myMachine(): {
	card?: string;
	crew?: { people: number; shareUsd?: number; usdHour?: number };
} | null {
	if (!myInvite()) return null;
	const c = state().c;
	const host = c.d.host as Partial<PickHost>;
	return {
		...(host.my?.card ? { card: host.my.card } : {}),
		...(host.my?.crew ? { crew: host.my.crew } : {}),
	};
}

/**
 * «Invite» (§14.3, the crew's card): while this app's rented card is on, one more person may use it. The line has the
 * shape of «My machine»'s (the card's address, its certificate, the member's own token): pasted into another Gaziyav's
 * Vast.ai row it is used like a computer of one's own — no renting, no bill; the renter's guards stay in force.
 */
export async function inviteLine(name = ""): Promise<{ line?: string; words?: string }> {
	const c = state().c;
	if (myInvite()) return { words: "Only the one who rents the card can invite." };
	const got = await c.invite(name).catch(() => null);
	if (!got) return { words: "Turn the card on first; then the invite line is made." };
	return {
		line: formatInvite({ token: got.token, fp: got.fp, addrs: [got.addr] }),
	};
}

/**
 * The machines of this install's label at the host now (the sweep's list; when the list may not be read, the
 * ledger's own ids asked one by one). null: the host could not be asked.
 */
export async function machinesNow(): Promise<number | null> {
	const s = state();
	const c = s.c;
	if (!vastApiKey()) return 0;
	let n: number | null = null;
	try {
		// a kept (stopped) card within its time is not a running machine: the block names it on its own line
		const keptLabel = c.kept()?.label;
		n = (await c.d.host.mine(`gz-${c.d.ledger.install}-`)).filter((l) => (l.state !== "gone" || l.error === "stopped") && l.label !== keptLabel).length;
	} catch {
		let k = 0;
		let asked = false;
		for (const rec of c.d.ledger.data.open) {
			if (!rec.instanceId || rec.state === "kept") continue;
			const live = await c.d.host.live(rec.instanceId).catch(() => null);
			if (live) asked = true;
			if (live && (live.state !== "gone" || live.error === "stopped")) k++;
		}
		n = asked || !c.d.ledger.data.open.length ? k : null;
	}
	s.machinesNow = { at: Date.now(), count: n };
	return n;
}

/** What is left of today's cap for the own card (dollars; Infinity without a cap). */
export function dayLeftUsd(): number {
	const s = state();
	const cap = s.prefs.dayCapUsd;
	return cap > 0 ? Math.max(0, cap - s.c.d.ledger.today(Date.now())) : Number.POSITIVE_INFINITY;
}

/** The Vast key is in (the own card is on offer). */
export function hasKey(): boolean {
	return !!vastKey();
}

/** This install's measured seconds of a model on a class (the host book's median), or null: then the manifest's figure stands. */
export function measuredSeconds(model: string, cls: CardClass): number | null {
	return state().c.d.book.seconds(model, cls) ?? null;
}

/** The calm line under the start's ring (§11); the quiet second line is MachineView.stage. */
export const START_LINE = "The card is starting · models are being set up, then your video starts by itself";

// ───────────────────────── for the routes ─────────────────────────

/** The key's balance (cached for a minute). */
export async function balance(fresh = false): Promise<{
	ok: boolean;
	usd?: number;
	words?: string;
	fault?: string;
} | null> {
	const s = state();
	if (!vastApiKey()) return null;
	const on = s.c.exists();
	if (!fresh && s.balance && Date.now() - s.balance.at < (on ? 30_000 : 60_000)) return s.balance;
	// one read at a time for the whole app
	s.balanceRun ??= s.c.d.host
		.check()
		.then((b) => {
			s.balance = { ...b, at: Date.now() };
		})
		.finally(() => {
			s.balanceRun = undefined;
		});
	await s.balanceRun;
	return s.balance ?? null;
}

/** The balance without waiting on Vast (the row's status answers at once): the last read; a stale one is read again in the background. `waitMs`: wait that long for a fresh read at most. */
async function balanceNow(fresh: boolean, waitMs: number): Promise<Awaited<ReturnType<typeof balance>>> {
	const s = state();
	const run = balance(fresh).catch(() => null);
	if (s.balance && !fresh) return s.balance;
	return Promise.race([run, new Promise<null>((r) => setTimeout(() => r(null), waitMs))]).then((b) => b ?? s.balance ?? null);
}

/**
 * The card offers of every class, read in the background one class after another (the app-wide Vast gate spaces the
 * calls), at most every few minutes: the card list, the price labels and the start estimate read what it left.
 */
function readOffersSoon(): void {
	const s = state();
	if (s.offersRun || myInvite() || !vastKey()) return;
	if (s.offersAt && Date.now() - s.offersAt < OFFERS_TTL_MS) return;
	s.offersAt = Date.now();
	s.offersRun = (async () => {
		for (const cls of ["light", "fast", "big"] as CardClass[]) {
			await s.c.offersFor(cls, { model: "", cls, packs: [], downloadGb: 0 }).catch(() => {});
		}
	})().finally(() => {
		s.offersRun = undefined;
	});
}

/** The open project's own-card models (its picks per job), read again every 20 s in the background. */
async function refreshScope(force = false): Promise<void> {
	const s = state();
	if (!force && s.scope && Date.now() - s.scope.at < 20_000) return;
	try {
		const { projectScope, projectPicks } = await import("@/studio/server/project-scope");
		const { jobRows } = await import("@/studio/server/providers/defaults");
		const picks = projectPicks() as Record<string, string | undefined>;
		// the project's picks, else Settings' defaults per job, when that job's service is the own card
		const pickOf = (job: string): string | undefined => {
			const p = picks[job];
			if (typeof p === "string" && p.startsWith("own/")) return p;
			try {
				const row = (jobRows() as Array<{ id: string; app?: string; project?: string }>).find((r) => r.id === job);
				const id = row?.project ?? row?.app;
				return typeof id === "string" && id.startsWith("own/") ? id : undefined;
			} catch {
				return undefined;
			}
		};
		const ids = [...new Set(["image", "video", "tts", "lipsync"].map(pickOf).filter((x): x is string => !!x))];
		const projectId = projectScope()?.projectId ?? null;
		const before = s.scope?.ids.join(",");
		// a default changed in Settings while the card is on: that model goes onto it in the background now
		if (before !== undefined && before !== ids.join(",") && s.c.isUp()) setTimeout(() => void preloadProject().catch(() => {}), 0);
		s.scope = {
			projectId,
			ids,
			image: pickOf("image"),
			video: pickOf("video"),
			at: Date.now(),
		};
		// the card picked for this project (remembered per project)
		// (a project with no pick of its own: the app's choice, not the last project's card)
		if (projectId) {
			const mine = s.prefs.cardByProject?.[projectId];
			if (mine !== s.prefs.cardName)
				s.prefs = cleanPrefs({ ...s.prefs, cardName: mine, card: mine ? cardClassOf(mine) : s.prefs.cardName ? "auto" : s.prefs.card });
		}
	} catch {}
}

/** The disk for a card of this class now: the default (chosen + used + room) or «all models» when pressed. */
function diskNow(cls: CardClass) {
	const s = state();
	const pid = s.scope?.projectId;
	return diskPlanGb(cls, s.scope?.ids ?? [], { used: pid ? (s.prefs.usedByProject?.[pid] ?? []) : [], all: s.prefs.diskAll === true });
}

/** An own-card model a job of the open project asked for: kept in that project's «already used» list. */
function noteUsed(model: string): void {
	const s = state();
	const pid = s.scope?.projectId;
	if (!pid || !model.startsWith("own/")) return;
	const have = s.prefs.usedByProject?.[pid] ?? [];
	if (have.includes(model)) return;
	setPrefs({ usedByProject: { ...(s.prefs.usedByProject ?? {}), [pid]: [...have, model] } } as Partial<OwnPrefs>);
}

/** The class of a card by its memory (wish 163: classes are memory ranges), read from the offers seen. */
const cardClassOf = (name: string): OwnPrefs["card"] => {
	const o = [...state().c.lastOffers.values()].flat().find((x) => x.card === name);
	return (o && classOf(o.card, o.vramMb)) || "auto";
};

/** The owner's card pick (null: the app's choice), remembered for the open project; the next start takes it. */
export async function setCard(name: string | null): Promise<void> {
	await refreshScope(true);
	const s = state();
	const pid = s.scope?.projectId;
	const by = { ...(s.prefs.cardByProject ?? {}) };
	if (pid) {
		if (name) by[pid] = name;
		else delete by[pid];
	}
	setPrefs({
		cardName: name ?? undefined,
		card: name ? cardClassOf(name) : "auto",
		cardByProject: by,
	} as Partial<OwnPrefs>);
	if (!name) state().prefs = cleanPrefs({ ...state().prefs, cardName: undefined });
}

/** The row's whole state: the machine, the balance, the settings, today's spend, the flight, the charging switch. */
export async function status(o: { fresh?: boolean } = {}) {
	const s = state();
	const c = s.c;
	const last = c.d.ledger.data.done.at(-1);
	const my = myMachine();
	// answers at once from state: Vast is read in the background (a fresh read is waited for 3 s at most)
	const bal = my ? null : await balanceNow(o.fresh === true, 3000);
	void refreshScope();
	readOffersSoon();
	// wish 157: is the stopped card's GPU still free (no rent: an offer on its machine), once a minute while it is kept
	if (c.kept() && !c.exists() && (!s.resume || Date.now() - s.resume.at > 60_000)) {
		s.resume = { value: s.resume?.value ?? null, at: Date.now() };
		void c
			.keptFree()
			.then((free) => {
				s.resume = { value: free === null ? null : free ? "same" : "new", at: Date.now() };
			})
			.catch(() => {});
	}
	if (!c.kept()) s.resume = undefined;
	// deleted on Vast's own site: seen here, never re-created (at most once a minute, in the background)
	if (!s.volumeSyncAt || Date.now() - s.volumeSyncAt > 60_000) {
		s.volumeSyncAt = Date.now();
		void c.syncVolume().catch(() => {});
	}
	const scope = s.scope;
	const m = c.view();
	const charging = !my && c.exists();
	// what an hour of the card costs: the one on now, else the cheapest fast offer seen, else the fast ceiling
	const rate = m.usdHour ?? c.lastOffers.get("fast")?.[0]?.usdHour ?? s.prefs.capUsdHour.fast;
	const usd = bal?.ok ? bal.usd : undefined;
	const flight = flightRun();
	return {
		key: !!vastKey(),
		hint: vastHint(),
		/** «My machine» (§14.2): set while the field holds an invite line; its card once it answered. */
		...(my ? { my } : {}),
		/** This install's label prefix at the host (gz-<install>-…): the sweep's mark. */
		install: c.d.ledger.install,
		machine: m,
		balance: bal,
		/** The live balance: what is left, about how many hours of this card it covers, low (amber), Vast's billing page. */
		money:
			usd === undefined
				? null
				: {
						usd,
						hours: rate > 0 ? Math.floor((usd / rate) * 10) / 10 : null,
						low: usd < Math.max(1, s.prefs.capUsdHour.fast),
						coversHour: usd >= s.prefs.capUsdHour.fast,
						billing: VAST_BILLING_PAGE,
						at: s.balance?.at ?? Date.now(),
					},
		/** The key as the last check left it: accepted, or one sentence (with Vast's page to make a new key). */
		keyState: s.keyState ?? null,
		keysPage: VAST_KEYS_PAGE,
		/** The charging switch: on = a machine exists at the host now and is charged; why it last turned by itself. */
		charging: {
			on: charging,
			jobs: c.jobs.size,
			...(c.turned ? { turned: c.turned } : {}),
		},
		prefs: { ...s.prefs },
		todayUsd: c.d.ledger.today(Date.now()),
		lastSession: last
			? {
					usd: last.usd ?? 0,
					seconds: last.rentedAt && last.destroyedAt ? Math.round((last.destroyedAt - last.rentedAt) / 1000) : 0,
					drift: balanceDrift(last),
					card: last.offer?.card ?? null,
				}
			: null,
		flight: s.flight
			? {
					running: s.flight.running,
					lines: s.flight.lines,
					ok: s.flight.result?.ok,
					...(flight
						? {
								steps: flight.steps,
								destroyed: flight.destroyed,
								usdBefore: flight.usdBefore,
								usdAfter: flight.usdAfter,
								spentUsd: flight.spentUsd,
							}
						: {}),
				}
			: c.d.book.data.flight
				? {
						running: false,
						lines: c.d.book.data.flight.lines,
						ok: c.d.book.data.flight.ok,
					}
				: null,
		flightUsd: flightQuote(c),
		flightCapUsd: FLIGHT_CAP_USD,
		proven: Object.keys(c.d.book.data.proven),
		/** Without secrets: the last key check's steps and the last calls to the host (call, status, the host's code). */
		diag: {
			check: checkRun() ?? null,
			flight: flight ?? null,
			calls: lastCalls(),
			start: {
				trace: c.bootTrace.slice(),
				addr: c.bootAddr ?? null,
				log: c.bootLog ? c.bootLog.split("\n").slice(-40).join("\n") : "",
			},
		},
		/** The kept disk: until when the models are kept and what that storage costs (the rate × the hours left). */
		kept: (() => {
			const k = c.kept();
			if (!k) return null;
			const left = Math.max(0, ((k.keptUntil ?? 0) - Date.now()) / 3600_000);
			return {
				until: k.keptUntil,
				usdHour: k.offer.usdHour,
				usdLeft: Math.round(k.offer.usdHour * left * 10000) / 10000,
				card: k.offer.card,
			};
		})(),
		/** Money must provably not leak: the balance read twice after the last return, and the host's own list. */
		afterReturn: s.afterReturn ?? [],
		machinesNow: s.machinesNow ?? null,
		/** The cards on offer now (the cached offers), smallest to largest: price, times, which models run; the pick. */
		cards: my
			? []
			: cardChoices(
					// only offers that passed every filter (verified, reliability, CUDA, ports, line, disk, free space, the book)
					[...c.lastOffers.values()].flat(),
					{ ids: scope?.ids ?? [], image: scope?.image, video: scope?.video },
					{
						mbpsOf: (o) => c.d.book.downMBps(o.host),
						// what ON puts on that card: the project's models up to the preload cap
						gbOf: (k) => Math.min(G.preloadCapGb, diskPlanGb(k, scope?.ids ?? []).modelsGb || 20),
					},
				),
		cardName: s.prefs.cardName ?? null,
		cardClass: c.isUp() ? (c.cls ?? null) : null,
		/** Wish 157: ON gets the last card back with its models ("same"), or a new card that downloads them ("new"). */
		resume: !c.exists() && c.kept() ? (s.resume?.value ?? null) : null,
		resumeMinutes: (() => {
			const k = c.kept();
			if (!k) return null;
			const gb = Math.min(G.preloadCapGb, diskPlanGb((k.offer.cls as CardClass) || "fast", scope?.ids ?? []).modelsGb || 20);
			return Math.max(1, Math.round((gb * 1000) / 150 / 60 + 1));
		})(),
		/** This session's traffic in dollars (the host's download / upload price × the bytes), shown beside the card's rate. */
		trafficUsd: c.rec && c.offer ? Math.round(((c.rec.downBytes / 1e9) * c.offer.downUsdGb + (c.rec.upBytes / 1e9) * c.offer.upUsdGb) * 10000) / 10000 : 0,
		hfKey: !!serviceKey("huggingface"),
		/** The idle reminder while ON: minutes idle, turns off by itself at (null: none), the card's rate. */
		reminder: c.reminder
			? { minutes: Math.round((Date.now() - c.reminder.since) / 60_000), offAt: c.reminder.offAt ?? null, usdHour: c.view().usdHour ?? null }
			: null,
		/** The models' volume: kept until (after OFF), in use by the card now, its storage price an hour. */
		volume: (() => {
			const v = c.d.book.data.volume;
			if (!v) return null;
			const usdHour = v.storageUsdGbMonth !== undefined ? Math.round(((v.sizeGb * v.storageUsdGbMonth) / 730) * 10000) / 10000 : null;
			return { until: v.until ?? null, inUse: !!v.inUse, sizeGb: v.sizeGb, usdHour };
		})(),
		/** The project's models put on the card at ON (in the background): how many of them are there already. */
		models: c.isUp() && c.preloadState ? { ready: c.preloadState.ready, of: c.preloadState.names.length } : null,
		/** The disk the app chose: the project's models + ComfyUI + headroom, and what it costs an hour while it exists. */
		disk: (() => {
			const cls: CardClass = (c.cls ?? (s.prefs.cardName ? cardClassOf(s.prefs.cardName) : "fast")) as CardClass;
			const k: CardClass = cls === ("auto" as string) ? "fast" : cls;
			const plan = diskNow(k);
			const every = diskPlanGb(k, [], { all: true });
			const gbMonth = c.offer?.storageUsdGbMonth ?? c.lastOffers.get(k)?.[0]?.storageUsdGbMonth;
			const hour = (gb: number) => (gbMonth !== undefined ? Math.round(((gb * gbMonth) / 730) * 10000) / 10000 : null);
			// the default and the one-press «room for all models» (with its size and storage price)
			return { ...plan, all: s.prefs.diskAll === true, usdHour: hour(plan.gb), allGb: every.gb, allModels: every.models, allUsdHour: hour(every.gb) };
		})(),
	};
}

/**
 * The charging switch beside the key (the owner, 28.11). On: a card is rented now (the start ring with its percent).
 * Off: the machine is destroyed and the host confirms it is gone — nothing is charged. Answers at once for «on» (the
 * ring shows the start), after the confirmation for «off».
 */
export async function switchCharging(on: boolean): Promise<{ on: boolean; confirmed?: boolean | null; words?: string }> {
	const s = state();
	const c = s.c;
	if (on) {
		if (c.exists()) return { on: true };
		// ON always means «keep it on» (real run 2: ON in mode «off» did nothing and said nothing)
		if (s.prefs.mode === "off") {
			setPrefs({ mode: "hold" });
			return { on: true };
		}
		void warmUp("fast").catch((e) => c.tell((e as Error).message));
		return { on: true };
	}
	// OFF means off for every job until he turns it on (a queued job restarted the kept card 5 s after OFF: real run)
	if (s.prefs.mode !== "off") {
		s.prefs = cleanPrefs({ ...s.prefs, mode: "off" });
		try {
			if (s.prefsFile) fs.writeFileSync(s.prefsFile, JSON.stringify(s.prefs), { mode: 0o600 });
		} catch {}
	}
	const id = c.rec?.instanceId;
	const label = c.rec?.label;
	await c.release("user");
	if (!id) return { on: false, confirmed: true };
	let gone = await c.confirmGone(id, label);
	for (let i = 0; gone !== true && i < 3; i++) {
		await new Promise((r) => setTimeout(r, testMode() ? 200 : 3000));
		gone = await c.confirmGone(id, label);
	}
	return {
		on: false,
		confirmed: gone,
		...(gone === true
			? {}
			: {
					words: "Vast.ai has not confirmed the return yet; the card switches itself off within 10 minutes.",
				}),
	};
}

/** Warm up by hand (the row's «Start now»): the class asked, no packs. */
export async function warmUp(cls: CardClass = "fast"): Promise<void> {
	const s = state();
	s.c.clearFailure();
	await refreshScope(true);
	// the owner's switch: ON rents the card (the class the project's models need) and, once it is up, puts the default
	// model of every job of THIS project on it in the background (preloadProject): jobs then find them there
	const need = await projectNeed(cls).catch(() => null);
	if (need) {
		await s.c.ensureMachine(
			{
				model: "warm-up",
				cls: need.cls,
				packs: [],
				// the disk for what ON really puts on (the preload's cap), not every model the project ever used: a 631 GB
				// disk left no free-traffic card at all (29.11); later models land on first use
				downloadGb: Math.min(need.downloadGb, 60),
				...(need.packsBy ? { packsBy: Object.fromEntries(Object.keys(need.packsBy).map((k) => [k, { packs: [], downloadGb: 0 }])) } : {}),
				// a card picked by name is rented as picked: the project's heaviest model never moves ON to another card
				...(need.order && !s.prefs.cardName ? { order: need.order } : {}),
				...(need.fit && !s.prefs.cardName ? { fit: need.fit } : {}),
			},
			{ byHand: true },
		);
		void preloadProject().catch(() => {});
		return;
	}
	await s.c.ensureMachine(need ?? { model: "warm-up", cls, packs: [], downloadGb: 0 }, { byHand: true });
}

/**
 * The project's default own-card model of every job (picture, video, voice, lipsync; Settings → Services, the project's
 * pick over Settings') and the ones it already used, the most used first, onto the card now (in the background).
 */
const PRELOAD_OFF = true;

export async function preloadProject(): Promise<void> {
	// the card is taken for the model being generated, not for a list of favourites that vanish at the first turn-off
	// (the owner, 29.11): nothing is preloaded; each model lands when a job asks for it, the oldest makes room
	if (PRELOAD_OFF) return;
	const s = state();
	await refreshScope(true);
	const pid = s.scope?.projectId;
	const used = pid ? (s.prefs.usedByProject?.[pid] ?? []) : [];
	// the picture and the video model first (the first jobs), then what this project used, then voice / lipsync
	const sc = s.scope;
	// exactly the default model of each job (Settings → Services, the project's pick over Settings'), nothing else: every
	// other model downloads on its first use (the owner, 28.11)
	void used;
	// a model fetched only on its first use (LatentSync) is never put on the card ahead of time
	const { isOnDemand } = await import("./catalog");
	const ids = [...new Set([sc?.image, sc?.video, ...(sc?.ids ?? [])].filter((x): x is string => !!x && !isOnDemand(x)))];
	if (!ids.length) return;
	const { needOf } = await import("./provider");
	const order = ids
		.map((id) => {
			try {
				const n = needOf(id);
				return { model: id, packs: n.packs, packsBy: n.packsBy };
			} catch {
				return null;
			}
		})
		.filter((x): x is NonNullable<typeof x> => !!x);
	await s.c.preload(order);
	// then the default picture model once, silently: the first real job meets a warm card
	const pic = sc?.image;
	if (pic && s.c.isUp()) void s.c.warmJob(pic).catch(() => {});
}

/** The own-card models the open project picked (Project settings → Services, else Settings), as one machine need. */
async function projectNeed(cls: CardClass): Promise<{
	model: string;
	cls: CardClass;
	packs: string[];
	downloadGb: number;
	packsBy: Partial<Record<CardClass, { packs: string[]; downloadGb: number }>>;
	order?: CardClass[];
	fit?: MachineNeed["fit"];
} | null> {
	const { needOf } = await import("./provider");
	// the default of every job where the own card is the service (the project's pick over Settings'; real run 5: the
	// project's picks alone left ON with nothing to load) and the models this project already used
	await refreshScope();
	const s = state();
	const pid = s.scope?.projectId;
	const ids = [...new Set([...(s.scope?.ids ?? []), ...(pid ? (s.prefs.usedByProject?.[pid] ?? []) : [])])].filter((id) => {
		try {
			needOf(id);
			return true;
		} catch {
			return false;
		}
	});
	if (!ids.length) return null;
	const rank: Record<CardClass, number> = { light: 0, fast: 1, big: 2 };
	let top: CardClass = cls;
	const by: Partial<Record<CardClass, Set<string>>> = {};
	for (const id of ids) {
		const n = needOf(id);
		if (rank[n.cls] > rank[top]) top = n.cls;
		for (const [c, p] of Object.entries(n.packsBy ?? { [n.cls]: { packs: n.packs, downloadGb: n.downloadGb } }) as Array<[CardClass, { packs: string[] }]>) {
			by[c] ??= new Set();
			for (const x of p.packs) by[c]?.add(x);
		}
	}
	const packsBy: Partial<Record<CardClass, { packs: string[]; downloadGb: number }>> = {};
	for (const [c, set] of Object.entries(by) as Array<[CardClass, Set<string>]>) packsBy[c] = { packs: [...set], downloadGb: 0 };
	const packs = packsBy[top]?.packs ?? [];
	// the download is the sum of the models' own figures (an upper bound: shared files are counted once on the card)
	const gb = ids.reduce((a, id) => a + (needOf(id).downloadGb || 0), 0);
	for (const c of Object.keys(packsBy) as CardClass[]) (packsBy[c] as { downloadGb: number }).downloadGb = gb;
	// wish 163: ONE card for every model of the project — the cheapest class on which all of them run in a sensible time
	// (a picked card: its class), and a card that has what each of them needs (memory, RAM, time)
	const needs = ids.map((id) => needOf(id));
	const fits = needs.map((n) => n.fit).filter((f): f is NonNullable<typeof f> => !!f);
	const minVramGb = Math.max(0, ...fits.map((f) => f.minVramGb ?? 0));
	const fit: NonNullable<MachineNeed["fit"]> = {
		...(minVramGb ? { minVramGb } : {}),
		ramGbAt: (v) => Math.max(0, ...fits.map((f) => f.ramGbAt?.(v) ?? 0)),
		slowOn: (card, v) => fits.some((f) => f.slowOn?.(card, v)),
	};
	const order = state().prefs.card === "auto" ? (["light", "fast", "big"] as CardClass[]).filter((c) => rank[c] >= rank[top]) : [top];
	return { model: ids[0], cls: top, packs, downloadGb: gb, packsBy, order, fit };
}

/**
 * The key (the owner's law, 28.11: he pasted a key and put money on Vast — the app does the rest). Accepted as soon as
 * Vast knows it (the balance reads, or is merely refused while the key is known). The list of machines is only the
 * sweep's: tried by every way the official client knows, and when none answers, our own ledger stands in — silently.
 * The only sentences: Vast does not know the key (401), or Vast did not answer (checked again by itself in a minute).
 * Each step is kept without secrets for the row's details and the connector.
 */
export async function checkKey(): Promise<{
	ok: boolean;
	usd?: number;
	words?: string;
	keyPage?: boolean;
	recheck?: boolean;
	my?: { card?: string };
	steps?: DiagStep[];
}> {
	if (!vastKey())
		return {
			ok: false,
			words: "Add your Vast.ai key first: Settings → Services.",
		};
	const invite = myInvite();
	if (vastHint() === "My machine" && !invite)
		return {
			ok: false,
			words: "That invite line is not whole. Copy it again.",
		};
	if (invite) return checkMyMachine(invite);
	const s = state();
	const c = s.c;
	const steps: DiagStep[] = [];
	const at = Date.now();
	const keep = (r: { ok: boolean; words?: string; keyPage?: boolean }) => {
		s.keyState = { ...r, at: Date.now() };
		setCheckRun({ at, steps, ok: r.ok });
	};
	// 1. Vast knows the key (the balance)
	let t0 = Date.now();
	const b = await balance(true);
	if (!b?.ok) {
		const refused = b?.fault === "key";
		steps.push(stepOf("Key", t0, false, refused ? "Vast.ai does not know this key" : "Vast.ai did not answer"));
		const r = refused
			? {
					ok: false,
					words: "Vast.ai did not accept the key. Make a new key on Vast.ai and paste it here.",
					keyPage: true,
				}
			: {
					ok: false,
					words: "Vast.ai did not answer. It is checked again by itself.",
				};
		keep(r);
		if (!refused) {
			if (s.recheck) clearTimeout(s.recheck);
			// (the recheck of a key that Vast did not answer)
			s.recheck = setTimeout(() => void checkKey().catch(() => {}), testMode() ? 3000 : 60_000);
		}
		return { ...r, ...(refused ? {} : { recheck: true }), steps };
	}
	steps.push(stepOf("Key", t0, true, b.usd !== undefined ? `balance ${b.usd}` : b.fault === "denied" ? "known; the balance may not be read with it" : "known"));
	// 2. the sweep's list (silent: every way, then the ledger)
	t0 = Date.now();
	const listed = await c.d.host.mine(`gz-${c.d.ledger.install}-`).then(
		() => true,
		() => false,
	);
	steps.push(stepOf("Machines list (sweep)", t0, listed, listed ? "read" : "not read: the app's own ledger is used instead"));
	// 3. offers (read now, so the first price already has a start estimate)
	t0 = Date.now();
	const offers = await c.offersFor("fast", { model: "", cls: "fast", packs: [], downloadGb: 12 }).then(
		(l) => l.length,
		() => -1,
	);
	steps.push(stepOf("Card offers", t0, offers >= 0, offers >= 0 ? `${offers} fitting` : "not read"));
	const r = { ok: true };
	keep(r);
	return { ok: true, usd: b.usd, steps };
}

/**
 * «My machine»: the invite's computer answers the keyed handshake with the certificate the line names, and its worker
 * says which card it has. Nothing is started.
 */
async function checkMyMachine(invite: NonNullable<ReturnType<typeof myInvite>>): Promise<{ ok: boolean; words?: string; my?: { card?: string } }> {
	const c = state().c;
	const host = c.d.host as Partial<PickHost>;
	const live = await c.d.host.live("my-machine").catch(() => null);
	if (live?.state !== "running" || !live.address)
		return {
			ok: false,
			words: "My machine is not answering; the worker there has to be running.",
		};
	try {
		const { fp } = await hello(live.address, invite.token, {
			timeoutMs: 10_000,
		});
		if (fp !== invite.fp)
			return {
				ok: false,
				words: "This is not the computer of the invite line; paste its line again.",
			};
		const h = await sendJson<{
			ready?: boolean;
			gpu?: string;
			vramMb?: number;
			words?: string;
			crew?: unknown;
			member?: boolean;
		}>({ addr: live.address, token: invite.token, fp }, "GET", "/v1/health", undefined, { timeoutMs: 10_000 });
		host.my?.noteCard(h.gpu, h.vramMb);
		if (h.member) host.my?.noteCrew(h.crew);
		if (!h.ready && h.words) return { ok: false, words: myMachineWords(h.words), my: { card: h.gpu } };
		return { ok: true, my: { ...(h.gpu ? { card: h.gpu } : {}) } };
	} catch (error) {
		const why = (error as { why?: string }).why;
		return {
			ok: false,
			words:
				why === "hello"
					? "This is not the computer of the invite line; paste its line again."
					: "My machine is not answering; the worker there has to be running.",
		};
	}
}

/**
 * The flight (§11) — the row's «Check» and the connector's status {own_check}: the same code and the same hard cap. One
 * at a time; refused in plain words while the key is not accepted or the balance cannot cover the cap. Starts and
 * answers at once; its steps come in status() (and in the connector's block) as they happen.
 */
export async function startFlight(): Promise<{
	started: boolean;
	words?: string;
	capUsd?: number;
}> {
	const s = state();
	if (!vastApiKey())
		return {
			started: false,
			words: "Add your Vast.ai key first: Settings → Services.",
		};
	if (s.flight?.running) return { started: true, capUsd: FLIGHT_CAP_USD };
	if (s.c.jobs.size)
		return {
			started: false,
			words: "The own card is working; check it when the jobs end.",
		};
	const b = await balance(true);
	if (!b?.ok)
		return {
			started: false,
			words:
				b?.fault === "key"
					? "Vast.ai did not accept the key. Make a new key on Vast.ai and paste it here."
					: "Vast.ai did not answer. It is checked again by itself.",
		};
	if (b.usd !== undefined && b.usd < FLIGHT_CAP_USD)
		return {
			started: false,
			words: `The Vast.ai balance is $${b.usd.toFixed(2)}: the check may take up to $${FLIGHT_CAP_USD.toFixed(2)}.`,
		};
	s.flight = { running: true, lines: [] };
	const f = s.flight;
	void runFlight(s.c, { onLine: (lines) => (f.lines = lines) })
		.then((r) => {
			f.result = r;
			f.lines = r.lines;
		})
		.catch((e) => {
			f.lines = [...f.lines, String((e as Error).message ?? e)];
		})
		.finally(() => {
			f.running = false;
			if (s.balance) s.balance.at = 0;
		});
	return { started: true, capUsd: FLIGHT_CAP_USD };
}

/** The own card for Claude's connector (`status`): plain lines, no secrets — the key, the money, the card, the check. */
export async function connectorBlock(): Promise<{ lines: string[] }> {
	const st = await status();
	const lines: string[] = [];
	if (!st.key) return { lines: ["Own card: no Vast.ai key in Settings → Services."] };
	if (st.my)
		return {
			lines: [`Own card: My machine${st.my.card ? ` (${st.my.card})` : ""}.`],
		};
	const k = st.keyState;
	lines.push(`Own card key: ${!k ? "not checked yet" : k.ok ? "accepted" : (k.words ?? "refused")}.`);
	// the idle reminder and the models' volume, as the row shows them
	const c = state().c;
	const rs = state().resume?.value;
	if (c.kept() && !c.exists() && rs)
		lines.push(
			rs === "same"
				? "ON gets the last card back: its models are on it, nothing to download."
				: "The last card was taken: ON starts a new card and downloads the models again.",
		);
	if (c.reminder) {
		const idle = Math.round((Date.now() - c.reminder.since) / 60_000);
		const off = c.reminder.offAt ? "; it turns off by itself at " + new Date(c.reminder.offAt).toLocaleTimeString() + " unless answered" : "";
		lines.push("Reminder showing: the card is ON and idle " + idle + " min" + off + ".");
	}
	const vol = c.d.book.data.volume;
	if (vol) {
		const where = vol.inUse ? ", linked to the card now" : vol.until ? ", kept until " + new Date(vol.until).toLocaleTimeString() : "";
		const price = vol.storageUsdGbMonth !== undefined ? " (about $" + ((vol.sizeGb * vol.storageUsdGbMonth) / 730).toFixed(3) + "/h)" : "";
		lines.push("Models volume: " + vol.sizeGb + " GB on one machine" + where + price + ".");
	}
	if (st.money)
		lines.push(
			`Balance: $${st.money.usd.toFixed(2)}${st.money.hours !== null ? ` (about ${st.money.hours} h of the card)` : ""}${st.money.low ? ", low" : ""}.`,
		);
	if (st.kept)
		lines.push(
			`Kept disk: ${st.kept.card}'s models kept until ${new Date(st.kept.until ?? 0).toISOString().slice(11, 16)} UTC, storage ≈ $${st.kept.usdHour.toFixed(4)}/h (≈ $${st.kept.usdLeft.toFixed(3)} for the time left); then destroyed by itself.`,
		);
	lines.push(
		`Mode: ${st.prefs.mode === "hold" ? "hold — stays on until turned off" : st.prefs.mode === "off" ? "off — no card starts" : "auto — on with a job, back after the idle time"}.`,
	);
	const sinceMin = st.machine.since ? Math.max(0, Math.round((Date.now() - st.machine.since) / 60000)) : null;
	if (st.charging.on && sinceMin !== null)
		lines.push(
			`On for ${sinceMin} min · $${(st.machine.sessionUsd ?? 0).toFixed(2)} so far (Vast bills the card by the second, storage while it exists, transfer by the byte).`,
		);
	lines.push(
		`Card: ${st.charging.on ? `on (${st.machine.state}${st.machine.card ? `, ${st.machine.card}` : ""}${st.machine.usdHour ? `, $${st.machine.usdHour.toFixed(2)}/h` : ""}${st.machine.percent !== undefined ? `, ${st.machine.percent} %` : ""}) — money is being charged` : "off — nothing is charged"}; today $${(st.todayUsd ?? 0).toFixed(2)}.`,
	);
	if (st.machine.words) lines.push(`Card says: ${st.machine.words}`);
	// money must provably not leak: the host's own list now, and the balance read twice after the last return
	const now = await machinesNow().catch(() => null);
	lines.push(`Machines now: ${now === null ? "the host could not be asked" : now === 0 ? "none, nothing is charged" : `${now} — money is being charged`}.`);
	const ar = state().afterReturn ?? [];
	if (ar.length)
		lines.push(
			`Balance after the last return: ${ar.map((r) => `${r.usd !== undefined ? `$${r.usd.toFixed(2)}` : "not read"} at ${new Date(r.at).toISOString().slice(11, 19)}`).join(", then ")}${ar.length > 1 && ar[0].usd !== undefined && ar.at(-1)?.usd !== undefined ? (ar[0].usd === ar.at(-1)?.usd ? " — unchanged" : " — CHANGED") : ""}.`,
		);
	const fr = st.diag.flight;
	if (fr) {
		lines.push(`Check ${fr.running ? "running" : fr.ok ? "passed" : "ended with a red step"} (cap $${(fr.capUsd ?? FLIGHT_CAP_USD).toFixed(2)}):`);
		lines.push(...runLines(fr).map((l) => `  ${l}`));
		if (fr.usdBefore !== undefined)
			lines.push(
				`  balance before $${fr.usdBefore.toFixed(2)}${fr.usdAfter !== undefined ? `, after $${fr.usdAfter.toFixed(2)}` : ""}${fr.spentUsd !== undefined ? `, booked $${fr.spentUsd.toFixed(2)}` : ""}`,
			);
		if (!fr.running) lines.push(`  machine destroyed and confirmed: ${fr.destroyed === true ? "yes" : fr.destroyed === false ? "NO" : "not confirmed yet"}`);
		const tr = fr.trace ?? state().c.bootTrace;
		if (tr?.length) lines.push(`  start trace: ${tr.join(" · ")}`);
	} else lines.push(`Check: not run yet (status {own_check: true} starts it; it costs at most $${FLIGHT_CAP_USD.toFixed(2)}).`);
	lines.push(
		`Today's cap for the own card: $${st.prefs.dayCapUsd.toFixed(2)}; spent today $${(st.todayUsd ?? 0).toFixed(2)}; left $${Math.max(0, st.prefs.dayCapUsd - (st.todayUsd ?? 0)).toFixed(2)}.`,
	);
	const ck = st.diag.check;
	if (ck) lines.push(`Last key check: ${runLines(ck).join("; ")}`);
	const calls = st.diag.calls
		.slice(-10)
		.map(
			(x) =>
				`${x.call} ${x.status || "no answer"}${x.code ? ` ${x.code}` : ""}${(x as { msg?: string }).msg ? ` «${(x as { msg?: string }).msg}»` : ""} ${x.ms}ms`,
		);
	if (!fr && state().c.bootTrace.length) lines.push(`Last start: ${state().c.bootTrace.slice(-12).join(" · ")}`);
	if (state().c.bootLog) lines.push(`The card's own log (last lines):\n${state().c.bootLog.split("\n").slice(-25).join("\n")}`);
	if (calls.length) lines.push(`Last Vast calls: ${calls.join(", ")}`);
	return { lines };
}

/** The shell's ping after the server started (loads this module: the sweep, the take-back, the shell's channel). */
export function wakeUp(): MachineView {
	return state().c.view();
}
