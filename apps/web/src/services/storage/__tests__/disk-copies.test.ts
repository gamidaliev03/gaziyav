import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
	copyToDiskSoon,
	flushPendingDiskCopy,
	listDiskCopies,
	removeDiskCopy,
	type ProjectDiskCopy,
} from "../disk-copies";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const writes: number[] = [];
let id: string;
let reply: (revision: number) => Response | Promise<Response>;

beforeEach(() => {
	id = crypto.randomUUID();
	writes.length = 0;
	reply = () => new Response();
	Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {} } });
	globalThis.fetch = (async (_input: string | URL | Request, request?: RequestInit) => {
		if (request?.method !== "POST") return new Response();
		const copy = JSON.parse(String(request.body)) as ProjectDiskCopy;
		writes.push(copy.savedAt);
		return reply(copy.savedAt);
	}) as typeof fetch;
});

afterEach(async () => {
	removeDiskCopy(id);
	await Promise.resolve();
	globalThis.fetch = originalFetch;
	if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
	else Reflect.deleteProperty(globalThis, "window");
});

function queue(revision: number): void {
	copyToDiskSoon(id, async () => ({ v: 1, savedAt: revision, project: {} as ProjectDiskCopy["project"], media: [] }));
}

function holdFirstWrite() {
	const started = Promise.withResolvers<void>();
	const response = Promise.withResolvers<Response>();
	reply = (revision) => {
		if (revision !== 1) return new Response();
		started.resolve();
		return response.promise;
	};
	return { started: started.promise, release: () => response.resolve(new Response()) };
}

test("an explicit checkpoint writes the latest queued copy before the debounce ends", async () => {
	queue(1);
	expect(await flushPendingDiskCopy(id)).toBe(true);
	queue(2);
	queue(3);
	expect(await flushPendingDiskCopy(id)).toBe(true);
	expect(writes).toEqual([1, 3]);
});

test("two checkpoints share a pending write and wait for the newer copy", async () => {
	const firstWrite = holdFirstWrite();
	queue(1);
	const firstCheckpoint = flushPendingDiskCopy(id);
	await firstWrite.started;
	queue(2);
	const later = [flushPendingDiskCopy(id), flushPendingDiskCopy(id)];
	expect(writes).toEqual([1]);
	firstWrite.release();
	expect(await Promise.all([firstCheckpoint, ...later])).toEqual([true, true, true]);
	expect(writes).toEqual([1, 2]);
});

test("a timed-out caller leaves writes in their original order", async () => {
	const firstWrite = holdFirstWrite();
	queue(1);
	const earlier = flushPendingDiskCopy(id);
	await firstWrite.started;
	queue(2);
	expect(await flushPendingDiskCopy(id, 10)).toBe(false);
	expect(writes).toEqual([1]);
	firstWrite.release();
	expect(await earlier).toBe(true);
	expect(await flushPendingDiskCopy(id)).toBe(true);
	expect(writes).toEqual([1, 2]);
});

test("after a failed write an explicit retry uses the newest queued state", async () => {
	reply = (revision) => new Response(null, { status: revision === 1 ? 503 : 204 });
	queue(1);
	expect(await flushPendingDiskCopy(id)).toBe(false);
	queue(2);
	expect(await flushPendingDiskCopy(id)).toBe(true);
	expect(writes).toEqual([1, 2]);
});

test("Home can use local projects when the disk mirror list stalls", async () => {
	const controller = new AbortController();
	const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
	try {
		globalThis.fetch = ((_input: RequestInfo | URL, request?: RequestInit) => new Promise((_, reject) => {
			expect(request?.signal).toBe(controller.signal);
			request?.signal?.addEventListener("abort", () => reject(controller.signal.reason));
			queueMicrotask(() => controller.abort());
		})) as typeof fetch;
		expect(await listDiskCopies()).toBeNull();
		expect(timeout).toHaveBeenCalledWith(2500);
	} finally {
		timeout.mockRestore();
	}
});
