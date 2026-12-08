// The flight (docs/OWN-GPU.md §11) — the row's «Check», and the connector's status {own_check}: the real first flight
// inside the app on the user's own key, under a HARD cap said before the press. One machine, in order, one verdict per step:
//   balance → find a card → rent → start (handshake, the app's worker, ready) → one light job per kind (picture, voice,
//   video) → the machine gives itself back when the app goes silent (a 60 s lease) → destroyed, confirmed at the host →
//   balance after.
// Before every step the money so far plus that step's estimate is held against the cap; a step that would pass it is
// skipped and the machine goes back. The machine is destroyed in every outcome (finally), and «destroyed» is only said
// once the host confirms it. Measured seconds, MB/s and dollars go to the host book.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StudioError } from "@/studio/server/errors";
import { type DiagRun, type DiagStep, setFlightRun, stepOf } from "../diag";
import { Cancelled } from "./clock";
import type { Controller } from "./controller";
import { G, usdWords } from "./guards";
import { sessionUsd } from "./session";

export interface FlightResult {
	ok: boolean;
	lines: string[];
	usd: number;
	at: number;
	steps?: DiagStep[];
	destroyed?: boolean | null;
}

type ModelRow = { model_id?: string; name?: string; type?: string; own?: { packs?: Record<string, string[]>; downloadGb?: Record<string, number>; seconds?: Record<string, { base?: number }>; vramGb?: number } };

/** The check's hard cap (dollars): nothing past it is spent, whatever happens. */
export const FLIGHT_CAP_USD = 1;
/** One light job per kind: the cheapest row of each (its id, its input). */
export const FLIGHT_JOBS: Array<{ kind: "picture" | "voice" | "video"; pick: RegExp; input: Record<string, unknown>; words: string }> = [
	{ kind: "picture", pick: /^own\/z-image-turbo$/, input: { prompt: "a red apple on a white table, soft studio light", size: "768*768", seed: 7 }, words: "A test picture" },
	{ kind: "voice", pick: /^own\/qwen3-tts$/, input: { text: "This is a short check of the voice.", language: "English", voice: "Ryan" }, words: "A test voice line" },
	{ kind: "video", pick: /^own\/wan22-t2v-quick$/, input: { prompt: "waves rolling onto a sandy beach at sunset", resolution: "480p", duration: 5, aspect_ratio: "16:9", seed: 7 }, words: "A test clip" },
];

const say = (e: unknown) => (e instanceof StudioError ? e.message : e instanceof Cancelled ? "Cancelled" : "the card did not answer");

/** The price said before the button: about twenty minutes of the cheapest fast card and its downloads; never above the cap. */
export function flightQuote(c: Controller): number | null {
	const o = c.lastOffers.get("fast")?.[0];
	if (!o) return null;
	const usd = (o.usdHour * 20) / 60 + 60 * o.downUsdGb;
	return Math.min(FLIGHT_CAP_USD, Math.round((usd + 0.01) * 100) / 100);
}

