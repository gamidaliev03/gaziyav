import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { jobCenter, useJobsStore } from "@/jobs/store";
import { cancelModel, modelJobId, ondeviceApi, requireModel, useOndeviceStore, type ModelId, type OndeviceState } from "../client";

const real = { ...ondeviceApi };
const clean = useOndeviceStore.getState();
const model = (id: ModelId, installed: boolean) => ({ id, title: id, purpose: "Synthetic model", downloadBytes: 2e8, diskBytes: 3e8, installBytes: 4e8, installed, verified: installed });
const state = (ready: boolean): OndeviceState => ({ models: [model("whisper", ready)], library: { folder: "fixture" } });
const installation = { id: "fixture-model-install", kind: "model", status: "running" as const, stages: [], cost: 0, startedAt: 1 };
let previousJobs = useJobsStore.getState().jobs;
beforeEach(() => { previousJobs = useJobsStore.getState().jobs; useJobsStore.setState({ jobs: [] }); });
afterEach(() => { Object.assign(ondeviceApi, real); useOndeviceStore.setState(clean, true); useJobsStore.setState({ jobs: previousJobs }); });
function gate<T>() {
	let release!: (value: T) => void;
	const promise = new Promise<T>(resolve => { release = resolve; });
	return { promise, release };
}
async function until(predicate: () => boolean) {
	for (let i = 0; i < 400; i++) { if (predicate()) return; await Bun.sleep(5); }
	throw new Error("Fixture did not reach model boundary");
}
const outcome = (p: Promise<void>) => p.then(() => "done", (e: Error) => e.name);
function activityCancel(id: ModelId, twice = false) {
	// The actual callback/removal used by JobObjectRow's physical Cancel.
	const row = useJobsStore.getState().jobs.find(j => j.id === modelJobId(id) && j.status === "running");
	expect(row?.cancel).toBeDefined();
	row!.cancel!(); jobCenter.remove(row!.id);
	if (twice) row!.cancel!();
	return row!.cancel!;
}

test("Activity Stop before install acceptance rejects every local waiter and cancels exactly once after acceptance", async () => {
	const installReply = gate<typeof installation>(), cancelReply = gate<{ cancelled: boolean }>();
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	let installs = 0, cancels = 0, ready = false;
	ondeviceApi.status = async () => state(ready);
	ondeviceApi.install = async id => {
		expect(id).toBe("whisper");
		if (++installs === 1) return installReply.promise;
		return installation;
	};
	ondeviceApi.cancel = async id => { expect(id).toBe("whisper"); cancels++; return cancelReply.promise; };
	const first = new AbortController(), second = new AbortController(), third = new AbortController();
	const a = outcome(requireModel("whisper", { signal: first.signal }));
	const b = outcome(requireModel("whisper", { signal: second.signal }));
	let retry: Promise<string> | undefined;
	try {
		await until(() => installs === 1);
		// The install POST has entered but the server has not responded. The
		// Activity row is visible; stopping here must not fire a too-early cancel.
		const staleCancel = activityCancel("whisper", true);
		const stopped = await Promise.race([Promise.all([a, b]), Bun.sleep(100).then(() => ["still waiting"])]);
		expect(stopped).toEqual(["AbortError", "AbortError"]);
		expect(cancels).toBe(0);
		expect(useJobsStore.getState().jobs.some(j => j.id === modelJobId("whisper"))).toBe(false);
		first.abort(); // feature Stop after global Stop must not duplicate cancellation
		retry = outcome(requireModel("whisper", { signal: third.signal }));
		await Bun.sleep(0);
		expect(installs).toBe(1);
		installReply.release(installation);
		await until(() => cancels === 1);
		expect(installs).toBe(1); // Retry still waits for old cancel
		cancelReply.release({ cancelled: false });
		await until(() => installs === 2);
		staleCancel(); // a removed Activity row cannot stop the replacement flight
		ready = true;
		expect(await retry).toBe("done");
		expect(cancels).toBe(1);
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		first.abort(); second.abort(); third.abort(); ready = true; installReply.release(installation); cancelReply.release({ cancelled: false });
		await Promise.all([a, b, retry]);
		await requireModel("whisper").catch(() => {}); // drain the old shared slot while mocks still own it
		fetch.mockRestore();
	}
});

