import { expect, test } from "bun:test";
import { requestTileWaveform } from "../tile-waveforms";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("one observer per panel and two tile requests, dropping queued work on scroll or unmount", async () => {
	const previous = globalThis.IntersectionObserver;
	const root = {} as Element;
	const nodes = Array.from({ length: 64 }, () => ({ closest: () => root }) as unknown as Element);
	const observers: MockObserver[] = [];
	const watched = new Set<Element>();
	let disconnects = 0;
	class MockObserver {
		constructor(readonly callback: IntersectionObserverCallback, readonly config: IntersectionObserverInit) {
			observers.push(this);
		}
		observe(tile: Element) { watched.add(tile); }
		unobserve(tile: Element) { watched.delete(tile); }
		disconnect() { disconnects++; }
		send(ids: number[], isIntersecting: boolean) {
			const events = ids.map((id) => ({ target: nodes[id], isIntersecting }) as IntersectionObserverEntry);
			this.callback(events, this as unknown as IntersectionObserver);
		}
	}
	globalThis.IntersectionObserver = MockObserver as unknown as typeof IntersectionObserver;
	const started: number[] = [];
	const finish = new Map<number, () => void>();
	const remove: Array<() => void> = [];
	try {
		for (const [i, node] of nodes.entries()) {
			remove.push(requestTileWaveform(node, () => new Promise<void>((resolve) => {
				started.push(i);
				finish.set(i, resolve);
			})));
		}
		expect(observers).toHaveLength(1);
		const observer = observers[0];
		expect(observer.config.root).toBe(root);
		expect(started).toEqual([]);
		observer.send([0, 1, 2, 3, 4], true);
		expect(started).toEqual([0, 1]);
		remove[0](); // running work is owned by the cache
		remove[2]();
		observer.send([3], false);
		observer.send([60, 61], true);
		expect(started).toEqual([0, 1]);
		finish.get(0)?.();
		await tick();
		expect(started).toEqual([0, 1, 4]);
		observer.send([4, 2, 3], true);
		finish.get(1)?.();
		finish.get(4)?.();
		await tick();
		expect(started).toEqual([0, 1, 4, 60, 61]);
		for (const stop of remove) stop();
		expect(watched.size).toBe(0);
		expect(disconnects).toBe(1);
		observer.send([62], true);
	} finally {
		for (const stop of remove) stop();
		for (const done of finish.values()) done();
		if (previous) globalThis.IntersectionObserver = previous;
		else Reflect.deleteProperty(globalThis, "IntersectionObserver");
		await tick();
	}
	expect(started).toEqual([0, 1, 4, 60, 61]);
});

test("without a scroll host queue advances even when a decoder fails", async () => {
	const node = { closest: () => null } as unknown as Element;
	const seen: number[] = [];
	for (let i = 0; i < 7; i++) requestTileWaveform(node, async () => {
		seen.push(i);
		if (i % 2 === 0) throw new Error("Bad audio");
	});
	expect(seen).toHaveLength(2);
	await tick();
	expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6]);
});
