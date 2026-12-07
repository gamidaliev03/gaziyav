import { describe, expect, test } from "bun:test";
import { createProvider } from "../provider";

function rig() {
	const calls: Array<{ url: string; init: RequestInit }> = [];
	const mockFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = String(input);
		calls.push({ url, init });
		if (url.startsWith("/api/modal/upload")) return Response.json({ url: "modal-file:uploads/a.wav" });
		if (url === "/api/modal/jobs" && (init.method ?? "GET") === "POST") return Response.json({ request_id: "web-r1" });
		if (url === "/api/modal/jobs/web-r1/status") return Response.json({ status: "IN_PROGRESS", progress: 0.42, stage: "worker" });
		if (url === "/api/modal/jobs/web-r1") return Response.json({ audio: { url: "modal-result:remote-r1/0" } });
		if (url === "/api/modal/jobs/web-r1/cancel") return Response.json({ cancelled: true });
		if (url === "/api/modal/download") return new Response(new Blob(["sound"], { type: "audio/wav" }), { headers: { "Content-Type": "audio/wav" } });
		if (url === "/api/modal/status") return Response.json({ connected: true, name: "Gaziyav Modal" });
		if (url === "/api/modal/check") return Response.json({ ok: true });
		return Response.json({ error: "not found" }, { status: 404 });
	}) as typeof fetch;
	return { provider: createProvider({ fetch: mockFetch }), calls };
}

describe("browser Modal client", () => {
	test("upload, submit, poll, answer, cancel and download use only local proxy routes", async () => {
		const { provider, calls } = rig();
		expect(await provider.upload(new Blob(["voice"], { type: "audio/wav" }), "a.wav")).toBe("modal-file:uploads/a.wav");
		const req = await provider.submit("modal/qwen3-tts-clone", { audio: "modal-file:uploads/a.wav", text: "hello" }, undefined, { resumeKey: "job-1:speech", output: "audio" });
		expect(req).toEqual({
			endpoint: "modal/qwen3-tts-clone",
			requestId: "web-r1",
			statusUrl: "/api/modal/jobs/web-r1/status",
			responseUrl: "/api/modal/jobs/web-r1",
			cancelUrl: "/api/modal/jobs/web-r1/cancel",
		});
		expect(await provider.status(req)).toEqual({ state: "working", progress: 0.42, stage: "worker" });
		expect(await provider.answer(req)).toEqual({ audio: { url: "modal-result:remote-r1/0" } });
		expect((await provider.download("modal-result:remote-r1/0", undefined, "audio")).type).toBe("audio/wav");
		await provider.cancel(req);
		expect((await provider.statusConnection()).connected).toBe(true);
		expect((await provider.checkConnection()).ok).toBe(true);

		const submit = calls.find((call) => call.url === "/api/modal/jobs" && call.init.method === "POST")!;
		expect(JSON.parse(String(submit.init.body))).toMatchObject({ endpoint: "modal/qwen3-tts-clone", output: "audio", resumeKey: "job-1:speech" });
		const download = calls.find((call) => call.url === "/api/modal/download")!;
		expect(JSON.parse(String(download.init.body))).toEqual({ url: "modal-result:remote-r1/0", output: "audio" });
		for (const call of calls) {
			expect(call.url.startsWith("/api/modal/")).toBe(true);
			expect(new Headers(call.init.headers).has("authorization")).toBe(false);
			expect(new Headers(call.init.headers).has("x-studio-key")).toBe(false);
			expect(call.init.credentials).toBe("same-origin");
			if ((call.init.method ?? "GET") !== "GET") expect(new Headers(call.init.headers).get("x-studio")).toBe("1");
		}
	});

	test("external provider urls and old result links are rejected before fetch", async () => {
		const { provider, calls } = rig();
		await expect(provider.request("https://queue.fal.run/job", { method: "GET" })).rejects.toThrow();
		await expect(provider.download("https://v3.fal.media/old.mp4", undefined, "video")).rejects.toThrow();
		await expect(provider.download("modal-result:bad/0", undefined, "video")).resolves.toBeDefined();
		expect(calls.map((call) => call.url)).toEqual(["/api/modal/download"]);
	});
});
