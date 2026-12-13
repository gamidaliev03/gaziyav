import { describe, expect, test } from "bun:test";
import { splitKnownFiles } from "../known-files";
import { createMediaImportQueue } from "../media-import-queue";

const scope = { projectId: "project", session: 1 };
function fail(error: unknown): never {
	throw error;
}

function gate() {
	let release!: () => void;
	const wait = new Promise<void>((resolve) => { release = resolve; });
	return { release, wait };
}

describe("Media picker and drops in one project session", () => {
	test("an overlapping drop checks the files already saved, in order", async () => {
		const queue = createMediaImportQueue();
		const stored: { id: string; name: string; file: File }[] = [];
		const files = [new File(["1"], "take.mp4"), new File(["2"], "voice.wav")];
		const importFiles = (picked: File[]) => queue.enqueue(scope, async (signal) => {
			const { fresh } = await splitKnownFiles({ files: picked, assets: stored, signal });
			for (const file of fresh) stored.push({ id: String(stored.length), name: file.name, file });
		}, fail);
		const first = importFiles(files);
		void importFiles([...files, new File(["3"], "take.mp4")]);
		expect(queue.useProgress.getState()?.waiting).toBe(1);
		await first;
		expect(stored.map((item) => item.name)).toEqual(["take.mp4", "voice.wav", "take.mp4"]);
		expect(await stored[2].file.text()).toBe("3");
		expect(queue.useProgress.getState()).toBeNull();
	});

	test("Stop discards queued drops, and a new pick waits for the pending write", async () => {
		const queue = createMediaImportQueue();
		const saving = gate();
		const executed: string[] = [];
		const first = queue.enqueue(scope, async (signal, update) => {
			update({ stage: "importing", name: "one.wav", current: 1, total: 3 });
			await saving.wait;
			executed.push("saved");
			signal.throwIfAborted();
			executed.push("rest");
		}, fail);
		void queue.enqueue(scope, async () => { executed.push("queued"); }, fail);
		expect(queue.useProgress.getState()).toMatchObject({ stage: "importing", current: 1, total: 3, waiting: 1 });
		queue.stop();
		expect(queue.useProgress.getState()).toMatchObject({ stage: "stopping", waiting: 0 });
		void queue.enqueue(scope, async (signal) => {
			signal.throwIfAborted();
			executed.push("retry");
		}, fail);
		expect(executed).toEqual([]);
		saving.release();
		await first;
		expect(executed).toEqual(["saved", "retry"]);
		expect(queue.useProgress.getState()).toBeNull();
	});

	test("reopening the same project isolates late progress and completion", async () => {
		const queue = createMediaImportQueue();
		const old = gate();
		const fresh = gate();
		let aborted = false;
		const first = queue.enqueue(scope, async (signal, update) => {
			await old.wait;
			aborted = signal.aborted;
			update({ stage: "importing", name: "stale", current: 1, total: 1 });
		}, fail);
		const second = queue.enqueue({ ...scope, session: 2 }, async () => fresh.wait, fail);
		old.release();
		await first;
		expect(aborted).toBe(true);
		expect(queue.useProgress.getState()).toMatchObject({ session: 2, stage: "checking" });
		fresh.release();
		await second;
		expect(queue.useProgress.getState()).toBeNull();
	});

	test("an unreadable batch cannot discard a later drop", async () => {
		const queue = createMediaImportQueue();
		const log: string[] = [];
		const done = queue.enqueue(scope, async () => { throw Error("unreadable"); }, () => log.push("failed"));
		void queue.enqueue(scope, async () => { log.push("added"); }, fail);
		await done;
		expect(log).toEqual(["failed", "added"]);
	});
});
