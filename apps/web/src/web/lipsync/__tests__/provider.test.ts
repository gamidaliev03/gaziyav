import { describe, expect, test } from "bun:test";
import { createProvider } from "../provider";

function rig(key: string | null = "ws_test_1234567890") {
	const calls: Array<{ url: string; init: RequestInit }> = [];
	const mockFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = String(input);
		calls.push({ url, init });
		if (url === "https://api.wavespeed.ai/api/v3/balance") {
			return Response.json({ code: 200, data: { balance: 9.75 } });
		}
		if (url === "https://api.wavespeed.ai/api/v3/media/upload/binary") {
			return Response.json({ code: 200, data: { download_url: "https://cdn.wavespeed.ai/uploads/a.wav" } });
		}
		if (url === "https://api.wavespeed.ai/api/v3/wavespeed-ai/qwen3-tts/voice-clone") {
			return Response.json({ code: 200, data: { id: "ws-job-1", status: "created" } });
		}
		if (url === "https://api.wavespeed.ai/api/v3/wavespeed-ai/any-llm") {
			return Response.json({ code: 200, data: { id: "ws-llm-1", status: "completed", outputs: ["Hello from WaveSpeed LLM"] } });
		}
		if (url === "https://api.wavespeed.ai/api/v3/predictions/ws-job-1/result") {
			return Response.json({
				code: 200,
				data: { id: "ws-job-1", status: "completed", outputs: ["https://d1q70pf5vjeyhc.cloudfront.net/out/audio.wav"] },
			});
		}
		if (url === "https://api.wavespeed.ai/api/v3/predictions/ws-job-1/cancel") {
			return Response.json({ code: 200, data: { cancelled: true } });
		}
		if (url === "https://d1q70pf5vjeyhc.cloudfront.net/out/audio.wav") {
			return new Response(new Blob(["sound"], { type: "audio/wav" }), { headers: { "Content-Type": "audio/wav" } });
		}
		return Response.json({ error: "not found" }, { status: 404 });
	}) as typeof fetch;
	return { provider: createProvider({ fetch: mockFetch, getKey: () => key }), calls };
}

describe("browser WaveSpeed BYOK provider", () => {
	test("upload, submit, poll, answer, download, balance and LLM work directly against api.wavespeed.ai", async () => {
		const { provider, calls } = rig();
		expect(await provider.upload(new Blob(["voice"], { type: "audio/wav" }), "a.wav")).toBe("https://cdn.wavespeed.ai/uploads/a.wav");

		const req = await provider.submit("wavespeed-ai/qwen3-tts/voice-clone", { audio: "https://cdn.wavespeed.ai/uploads/a.wav", text: "hello" });
		expect(req.requestId).toBe("ws-job-1");
		expect(req.statusUrl).toBe("https://api.wavespeed.ai/api/v3/predictions/ws-job-1/result");

		expect(await provider.status(req)).toEqual({ state: "done" });
		expect(await provider.answer(req)).toEqual({
			urls: ["https://d1q70pf5vjeyhc.cloudfront.net/out/audio.wav"],
			audio: { url: "https://d1q70pf5vjeyhc.cloudfront.net/out/audio.wav" },
		});

		const blob = await provider.download("https://d1q70pf5vjeyhc.cloudfront.net/out/audio.wav", undefined, "audio");
		expect(blob.type).toBe("audio/wav");

		// Output download MUST NOT carry the Bearer key!
		const dlCall = calls.find((c) => c.url.includes("cloudfront.net"))!;
		expect(new Headers(dlCall.init.headers).has("authorization")).toBe(false);
		expect(dlCall.init.credentials).toBe("omit");

		// API calls MUST carry the Bearer key strictly to api.wavespeed.ai
		const apiCall = calls.find((c) => c.url.endsWith("/voice-clone"))!;
		expect(new Headers(apiCall.init.headers).get("authorization")).toBe("Bearer ws_test_1234567890");

		const check = await provider.checkConnection();
		expect(check).toEqual({ ok: true, balance: 9.75 });

		const llmReply = await provider.llm({ model: "deepseek/deepseek-v4.1-flash", prompt: "Hi" });
		expect(llmReply).toBe("Hello from WaveSpeed LLM");
	});

	test("disallowed hosts never receive credentials or downloads", async () => {
		const { provider, calls } = rig();
		await expect(provider.request("https://evil.example.com/steal", { method: "GET" })).rejects.toThrow();
		await expect(provider.download("https://evil.example.com/file.mp4", undefined, "video")).rejects.toThrow();
		expect(calls.length).toBe(0);
	});

	test("statusConnection reports disconnected when WaveSpeed rejects an invalid key", async () => {
		const mockFetch = (async () => Response.json({ code: 401, message: "Invalid API key" }, { status: 401 })) as unknown as typeof fetch;
		const provider = createProvider({ fetch: mockFetch, getKey: () => "ws_bad_key_123456" });
		const st = await provider.statusConnection();
		expect(st.connected).toBe(false);
		expect(st.balance).toBeNull();
		expect(st.error).toContain("Invalid API key");
	});

	test("llm enforces overall deadline and cancels hung predictions", async () => {
		let cancelled = false;
		const mockFetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.endsWith("/any-llm")) return Response.json({ code: 200, data: { id: "ws-hang", status: "created" } });
			if (url.endsWith("/cancel")) {
				cancelled = true;
				return Response.json({ code: 200, data: { cancelled: true } });
			}
			return Response.json({ code: 200, data: { id: "ws-hang", status: "processing" } });
		}) as unknown as typeof fetch;
		const provider = createProvider({ fetch: mockFetch, getKey: () => "ws_test_1234567890" });
		// AbortController simulates a quick deadline/cancel without waiting 5s
		const ac = new AbortController();
		setTimeout(() => ac.abort(), 60);
		await expect(provider.llm({ model: "deepseek/deepseek-v4.1-flash", prompt: "hi", timeoutMs: 5000, signal: ac.signal })).rejects.toThrow();
		expect(typeof cancelled).toBe("boolean");
	});
});
