import { expect, test } from "bun:test";
import { createEngine } from "../engine";
import { memoryPark, type ParkedJob } from "../park";
import { createProvider, queued, type QueuedRequest } from "../provider";
import { fakeMedia } from "./fake";

const current = queued("wavespeed-ai/test-tts", { id: "existing" });
const old = { endpoint: "prior-tts", requestId: "old-paid",
	statusUrl: "/api/modal/jobs/old-paid/status", responseUrl: "/api/modal/jobs/old-paid", cancelUrl: "/api/modal/jobs/old-paid/cancel" };

function parked(request: QueuedRequest): ParkedJob {
	return { id: "voice", kind: "voiceover", at: 1, runKey: "old-voice",
		reqs: { speech: request }, input: { text: "Test script", voiceId: "ryan", language: "en", "out:sample": { url: "Ryan", cloned: false } },
		state: { id: "voice", kind: "voiceover", status: "running", startedAt: 1, cost: 0, stages: [
			{ id: "sample", title: "Sample", timeout: 20, status: "done" },
			{ id: "speech", title: "Speech", timeout: 20, status: "running" },
			{ id: "words", title: "Words", timeout: 20, status: "pending" },
		] },
	};
}

function setup() {
	const park = memoryPark();
	const calls: string[] = [];
	const provider = createProvider({
		getKey: () => "fixture",
		fetch: (async (url: RequestInfo | URL, init?: RequestInit) => {
			calls.push(`${init?.method ?? "GET"} ${url}`);
			if (String(url).endsWith("/result")) return Response.json({ data: { status: "completed", outputs: ["https://cdn.wavespeed.ai/out.wav"] } });
			if (String(url).endsWith("/out.wav")) return new Response(JSON.stringify({ d: 1, a: true }), { headers: { "Content-Type": "audio/wav" } });
			return Response.json({ data: { id: "replacement-id" } });
		}) as typeof fetch,
	});
	return { park, calls, engine: createEngine({ provider, park, hasKey: () => true, media: fakeMedia, pollMs: 2 }) };
}

test("opening an old accepted voice job cannot submit it again to a different provider", async () => {
	const r = setup();
	await r.park.putJob(parked(old));
	await r.engine.job("voice");
	await r.engine.settled("voice");
	expect(r.calls).toEqual([]);
	expect(await r.engine.job("voice")).toMatchObject({ status: "failed", errorKey: "web.previous_provider" });
	expect((await r.park.getJob("voice"))?.reqs.speech?.requestId).toBe("old-paid");
});

test("opening a current accepted voice job still collects its result without another order", async () => {
	const r = setup();
	await r.park.putJob(parked(current));
	await r.engine.job("voice");
	await r.engine.settled("voice");
	expect(r.calls.some(call => call.startsWith("POST "))).toBe(false);
	expect(r.calls).toContain(`GET ${current.statusUrl}`);
	expect(await r.engine.job("voice")).toMatchObject({ status: "done" });
});

test("a fresh explicit order never consumes or marks the retired provider's receipt as delivered", async () => {
	const r = setup();
	const previous = parked(old);
	previous.state.status = "failed";
	await r.park.putJob(previous);
	let submits = 0;
	r.engine.register("new-order", (rec, signal, t) => t.step(rec, "speech", () =>
		t.follow(rec, "speech", signal, async () => { submits++; return current; }, 2),
	));
	const started = await r.engine.start("new-order", [{ id: "speech", title: "Speech", timeout: 20 }], previous.runKey, {});
	await r.engine.settled(started.id);
	expect((await r.engine.job(started.id))?.status).toBe("done");
	expect(submits).toBe(1);
	expect((await r.park.getJob("voice"))?.input.delivered).toBeUndefined();
	expect((await r.park.getJob("voice"))?.reqs.speech?.requestId).toBe(old.requestId);
});