export async function runFlight(c: Controller, o: { signal?: AbortSignal; onLine?: (lines: string[]) => void; onRun?: (r: DiagRun) => void; selfReturnWaitMs?: number; capUsd?: number; jobs?: typeof FLIGHT_JOBS } = {}): Promise<FlightResult> {
	const { clock, ledger, book, host } = c.d;
	const cap = o.capUsd ?? FLIGHT_CAP_USD;
	const started = clock.now();
	const lines: string[] = [];
	const run: DiagRun = { at: started, steps: [], running: true, capUsd: cap };
	const abort = new AbortController();
	const signal = o.signal ? AbortSignal.any([o.signal, abort.signal]) : abort.signal;
	const publish = () => {
		setFlightRun({ ...run, steps: [...run.steps] });
		o.onRun?.({ ...run, steps: [...run.steps] });
		o.onLine?.([...lines]);
	};
	const step = (name: string, t0: number, ok: boolean, line: string, verdict?: DiagStep["verdict"]) => {
		const s = stepOf(name, t0, ok, line, clock.now());
		if (verdict) s.verdict = verdict;
		run.steps.push(s);
		lines.push(line);
		publish();
		return s;
	};
	/** The money of this flight so far: its closed sessions and the one running now. */
	const spent = () => {
		const closed = ledger.data.done.filter((s) => s.flight && s.createdAt >= started).reduce((a, s) => a + (s.usd ?? 0), 0);
		const live = c.rec && c.rec.createdAt >= started ? sessionUsd(c.rec, clock.now()) : 0;
		return Math.round((closed + live) * 10000) / 10000;
	};
	/** A step's estimate (seconds of the card and gigabytes over its line) fits under the cap. */
	const fits = (seconds: number, gb = 0) => {
		const rate = c.offer?.usdHour ?? c.lastOffers.get("fast")?.[0]?.usdHour ?? 1;
		const mbps = c.offer?.downMbps || 800;
		const est = ((seconds + (gb * 8000) / mbps) / 3600) * rate + gb * (c.offer?.downUsdGb ?? 0);
		return spent() + est <= cap;
	};
	// the cap holds while a step runs, too: past it the step stops and the machine goes back
	let capHit = false;
	const guard = () => {
		if (spent() > cap) {
			capHit = true;
			abort.abort();
			return;
		}
		if (!run.running) return;
		timer = clock.set(guard, 5000);
	};
	let timer: unknown = clock.set(guard, 5000);
	let ok = true;
	let instanceId: string | undefined;
	let label: string | undefined;
	try {
		if (c.exists()) await c.release("user");
		publish();
		// 1. the balance
		let t0 = clock.now();
		const bal = await host.check();
		run.usdBefore = bal.usd;
		if (!bal.ok) {
			step("Balance", t0, false, bal.words ?? "Vast.ai did not answer.");
			ok = false;
			return await finish();
		}
		if (bal.usd !== undefined && bal.usd < cap) {
			step("Balance", t0, false, `The Vast.ai balance is ${usdWords(bal.usd)}: the check may take up to ${usdWords(cap)}.`, "refused");
			ok = false;
			return await finish();
		}
		step("Balance", t0, true, bal.usd !== undefined ? `The Vast.ai balance is ${usdWords(bal.usd)}.` : "The key works.");
		// 2. a card
		t0 = clock.now();
		const offers = await c.offersFor("fast", { model: "flight", cls: "fast", packs: [], downloadGb: 40 }).catch(() => []);
		if (!offers.length) {
			step("Find a card", t0, false, "No free card that fits right now.");
			ok = false;
			return await finish();
		}
		step("Find a card", t0, true, `${offers[0].card} at ${usdWords(offers[0].usdHour)} an hour.`);
		// 3 + 4. rent and start (the app's worker on it, ready)
		t0 = clock.now();
		let rented = false;
		const off = c.on((m) => {
			if (!rented && (m.state === "booting" || m.state === "ready")) {
				rented = true;
				step("Rent", t0, true, `Rented ${m.card ?? "a card"} at ${usdWords(m.usdHour ?? 0)} an hour.`);
				t0 = clock.now();
			}
		});
		try {
			await c.ensureMachine({ model: "flight", cls: "fast", packs: [], downloadGb: 40 }, { signal, flight: true });
		} catch (error) {
			off();
			if (!rented) step("Rent", t0, false, say(error));
			else step("Start", t0, false, `${say(error)} — ${c.bootTrace.slice(-6).join(" · ")}`);
			ok = false;
			return await finish();
		}
		off();
		instanceId = c.rec?.instanceId;
		label = c.rec?.label;
		const link = c.link;
		if (!link || !instanceId) {
			step("Start", t0, false, "The card did not start.");
			ok = false;
			return await finish();
		}
		step("Start", t0, true, `The card answered and took the app's worker in ${Math.round((clock.now() - started) / 1000)} s.`);
		run.trace = c.bootTrace.slice();
		// 5. one light job per kind
		const rows = await c.d.road.json<{ models?: ModelRow[] } | ModelRow[]>(link, "GET", "/v1/models", undefined, { timeoutMs: 20_000 }).catch(() => [] as ModelRow[]);
		const list = Array.isArray(rows) ? rows : (rows.models ?? []);
		for (const j of o.jobs ?? FLIGHT_JOBS) {
			t0 = clock.now();
			const row = list.find((m) => j.pick.test(String(m.model_id)));
			if (!row?.model_id) {
				step(j.words, t0, false, `${j.words} was not made: the card lists no such model.`);
				ok = false;
				continue;
			}
			const gb = row.own?.downloadGb?.fast ?? 0;
			const secs = (row.own?.seconds?.fast?.base ?? 30) + 60;
			if (!fits(secs, gb)) {
				step(j.words, t0, true, `${j.words} was left out: it would pass the check's limit of ${usdWords(cap)}.`, "skipped");
				continue;
			}
			try {
				const s = await oneJob(c, row, j.input, signal, started);
				step(j.words, t0, true, `${j.words} was made in ${Math.max(1, Math.round(s))} s.`);
				run.trace = c.bootTrace.slice();
			} catch (error) {
				ok = false;
				step(j.words, t0, false, `${j.words} was not made: ${capHit ? `the check's limit of ${usdWords(cap)} was reached` : say(error)}.`);
				if (capHit || signal.aborted) break;
			}
		}
		// 6. the machine gives itself back when the app goes silent (the worker's own clock)
		t0 = clock.now();
		if (!capHit && c.link && fits(G.flightLeaseSeconds + 120)) {
			await c.pauseLeaseRenewals();
			if (c.link !== link) throw new Error("The test machine disconnected.");
			await c.d.road.json(link, "POST", "/v1/lease", { seconds: G.flightLeaseSeconds, tail: G.flightLeaseSeconds }, { timeoutMs: 15_000 }).catch(() => {});
			const deadline = clock.now() + (o.selfReturnWaitMs ?? (G.flightLeaseSeconds + 240) * 1000);
			let gone = false;
			while (clock.now() < deadline && spent() <= cap) {
				await clock.sleep(5000).catch(() => {});
				if ((await c.confirmGone(instanceId, label)) === true) {
					gone = true;
					break;
				}
			}
			if (gone) {
				c.forget("returned itself");
				step("Self return", t0, true, "The card gave itself back when the app went silent.");
			} else {
				c.leasePaused = false;
				const rec = ledger.data.open.find((s) => s.instanceId === instanceId);
				if (rec) book.unguarded(rec.offer.host, rec.offer.card, clock.now());
				step("Self return", t0, false, "The card did not give itself back; the app returned it.");
				ok = false;
			}
		} else step("Self return", t0, true, "Left out: the check's limit is near.", "skipped");
		return await finish();
	} catch (error) {
		ok = false;
		step("Check", started, false, capHit ? `The check's limit of ${usdWords(cap)} was reached.` : say(error));
		return await finish();
	} finally {
		run.running = false;
		clock.clear(timer);
		// in every outcome: nothing of the flight is left running
		if (c.exists()) await c.release("user").catch(() => {});
	}

	async function finish(): Promise<FlightResult> {
		// the destroy, confirmed by the host itself
		if (c.exists()) await c.release("user").catch(() => {});
		if (instanceId) {
			const t0 = clock.now();
			let gone = await c.confirmGone(instanceId, label);
			for (let i = 0; gone !== true && i < 6; i++) {
				await host.destroy(instanceId).catch(() => {});
				await clock.sleep(5000).catch(() => {});
				gone = await c.confirmGone(instanceId, label);
			}
			run.destroyed = gone;
			step("Destroyed", t0, gone === true, gone === true ? "Vast.ai confirms the card is gone; nothing is charged now." : "Vast.ai has not confirmed the return yet; the card switches itself off within 10 minutes.");
			if (gone !== true) ok = false;
		} else run.destroyed = true;
		const after = await host.check().catch(() => null);
		run.usdAfter = after?.usd;
		run.spentUsd = spent();
		run.ok = ok;
		run.running = false;
		if (after?.usd !== undefined) lines.push(`The balance after the check is ${usdWords(after.usd)}; the check cost about ${usdWords(run.spentUsd)}.`);
		publish();
		const result: FlightResult = { ok, lines: [...lines], usd: run.spentUsd, at: clock.now(), steps: [...run.steps], destroyed: run.destroyed };
		book.flight({ ok, lines: [...lines], usd: result.usd, at: result.at });
		return result;
	}
}

/** One job on the flight's machine: its packs, the job, its result fetched and checked. Seconds of the job. */
async function oneJob(c: Controller, row: ModelRow, input: Record<string, unknown>, signal: AbortSignal, started: number): Promise<number> {
	const { clock, book } = c.d;
	const id = String(row.model_id);
	await c.ensureMachine({ model: id, cls: "fast", packs: row.own?.packs?.fast ?? [], downloadGb: row.own?.downloadGb?.fast ?? 0, loadSeconds: Math.round(Math.max(8, (row.own?.vramGb ?? 16) * 1.5)) }, { signal, flight: true });
	const link = c.link;
	if (!link) throw new StudioError("The card did not start.", { plain: true });
	const key = `flight-${started}-${id}`;
	c.jobStarted(key);
	const t0 = clock.now();
	let gpu = 0;
	try {
		const job = await c.d.road.json<{ id: string }>(link, "POST", "/v1/jobs", { model: id, input, key }, { timeoutMs: 30_000, signal });
		const until = clock.now() + 20 * 60_000;
		let out: { sha256?: string; mime?: string } | undefined;
		for (;;) {
			if (signal.aborted) throw new Cancelled();
			if (clock.now() > until) throw new StudioError("it took too long", { plain: true });
			const s = await c.d.road.json<{ status: string; outputs?: Array<{ sha256?: string; mime?: string }>; gpuSeconds?: number; error?: string }>(link, "GET", `/v1/jobs/${job.id}`, undefined, { timeoutMs: 15_000, signal });
			if (s.status === "done") {
				out = s.outputs?.[0];
				gpu = s.gpuSeconds ?? 0;
				break;
			}
			if (s.status === "failed" || s.status === "cancelled") throw new StudioError("the card could not make it", { plain: true });
			await clock.sleep(1500, signal);
		}
		const dest = path.join(os.tmpdir(), `gz-flight-${started}-${id.replace(/\W/g, "_")}`);
		await c.fetchResult(job.id, 0, dest, { signal, expect: out?.sha256 });
		fs.rmSync(dest, { force: true });
		const seconds = (clock.now() - t0) / 1000;
		if (c.offer && /image/.test(String(row.type))) book.measured(c.offer.host, c.offer.card, { testSeconds: seconds }, clock.now());
		book.ran(id, "fast", gpu || seconds, clock.now());
		return seconds;
	} finally {
		c.jobEnded(key, gpu);
	}
}
