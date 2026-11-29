import { afterEach, describe, expect, test } from "bun:test";
import { studioApi } from "../api";

// «Add voice»: the server refuses a clone without the consent tick (studio/server/my-voices.ts), so the request carries it
const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

describe("voice clone request", () => {
	test("sends consent: true with the sample, the name, the platform and the confirmed price", async () => {
		let sent: { url: string; body: Record<string, unknown> } | null = null;
		globalThis.fetch = (async (url: string, init: RequestInit) => {
			sent = { url: String(url), body: JSON.parse(String(init.body)) };
			return new Response(JSON.stringify({ id: "j1", status: "running", stages: [] }), { status: 200 });
		}) as unknown as typeof fetch;
		await studioApi.startVoiceClone({ fileId: "f1", name: "Me", platform: "minimax", confirmUsd: 0.5, consent: true });
		expect(sent).not.toBeNull();
		const got = sent as unknown as { url: string; body: Record<string, unknown> };
		expect(got.url).toBe("/api/studio/jobs/voice-clone");
		expect(got.body).toEqual({ fileId: "f1", name: "Me", platform: "minimax", confirmUsd: 0.5, consent: true });
	});
});
