"use client";

// The wave of a library row whose catalog carries none: asked from the server once the row's file is on this Mac
// (library/server/peaks.ts reads it from the file and keeps it), a few rows per request, only for rows still on
// screen. What came stays for the session, so a list opened again draws its waves at once; the next launch has them
// in the index itself. A sound found on the web hands over the wave the page read from the file it played.
import { useEffect, useSyncExternalStore } from "react";
import { DEMO } from "@/demo/flag";
import { isBars } from "./bars";

const known = new Map<string, string>();
/** Asked, and there is no wave to be had (an unknown id, a file that does not decode): not asked again this session. */
const dead = new Set<string>();
/** Rows on screen that have no wave yet, by id. */
const mounted = new Map<string, number>();
const listeners = new Set<() => void>();
const queue = new Set<string>();
const asking = new Set<string>();
const tries = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
let quietUntil = 0;

const BATCH = 24;
const TRIES_MAX = 40;

function emit() {
	for (const l of listeners) l();
}

function schedule(ms: number) {
	if (timer) return;
	timer = setTimeout(run, ms);
}

async function run() {
	timer = null;
	// a fast scroll through thousands of rows: only what is still on screen is asked
	const ids: string[] = [];
	for (const id of queue) {
		queue.delete(id);
		if (!mounted.has(id) || known.has(id) || dead.has(id) || asking.has(id)) continue;
		ids.push(id);
		if (ids.length >= BATCH) break;
	}
	if (queue.size) schedule(60);
	if (!ids.length) return;
	for (const id of ids) asking.add(id);
	let answer: { peaks?: Record<string, unknown>; pending?: unknown; absent?: unknown } | null = null;
	try {
		const r = await fetch(`/api/library/peaks?ids=${ids.map(encodeURIComponent).join(",")}`);
		answer = r.ok ? await r.json() : null;
	} catch {}
	for (const id of ids) asking.delete(id);
	if (!answer || typeof answer !== "object") {
		// no answer: nothing is marked, and the list is left alone for a while instead of asking in a loop
		if (++failures >= 3) quietUntil = Date.now() + 30_000;
		return;
	}
	failures = 0;
	const pending = new Set(Array.isArray(answer.pending) ? answer.pending.map(String) : []);
	// «absent» (the file is not on this Mac after all): nothing is remembered — the row asks again when its download ends
	const absent = new Set(Array.isArray(answer.absent) ? answer.absent.map(String) : []);
	let changed = false;
	const again: string[] = [];
	for (const id of ids) {
		const p = answer.peaks?.[id];
		if (isBars(p)) {
			known.set(id, p);
			tries.delete(id);
			changed = true;
		} else if (pending.has(id)) {
			const n = (tries.get(id) ?? 0) + 1;
			tries.set(id, n);
			if (n < TRIES_MAX) again.push(id);
			else dead.add(id);
		} else if (!absent.has(id)) dead.add(id);
	}
	if (changed) emit();
	if (again.length) {
		setTimeout(() => {
			for (const id of again) if (mounted.has(id)) queue.add(id);
			if (queue.size) schedule(0);
		}, 500);
	}
}

function requestPeaks(id: string) {
	if (DEMO) return;
	if (known.has(id) || dead.has(id) || asking.has(id) || queue.has(id) || id.includes(",")) return;
	if (Date.now() < quietUntil) return;
	queue.add(id);
	schedule(120);
}

const subscribe = (l: () => void) => {
	listeners.add(l);
	return () => listeners.delete(l);
};

/** The wave of a row is known now (the page made it itself). `keep`: the server keeps it for the next launch. */
export function rememberPeaks(id: string, peaks: string, keep = false) {
	if (!isBars(peaks)) return;
	if (known.get(id) !== peaks) {
		known.set(id, peaks);
		dead.delete(id);
		emit();
	}
	if (keep && !DEMO) {
		void fetch("/api/library/peaks", { method: "POST", headers: { "Content-Type": "application/json", "X-Studio": "1" }, body: JSON.stringify({ id, peaks }) }).catch(() => {});
	}
}

/** The wave known for this id right now (null: none yet). */
export const peaksNow = (id: string): string | null => known.get(id) ?? null;

/**
 * A row's wave: the catalog's own (`shipped`), else the one that was made for it, else null (the row draws its quiet
 * placeholder). `fileHere`: the row's file is on this Mac, so its wave can be made — a row whose file is still coming
 * down asks the moment it has arrived.
 */
export function useRowPeaks(id: string, shipped: string | undefined, fileHere: boolean): string | null {
	const got = useSyncExternalStore(
		subscribe,
		() => known.get(id) ?? null,
		() => null,
	);
	useEffect(() => {
		if (shipped) return;
		return watchPeaks(id, fileHere);
	}, [id, shipped, fileHere]);
	return shipped ?? got;
}

/** A row without a wave is on screen (and its file is here or not): returns what to call when it leaves. */
export function watchPeaks(id: string, fileHere: boolean): () => void {
	mounted.set(id, (mounted.get(id) ?? 0) + 1);
	if (fileHere) requestPeaks(id);
	return () => {
		const n = (mounted.get(id) ?? 1) - 1;
		if (n > 0) mounted.set(id, n);
		else mounted.delete(id);
	};
}

/** Tests: forget everything. */
export function resetPeaks() {
	known.clear();
	dead.clear();
	mounted.clear();
	queue.clear();
	asking.clear();
	tries.clear();
	failures = 0;
	quietUntil = 0;
	if (timer) clearTimeout(timer);
	timer = null;
}
