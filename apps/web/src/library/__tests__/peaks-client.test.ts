// The page's side of the rows' waves: only rows on screen are asked for, a few per request; what came stays for the
// session; a wave still being made is asked again; a row with nothing to be had is not asked twice; a row whose file
// has not come down is not asked at all.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { barsOf } from "@/library/bars";
import { peaksNow, rememberPeaks, resetPeaks, watchPeaks } from "@/library/peaks";

const P = barsOf(new Float32Array(480).fill(0.5));
const realFetch = globalThis.fetch;
let calls: Array<{ method: string; ids: string[]; body?: unknown }> = [];
let answer: (ids: string[]) => unknown = () => ({ peaks: {}, pending: [], absent: [] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
	const url = new URL(String(input), "http://localhost");
	const method = init?.method ?? "GET";
	const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
	calls.push({ method, ids, body: init?.body ? JSON.parse(String(init.body)) : undefined });
	return new Response(JSON.stringify(method === "GET" ? answer(ids) : { ok: true }), { headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

beforeEach(() => {
	resetPeaks();
	calls = [];
	answer = () => ({ peaks: {}, pending: [], absent: [] });
});
afterAll(() => {
	globalThis.fetch = realFetch;
});

describe("the rows' waves in the page", () => {
	test("rows on screen are asked together, once, and the wave stays", async () => {
		answer = (ids) => ({ peaks: Object.fromEntries(ids.map((id) => [id, P])), pending: [], absent: [] });
		const leave = ["a", "b", "c"].map((id) => watchPeaks(id, true));
		expect(peaksNow("a")).toBeNull();
		await sleep(220);
		expect(calls.length).toBe(1);
		expect(calls[0].ids.sort()).toEqual(["a", "b", "c"]);
		expect(peaksNow("a")).toBe(P);
		// the list is opened again: nothing is asked
		for (const fn of leave) fn();
		watchPeaks("a", true);
		await sleep(220);
		expect(calls.length).toBe(1);
	});

	test("a fast scroll: rows that left the screen before the request are not asked for", async () => {
		const gone = Array.from({ length: 300 }, (_, i) => watchPeaks(`fly-${i}`, true));
		for (const fn of gone) fn();
		watchPeaks("stays", true);
		await sleep(260);
		expect(calls.flatMap((c) => c.ids)).toEqual(["stays"]);
	});

	test("a screenful is asked in small requests", async () => {
		for (let i = 0; i < 60; i++) watchPeaks(`row-${i}`, true);
		await sleep(500);
		expect(calls.length).toBeGreaterThan(1);
		expect(Math.max(...calls.map((c) => c.ids.length))).toBeLessThanOrEqual(24);
		expect(new Set(calls.flatMap((c) => c.ids)).size).toBe(60);
	});

	test("a row whose file is not here is not asked; it asks when the file has come", async () => {
		const leave = watchPeaks("cloud", false);
		await sleep(220);
		expect(calls.length).toBe(0);
		leave();
		answer = () => ({ peaks: { cloud: P }, pending: [], absent: [] });
		watchPeaks("cloud", true);
		await sleep(220);
		expect(peaksNow("cloud")).toBe(P);
	});

	test("a wave still being made is asked again; a row with none to be had is asked once", async () => {
		let n = 0;
		answer = (ids) => (ids.includes("slow") && ++n < 3 ? { peaks: {}, pending: ["slow"], absent: [] } : { peaks: ids.includes("slow") ? { slow: P } : {}, pending: [], absent: [] });
		watchPeaks("slow", true);
		const leave = watchPeaks("none", true);
		await sleep(1700);
		expect(peaksNow("slow")).toBe(P);
		expect(calls.filter((c) => c.ids.includes("slow")).length).toBe(3);
		expect(peaksNow("none")).toBeNull();
		leave();
		watchPeaks("none", true);
		await sleep(220);
		expect(calls.filter((c) => c.ids.includes("none")).length).toBe(1);
	});

	test("the server says the file is not here after all: nothing is marked, the row asks when its download ends", async () => {
		answer = () => ({ peaks: {}, pending: [], absent: ["late"] });
		const leave = watchPeaks("late", true);
		await sleep(220);
		expect(calls.length).toBe(1);
		// no loop while it waits
		await sleep(700);
		expect(calls.length).toBe(1);
		leave();
		answer = () => ({ peaks: { late: P }, pending: [], absent: [] });
		watchPeaks("late", true);
		await sleep(220);
		expect(peaksNow("late")).toBe(P);
	});

	test("the page's own wave (a sound found on the web) is known at once and handed to the server", async () => {
		rememberPeaks("openverse:x", P, true);
		expect(peaksNow("openverse:x")).toBe(P);
		await sleep(20);
		expect(calls).toEqual([{ method: "POST", ids: [], body: { id: "openverse:x", peaks: P } }]);
		rememberPeaks("openverse:y", "not a wave", true);
		expect(peaksNow("openverse:y")).toBeNull();
	});

	test("no answer from the server: no loop of requests", async () => {
		answer = () => {
			throw new Error("down");
		};
		for (let i = 0; i < 5; i++) {
			watchPeaks(`x-${i}`, true);
			await sleep(160);
		}
		const before = calls.length;
		watchPeaks("x-late", true);
		await sleep(260);
		expect(before).toBe(3);
		expect(calls.length).toBe(3);
	});
});
