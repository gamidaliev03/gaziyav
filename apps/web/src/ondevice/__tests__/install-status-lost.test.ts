import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { jobCenter, useJobsStore } from "@/jobs/store";
import type { JobState } from "@/studio/server/jobs";
import { modelJobId, ondeviceApi, requireModel, useOndeviceStore, type ModelId, type OndeviceState } from "../client";

const real = { ...ondeviceApi };
const clean = useOndeviceStore.getState();
let previousJobs = useJobsStore.getState().jobs;
beforeEach(() => { previousJobs = useJobsStore.getState().jobs; useJobsStore.setState({ jobs: [] }); });
afterEach(() => { Object.assign(ondeviceApi, real); useOndeviceStore.setState(clean, true); useJobsStore.setState({ jobs: previousJobs }); });
const installation: JobState = { id: "fixture-accepted-model", kind: "model", status: "running", stages: [], cost: 0, startedAt: 1 };
const state = (installed: boolean, job?: JobState, id: ModelId = "whisper"): OndeviceState => ({
	models: [{ id, title: "Speech", purpose: "Synthetic model", downloadBytes: 2e8, diskBytes: 3e8, installBytes: 4e8, installed, verified: installed, ...(job && { job }) }],
	library: { folder: "fixture" },
});
const outcome = (p: Promise<void>) => p.then(() => "done", (error: Error) => error.message);
const expected = "The model download was interrupted. Retry to resume it.";

test.each(["missing", "terminal"] as const)("accepted model with %s status and no installed model fails instead of waiting forever", async (kind) => {
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const id: ModelId = kind === "missing" ? "whisper" : "retouch";
	let installs = 0, cancels = 0, forceReady = false;
	ondeviceApi.status = async () => state(forceReady || installs >= 2, installs === 1 && kind === "terminal" ? { ...installation, status: "done" } : undefined, id);
	ondeviceApi.install = async () => { installs++; return installation; };
	ondeviceApi.cancel = async () => { cancels++; return { cancelled: false }; };
	const ac = new AbortController();
	const task = outcome(requireModel(id, { signal: ac.signal }));
	try {
		// The local service accepted the first install, then valid status
		// snapshots lost its running job (or say done despite missing files).
		expect(await Promise.race([task, Bun.sleep(2400).then(() => "still waiting")])).toBe(expected);
		expect(installs).toBe(1);
		expect(cancels).toBe(0);
		const row = useJobsStore.getState().jobs.find(j => j.id === modelJobId(id));
		expect(row).toMatchObject({ status: "error", message: expected });
		expect(row?.retry).toBeDefined();
		// Explicit Retry is the only new install, not an automatic loop.
		row!.retry!();
		await requireModel(id);
		expect(installs).toBe(2);
		expect(cancels).toBe(0);
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		forceReady = true; ac.abort(); await task; await requireModel(id).catch(() => {}); fetch.mockRestore();
	}
});

test("brief missing snapshots recover when a real running model status appears", async () => {
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const id: ModelId = "denoise";
	let polls = 0, installs = 0, cancels = 0, forceReady = false;
	ondeviceApi.status = async () => {
		if (forceReady) return state(true, undefined, id);
		if (installs === 0) return state(false, undefined, id);
		polls++;
		// Two missing observations, actual progress, two more missing
		// observations, and verified readiness: not a lost install.
		if (polls === 3) return state(false, installation, id);
		return state(polls >= 6, undefined, id);
	};
	ondeviceApi.install = async () => { installs++; return installation; };
	ondeviceApi.cancel = async () => { cancels++; return { cancelled: true }; };
	const ac = new AbortController();
	const task = outcome(requireModel(id, { signal: ac.signal }));
	try {
		expect(await task).toBe("done");
		expect(installs).toBe(1);
		expect(cancels).toBe(0);
		expect(polls).toBe(6);
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		forceReady = true; ac.abort(); await task; await requireModel(id).catch(() => {}); fetch.mockRestore();
	}
});
