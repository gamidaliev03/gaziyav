import { describe, expect, test } from "bun:test";
import { getJob, startJob, startJobOnce } from "../jobs";

const stages = [{ id: "work", title: "Working", timeout: 30 }];
const until = async (check: () => boolean) => {
	for (let i = 0; i < 200; i++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 1));
	}
	throw new Error("condition was not reached");
};

describe("one job for one request", () => {
	test("a second press while the identical job runs answers with that job, not a new one", async () => {
		let runs = 0;
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => { release = resolve; });
		const start = () => {
			runs++;
			return startJob("voiceover", stages, async () => {
				await gate;
				return { ok: true };
			});
		};
		const key = `once|${crypto.randomUUID()}`;
		const first = startJobOnce(key, start);
		const second = startJobOnce(key, start);
		expect(second.id).toBe(first.id);
		expect(runs).toBe(1);
		release();
		await until(() => getJob(first.id)?.status === "done");
		// An explicit repeat after the job ended is a new run (a new take), not the old answer.
		let releaseAgain: () => void = () => {};
		const again = new Promise<void>((resolve) => { releaseAgain = resolve; });
		const third = startJobOnce(key, () => {
			runs++;
			return startJob("voiceover", stages, async () => {
				await again;
				return { ok: true };
			});
		});
		expect(third.id).not.toBe(first.id);
		expect(runs).toBe(2);
		releaseAgain();
		await until(() => getJob(third.id)?.status === "done");
	});

	test("a failed start is not remembered, so the retry can start", () => {
		const key = `once|${crypto.randomUUID()}`;
		expect(() => startJobOnce(key, () => { throw new Error("refused before a job"); })).toThrow("refused");
		const started = startJobOnce(key, () => startJob("voiceover", stages, async () => ({ ok: true })));
		expect(getJob(started.id)?.status).toBe("running");
	});
});
