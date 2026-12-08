import { expect, spyOn, test } from "bun:test";
import { answerSpend, useSpend } from "@/cloud/spend";
import { EditorCore } from "@/core";
import { confirmVoiceSpend } from "../voice-spend";
import { cancelGenerate, generate, voiceRecipeBody } from "../run";

const request = { text: "A short reading.", model: "modal/qwen3-tts" };
const account = "a".repeat(64);

async function waitForDialog() {
	for (let i = 0; i < 100 && !useSpend.getState().ask; i++) await Bun.sleep(2);
	return useSpend.getState().ask;
}

test("native speech requires an account-specific ceiling and respects refusal", async () => {
	const fetchMock = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ usd: 0.0175, forecast: 0.0116, account }));
	try {
		const work = confirmVoiceSpend(request);
		expect(await waitForDialog()).toMatchObject({ cost: 0.0175, forecast: 0.0116, manual: "modal" });
		answerSpend("no");
		expect(await work).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	} finally {
		answerSpend("no");
		fetchMock.mockRestore();
	}
});

test("a stored recipe and an explicit new take require a current quote", async () => {
	const recipe = voiceRecipeBody({ ...request, maxUsd: 0.012, expectedAccount: "old" });
	expect(recipe).toEqual(request);
	const fetchMock = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ usd: 0.02, account }));
	try {
		const work = confirmVoiceSpend(recipe, { again: true });
		expect(await waitForDialog()).toMatchObject({ cost: 0.02 });
		answerSpend("once");
		expect(await work).toEqual({ ...recipe, maxUsd: 0.02, expectedAccount: account });
		const init = fetchMock.mock.calls[0]?.[1];
		expect(JSON.parse(String(init?.body))).toMatchObject({ newTake: true });
	} finally {
		answerSpend("no");
		fetchMock.mockRestore();
	}
});

test("approved agent calls and accepted receipts do not show a second confirmation", async () => {
	const fetchMock = spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ usd: 0, account, cached: true }));
	try {
		const approved = { ...request, maxUsd: 0.02, expectedAccount: account };
		expect(await confirmVoiceSpend(approved)).toBe(approved);
		expect(await confirmVoiceSpend(request)).toEqual({ ...request, maxUsd: 0, expectedAccount: account });
		expect(useSpend.getState().ask).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
	} finally {
		fetchMock.mockRestore();
	}
});

test("Stop waits for the accepted job ID and forwards cancellation to exactly that job", async () => {
	const editor = EditorCore.getInstance();
	const active = { metadata: { id: "voice-test-project" } } as NonNullable<ReturnType<typeof editor.project.getActiveOrNull>>;
	const activeMock = spyOn(editor.project, "getActiveOrNull").mockReturnValue(active);
	const accepted = Promise.withResolvers<Response>();
	const sent = Promise.withResolvers<void>();
	const calls: string[] = [];
	const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const route = `${init?.method ?? "GET"} ${input}`;
		calls.push(route);
		if (route === "POST /api/studio/jobs/generate-voice") {
			sent.resolve();
			return accepted.promise;
		}
		if (route === "DELETE /api/studio/jobs/accepted-voice") return Response.json({ cancelled: true });
		if (route === "GET /api/studio/jobs/accepted-voice") return Response.json({ id: "accepted-voice", status: "cancelled" });
		throw new Error(`Unexpected route: ${route}`);
	}) as typeof fetch);
	try {
		const work = generate("voice", { ...request, maxUsd: 0.02, expectedAccount: account });
		await sent.promise;
		cancelGenerate("voice");
		accepted.resolve(Response.json({ id: "accepted-voice", status: "running" }));
		expect(await work).toBe(false);
		expect(calls).toEqual([
			"POST /api/studio/jobs/generate-voice",
			"DELETE /api/studio/jobs/accepted-voice",
			"GET /api/studio/jobs/accepted-voice",
		]);
	} finally {
		fetchMock.mockRestore();
		activeMock.mockRestore();
	}
});
