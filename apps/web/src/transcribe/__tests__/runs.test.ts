// Speech runs mirrored into the job center (transcribe/runs.ts): a run that left the list must not stay there
// «running» for ever, and a run still going must never be dropped from the list (its Cancel and progress would be lost).

import { beforeEach, describe, expect, test } from "bun:test";
import { connectSpeechJobs, type JobCenterLike, speechRuns, useSpeechRuns } from "../runs";

function center() {
	const jobs = new Map<string, { status?: string; title?: string }>();
	const api: JobCenterLike = {
		upsert: (id, input) => {
			jobs.set(id, { status: input.status, title: input.title });
		},
		remove: (id) => {
			jobs.delete(id);
		},
	};
	return { jobs, api };
}

beforeEach(() => useSpeechRuns.setState({ runs: [] }));

describe("speech runs in the job center", () => {
	test("a run still going is kept however many are started", () => {
		const { jobs, api } = center();
		const off = connectSpeechJobs(api);
		const ids = Array.from({ length: 8 }, (_, i) => speechRuns.start({ title: `run ${i}`, cancel: () => {} }));
		expect(useSpeechRuns.getState().runs).toHaveLength(8);
		expect(jobs.size).toBe(8);
		// they finish one by one: the list keeps the newest six, and what left it leaves the job center too
		for (const id of ids) speechRuns.finish(id);
		expect(useSpeechRuns.getState().runs).toHaveLength(6);
		expect(jobs.size).toBe(6);
		expect(jobs.has(ids[0] as string)).toBe(false);
		expect(jobs.has(ids[7] as string)).toBe(true);
		off();
	});

	test("a cancelled run leaves the job center", () => {
		const { jobs, api } = center();
		const off = connectSpeechJobs(api);
		const id = speechRuns.start({ title: "Captions from speech", cancel: () => {} });
		expect(jobs.get(id)?.status).toBe("running");
		speechRuns.cancelled(id);
		expect(jobs.has(id)).toBe(false);
		off();
	});

	test("a failed run stays with its reason", () => {
		const { jobs, api } = center();
		const off = connectSpeechJobs(api);
		const id = speechRuns.start({ title: "Finding pauses", cancel: () => {} });
		speechRuns.fail(id, "The recognizer is not installed.");
		expect(jobs.get(id)?.status).toBe("error");
		off();
	});
});
