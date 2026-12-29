import { expect, test } from "bun:test";
import { fileBeingStored, isStoring, onStored, trackStore, whenStored, flushPendingMediaStores, hasPendingMediaStores } from "@/media/store-tracker";

const deferred = () => {
	let resolve!: () => void;
	let reject!: (e: Error) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

test("an asset counts as being stored until its copy is written; then the listeners hear it", async () => {
	const heard: string[] = [];
	const off = onStored((id) => heard.push(id));
	const copy = deferred();
	trackStore("a1", copy.promise);
	expect(isStoring("a1")).toBe(true);
	let waited = false;
	const wait = whenStored("a1").then(() => {
		waited = true;
	});
	await tick();
	expect(waited).toBe(false);
	expect(heard).toEqual([]);
	copy.resolve();
	await wait;
	await tick();
	expect(waited).toBe(true);
	expect(isStoring("a1")).toBe(false);
	expect(heard).toEqual(["a1"]);
	off();
});

test("a failed copy ends the wait without a «stored» message; an unknown asset never waits", async () => {
	const heard: string[] = [];
	const off = onStored((id) => heard.push(id));
	const copy = deferred();
	trackStore("a2", copy.promise);
	copy.reject(new Error("disk full"));
	await whenStored("a2");
	await tick();
	expect(isStoring("a2")).toBe(false);
	expect(heard).toEqual([]);
	await whenStored("never-imported");
	off();
});

test("stored again before the first copy settled: only the newest copy ends it", async () => {
	const first = deferred();
	const second = deferred();
	trackStore("a3", first.promise);
	trackStore("a3", second.promise);
	first.resolve();
	await tick();
	await tick();
	expect(isStoring("a3")).toBe(true);
	second.resolve();
	await whenStored("a3");
	await tick();
	expect(isStoring("a3")).toBe(false);
});

test("while a copy is written, the file it is written from is at hand (a project opened meanwhile plays it)", async () => {
	const copy = deferred();
	const original = new File(["x"], "Big source.mp4");
	trackStore("a4", copy.promise, original);
	expect(fileBeingStored("a4")).toBe(original);
	copy.resolve();
	await whenStored("a4");
	await tick();
	expect(fileBeingStored("a4")).toBeUndefined();
});

test("a store settling in one project does not unblock a write in its duplicate", async () => {
	const a = deferred(), b = deferred();
	const id = "same-id-in-copies";
	trackStore(id, a.promise, new File(["a"], "clip"), "one");
	trackStore(id, b.promise, new File(["b"], "clip"), "two");
	let allDone = false;
	const all = whenStored(id).then(() => { allDone = true; });
	expect(fileBeingStored(id)).toBeUndefined();
	expect(isStoring(id, "third")).toBe(false);
	b.resolve(); await whenStored(id, "two"); await tick();
	expect(isStoring(id, "one")).toBe(true);
	expect(isStoring(id, "two")).toBe(false);
	expect(allDone).toBe(false);
	a.resolve(); await all;
	expect(allDone).toBe(true);
	expect(isStoring(id)).toBe(false);
});


test("native close refuses a still-pending write even after the live store was superseded", async () => {
	const old = deferred(), newest = deferred(), other = deferred();
	trackStore("close-id", old.promise, undefined, "project-A");
	trackStore("close-id", newest.promise, undefined, "project-A");
	trackStore("close-id", other.promise, undefined, "project-B");
	try {
		newest.resolve();
		other.resolve();
		await whenStored("close-id");
		expect(isStoring("close-id")).toBe(false); // visible lookup unchanged
		expect(hasPendingMediaStores()).toBe(true);
		expect(await flushPendingMediaStores(10)).toBe(false);
		old.resolve();
		expect(await flushPendingMediaStores()).toBe(true);
		expect(hasPendingMediaStores()).toBe(false);
	} finally { old.resolve(); newest.resolve(); other.resolve(); await flushPendingMediaStores(); }
});

test("native close waits for a newly accepted store in a different project before acknowledging", async () => {
	const a = deferred(), b = deferred();
	trackStore("first-close", a.promise, undefined, "project-A");
	let settled = false;
	const closing = flushPendingMediaStores().then(ok => { settled = true; return ok; });
	try {
		trackStore("second-close", b.promise, undefined, "project-B");
		a.resolve();
		await tick();
		expect(settled).toBe(false);
		b.resolve();
		expect(await closing).toBe(true);
	} finally { a.resolve(); b.resolve(); await closing; }
});

test("a failed media receipt during native close is not a durable acknowledgement; a later retry can succeed", async () => {
	const a = deferred();
	trackStore("failed-close", a.promise, undefined, "project-A");
	const closing = flushPendingMediaStores();
	a.reject(new Error("synthetic media write failure"));
	expect(await closing).toBe(false);
	expect(hasPendingMediaStores()).toBe(false);
	expect(await flushPendingMediaStores()).toBe(true);
});
