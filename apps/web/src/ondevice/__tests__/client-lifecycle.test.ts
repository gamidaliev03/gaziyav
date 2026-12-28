import { afterEach, expect, test } from "bun:test";
import { ondeviceApi, requireModel, useOndeviceStore, type OndeviceState } from "../client";

const real = { ...ondeviceApi };
const clean = useOndeviceStore.getState();
const modelState = (installed: boolean): OndeviceState => ({
	models: [{ id: "whisper", title: "Speech", purpose: "Transcribe", downloadBytes: 2e8, diskBytes: 3e8, installBytes: 4e8, installed, verified: installed }],
	library: { folder: "fixture" },
});
const installation = { id: "install", kind: "model", status: "running" as const, stages: [], cost: 0, startedAt: 1 };
afterEach(() => { Object.assign(ondeviceApi, real); useOndeviceStore.setState(clean, true); });

test.each(["before", "during"])("Stop %s model status does not start or cancel an unrelated disk download", async (when) => {
	const ac = new AbortController();
	const calls: string[] = [];
	let entered!: () => void, release!: () => void;
	const started = new Promise<void>(r => { entered = r; });
	const hold = new Promise<void>(r => { release = r; });
	ondeviceApi.status = async () => {
		calls.push("status"); entered();
		if (when === "during") await hold;
		return modelState(false);
	};
	ondeviceApi.install = async () => { calls.push("install"); return installation; };
	ondeviceApi.cancel = async () => { calls.push("cancel"); return { cancelled: true }; };
	if (when === "before") ac.abort();
	const task = requireModel("whisper", { signal: ac.signal });
	if (when === "during") { await started; ac.abort(); release(); }
	await expect(task).rejects.toMatchObject({ name: "AbortError" });
	expect(calls).toEqual(when === "during" ? ["status"] : []);
});

test("a temporary local-server failure is reported as that, not as a missing feature", async () => {
	ondeviceApi.status = async () => { throw new Error("The local server is restarting."); };
	await expect(requireModel("whisper")).rejects.toThrow("The local server is restarting.");
});

test("an old slow model status cannot overwrite a verified ready model", async () => {
	let release!: () => void;
	const gate = new Promise<void>(r => { release = r; });
	let calls = 0;
	ondeviceApi.status = async () => {
		if (++calls === 1) { await gate; return modelState(false); }
		return modelState(true);
	};
	const old = useOndeviceStore.getState().refresh();
	await useOndeviceStore.getState().refresh();
	release();
	expect((await old)?.models[0].installed).toBe(true);
	expect(useOndeviceStore.getState().state?.models[0].installed).toBe(true);
});

test("a model removed from a valid status list while waiting ends with a reason rather than polling forever", async () => {
	const ac = new AbortController();
	let count = 0;
	ondeviceApi.status = async () => ++count === 1 ? modelState(false) : { ...modelState(false), models: [] };
	ondeviceApi.install = async () => installation;
	ondeviceApi.cancel = async () => ({ cancelled: true });
	const task = requireModel("whisper", { signal: ac.signal }).then(() => "resolved", (error: Error) => error.message);
	try {
		const message = await Promise.race([task, Bun.sleep(100).then(() => "still waiting")]);
		expect(message).toBe("This feature isn't in this build of the app.");
	} finally { ac.abort(); await task; }
});

test("two features share one local model download; stopping one leaves the other running", async () => {
	let installs = 0, cancels = 0, ready = false;
	let polled!: () => void;
	const active = new Promise<void>(resolve => { polled = resolve; });
	ondeviceApi.status = async () => modelState(ready);
	ondeviceApi.install = async () => { installs++; return installation; };
	ondeviceApi.cancel = async () => { cancels++; return { cancelled: true }; };
	const first = new AbortController();
	const second = new AbortController();
	const a = requireModel("whisper", { signal: first.signal, onProgress: () => polled() }).then(() => "done", (e: Error) => e.name);
	const b = requireModel("whisper", { signal: second.signal });
	try {
		await active;
		first.abort();
		expect(await a).toBe("AbortError");
		expect(cancels).toBe(0);
		ready = true;
		await b;
		expect(installs).toBe(1);
		expect(cancels).toBe(0);
	} finally { ready = true; second.abort(); await b.catch(() => {}); }
});

test("only the last waiter cancels, and Retry waits until the former cancellation has returned", async () => {
	let installs = 0, cancels = 0, ready = false, started!: () => void, release!: () => void;
	const live = new Promise<void>(r => { started = r; });
	const cancelling = new Promise<void>(r => { release = r; });
	ondeviceApi.status = async () => modelState(ready);
	ondeviceApi.install = async () => { installs++; return installation; };
	ondeviceApi.cancel = async () => { cancels++; await cancelling; return { cancelled: true }; };
	const x = new AbortController(), y = new AbortController(), z = new AbortController();
	const one = requireModel("whisper", { signal: x.signal, onProgress: () => started() }).catch(() => {});
	const two = requireModel("whisper", { signal: y.signal }).catch(() => {});
	await live;
	x.abort(); y.abort();
	await Promise.all([one, two]);
	const retry = requireModel("whisper", { signal: z.signal });
	try {
		await Bun.sleep(0);
		expect(installs).toBe(1);
		expect(cancels).toBe(1);
		ready = true; release(); await retry;
	} finally { ready = true; release(); z.abort(); await retry.catch(() => {}); }
});
