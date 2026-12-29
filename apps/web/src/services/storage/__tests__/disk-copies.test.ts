import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
	copyToDiskSoon,
	acquireDiskMediaRetention,
	flushPendingDiskCopy,
	listDiskCopies,
	removeDiskCopy,
	type ProjectDiskCopy,
} from "../disk-copies";
import { projectEditTime } from "../project-copy";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const writes: number[] = [];
let id: string;
let reply: (copy: ProjectDiskCopy) => Response | Promise<Response>;

function receiptFor(copy: ProjectDiskCopy): Response {
	return Response.json({
		ok: true,
		status: "written",
		generation: copy.generation,
		editedAt: projectEditTime(copy.project),
		writeId: copy.writeId,
	});
}

beforeEach(() => {
	id = crypto.randomUUID();
	writes.length = 0;
	reply = (copy) => receiptFor(copy);
	Object.defineProperty(globalThis, "window", { configurable: true, value: { studioApp: {} } });
	globalThis.fetch = (async (_input: string | URL | Request, request?: RequestInit) => {
		if (String(_input).endsWith("/media-retention")) return Response.json({ mediaIds: ["retained-media"] });
		if (request?.method !== "POST") return Response.json({ ok: true });
		const copy = JSON.parse(String(request.body)) as ProjectDiskCopy;
		writes.push(copy.savedAt);
		return reply(copy);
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
	copyToDiskSoon(id, async () => ({
		v: 1,
		savedAt: revision,
		project: {
			metadata: {
				id,
				name: `Rev ${revision}`,
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: new Date(1767225600000 + revision * 1000).toISOString(),
			},
		} as ProjectDiskCopy["project"],
		media: [],
	}));
}

function holdFirstWrite() {
	const started = Promise.withResolvers<void>();
	let firstCopy: ProjectDiskCopy | null = null;
	const response = Promise.withResolvers<Response>();
	reply = (copy) => {
		if (copy.savedAt !== 1) return receiptFor(copy);
		firstCopy = copy;
		started.resolve();
		return response.promise;
	};
	return {
		started: started.promise,
		release: () => response.resolve(firstCopy ? receiptFor(firstCopy) : new Response()),
	};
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
	reply = (copy) => (copy.savedAt === 1 ? new Response(null, { status: 503 }) : receiptFor(copy));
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

test("native retention cannot start with a pending mirror write, and a new write waits until lease release", async () => {
	queue(1);
	expect(await acquireDiskMediaRetention(id)).toBeNull();
	expect(await flushPendingDiskCopy(id)).toBe(true);
	const proof = await acquireDiskMediaRetention(id);
	expect(proof?.mediaIds).toEqual(["retained-media"]);
	try {
		queue(2);
		expect(await flushPendingDiskCopy(id)).toBe(false);
		expect(writes).toEqual([1]);
		expect(await acquireDiskMediaRetention(id)).toBeNull();
	} finally { proof?.release(); }
	expect(await flushPendingDiskCopy(id)).toBe(true);
	expect(writes).toEqual([1, 2]);
});

test("unavailable or malformed native retention manifest does not authorize deletion or strand the mirror queue", async () => {
	const normal = globalThis.fetch;
	for (const response of [Response.json(null), Response.json({ mediaIds: [42] }), new Response(null, { status: 503 })]) {
		globalThis.fetch = Object.assign(async () => response, { preconnect: normal.preconnect });
		expect(await acquireDiskMediaRetention(id)).toBeNull();
	}
	globalThis.fetch = normal;
	queue(3);
	expect(await flushPendingDiskCopy(id)).toBe(true);
	expect(writes).toEqual([3]);
});