test("Activity Stop during a buffered ready status never releases either feature to inference", async () => {
	const statusReply = gate<OndeviceState>(), cancellation = gate<{ cancelled: boolean }>();
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	let reads = 0, installs = 0, cancels = 0;
	ondeviceApi.status = async () => {
		if (++reads === 1) return state(false);
		if (reads === 2) return statusReply.promise;
		return state(true);
	};
	ondeviceApi.install = async () => { installs++; return installation; };
	ondeviceApi.cancel = async () => { cancels++; return cancellation.promise; };
	const first = new AbortController(), second = new AbortController();
	const a = outcome(requireModel("whisper", { signal: first.signal }));
	const b = outcome(requireModel("whisper", { signal: second.signal }));
	try {
		await until(() => reads === 2);
		activityCancel("whisper", true);
		// The local service may still report installed and a refused cancellation.
		// Neither stopped consumer is allowed to proceed from that late response.
		statusReply.release(state(true)); cancellation.release({ cancelled: false });
		expect(await Promise.race([Promise.all([a, b]), Bun.sleep(100).then(() => ["still waiting"])]))
			.toEqual(["AbortError", "AbortError"]);
		expect(cancels).toBe(1);
		await requireModel("whisper"); // a separate explicit request can use the installed model
		expect(await a).toBe("AbortError");
		expect(await b).toBe("AbortError");
		expect(installs).toBe(1);
		expect(cancels).toBe(1);
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		first.abort(); second.abort(); statusReply.release(state(true)); cancellation.release({ cancelled: false });
		await Promise.all([a, b]); await requireModel("whisper").catch(() => {}); fetch.mockRestore();
	}
});

test("Settings global Cancel stops the selected model only, not another model or a later Retry", async () => {
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const installs: ModelId[] = [], cancels: ModelId[] = [];
	let whisperReady = false, otherReady = false;
	ondeviceApi.status = async () => ({ models: [model("whisper", whisperReady), model("retouch", otherReady)], library: { folder: "fixture" } });
	ondeviceApi.install = async id => { installs.push(id); return { ...installation, id: `fixture-${id}` }; };
	ondeviceApi.cancel = async id => { cancels.push(id); return { cancelled: true }; };
	const a = new AbortController(), b = new AbortController();
	const whisper = outcome(requireModel("whisper", { signal: a.signal }));
	const retouch = outcome(requireModel("retouch", { signal: b.signal }));
	try {
		await until(() => installs.length === 2);
		// ModelRow calls this same exported operation; it targets the current
		// model flight rather than just one feature or another model.
		const stop = cancelModel("whisper");
		expect(await whisper).toBe("AbortError");
		await stop;
		expect(cancels).toEqual(["whisper"]);
		otherReady = true;
		expect(await retouch).toBe("done");
		whisperReady = true;
		await requireModel("whisper");
		expect(installs.sort()).toEqual(["retouch", "whisper"]);
		expect(cancels).toEqual(["whisper"]);
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		whisperReady = true; otherReady = true; a.abort(); b.abort();
		await Promise.all([whisper, retouch]); await requireModel("whisper").catch(() => {}); await requireModel("retouch").catch(() => {}); fetch.mockRestore();
	}
});

test("Settings can still cancel a server-started background download without a local feature flight", async () => {
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("Unexpected external request"); }) as unknown as typeof globalThis.fetch);
	const cancels: ModelId[] = [];
	ondeviceApi.cancel = async id => { cancels.push(id); return { cancelled: true }; };
	ondeviceApi.install = async () => { throw new Error("No new model install"); };
	try {
		await cancelModel("denoise");
		expect(cancels).toEqual(["denoise"]);
		expect(fetch).not.toHaveBeenCalled();
	} finally { fetch.mockRestore(); }
});
