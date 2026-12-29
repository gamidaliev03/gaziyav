import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { useJobsStore } from "@/jobs/store";
import type { JobState } from "@/studio/server/jobs";
import { cancelModel, modelJobId, ondeviceApi, requireModel, useOndeviceStore, type ModelId, type OndeviceState } from "../client";

const real = { ...ondeviceApi };
const clean = useOndeviceStore.getState();
let previousJobs = useJobsStore.getState().jobs;
beforeEach(() => { previousJobs = useJobsStore.getState().jobs; useJobsStore.setState({ jobs: [] }); });
afterEach(() => { Object.assign(ondeviceApi, real); useOndeviceStore.setState(clean, true); useJobsStore.setState({ jobs: previousJobs }); });
const row = (id: ModelId) => useJobsStore.getState().jobs.find(job => job.id === modelJobId(id));
const install = (number: number): JobState => ({ id: `fixture-install-${number}`, kind: "model", status: "running", stages: [], cost: 0, startedAt: number });
const state = (id: ModelId, ready: boolean, job?: JobState): OndeviceState => ({
	models: [{ id, title: "Synthetic model", purpose: "Synthetic local model", downloadBytes: 2e8, diskBytes: 3e8, installBytes: 4e8, installed: ready, verified: ready, ...(job && { job }) }],
	library: { folder: "fixture" },
});

test("a prior completed download's cleanup must not hide a newer active install or its Cancel", async () => {
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const id: ModelId = "cleanup";
	let installs = 0, cancels = 0, ready = false;
	ondeviceApi.status = async () => state(id, ready, ready ? undefined : installs ? install(installs) : undefined);
	ondeviceApi.install = async () => { installs++; if (installs === 1) ready = true; return install(installs); };
	ondeviceApi.cancel = async () => { cancels++; return { cancelled: true }; };
	let second: Promise<string> | undefined;
	try {
		await requireModel(id);
		expect(row(id)?.status).toBe("done");
		expect(installs).toBe(1);
		ready = false; // a valid new model status after removal
		let polled!: () => void;
		const active = new Promise<void>(resolve => { polled = resolve; });
		second = requireModel(id, { onProgress: () => polled() }).then(() => "done", e => e.name);
		await active;
		expect(row(id)?.status).toBe("running");
		expect(installs).toBe(2);
		// Let the original success row's 1500 ms cleanup fire while the new flight is held.
		await Bun.sleep(1650);
		expect(row(id)?.status).toBe("running");
		expect(row(id)?.cancel).toBeDefined();
		row(id)!.cancel!();
		expect(await second).toBe("AbortError");
		await Bun.sleep(0);
		expect(cancels).toBe(1);
		expect(row(id)).toBeUndefined();
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		if (second && cancels === 0) await cancelModel(id);
		await second; fetch.mockRestore();
	}
});

test("a newer completed download keeps its own quiet completion interval", async () => {
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const id: ModelId = "hear";
	let installs = 0, ready = false;
	ondeviceApi.status = async () => state(id, ready);
	ondeviceApi.install = async () => { installs++; ready = true; return install(installs); };
	try {
		await requireModel(id);
		expect(row(id)?.status).toBe("done");
		await Bun.sleep(1100);
		ready = false;
		await requireModel(id);
		expect(row(id)?.status).toBe("done");
		expect(installs).toBe(2);
		// The first completion's timer has elapsed, but the second still has ~850 ms.
		await Bun.sleep(650);
		expect(row(id)?.status).toBe("done");
		await Bun.sleep(1000);
		expect(row(id)).toBeUndefined();
		expect(fetch).not.toHaveBeenCalled();
	} finally { fetch.mockRestore(); }
});
