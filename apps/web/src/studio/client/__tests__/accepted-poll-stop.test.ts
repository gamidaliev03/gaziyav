import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";

beforeAll(installOpenCutWasm);
async function waitUntil(predicate: () => boolean) {
	for (let i = 0; i < 250; i++) {
		if (predicate()) return;
		await new Promise(resolve => setTimeout(resolve, 15));
	}
	throw new Error("Synthetic accepted run did not settle");
}

test("Stop while polling an accepted Studio voice ignores a late result until explicit same-ID Retry", async () => {
	const { voiceover } = await import("../actions");
	const bridge = await import("../editor-bridge");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const projectId = "synthetic-running-stop", clipId = "fixture-clip", key = `${projectId}|${clipId}`, id = "accepted-while-polling";
	const editor = { media: { getAssets: () => [] }, scenes: { getActiveSceneOrNull: () => null }, project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) } } as unknown as EditorCore;
	const s = useStudioStore.getState;
	s().patch(key, { text: "Approved original", voice: "own:vivian", speech: { fileId: "earlier-file", name: "Earlier voice", seconds: 3, text: "Earlier", voiceId: "own:vivian" } });
	const accepted = { id, kind: "voiceover", status: "running" as const, startedAt: Date.now(), stages: [], cost: .02 };
	const completed = { ...accepted, status: "done" as const, result: { voiceId: "own:vivian", fileId: "voice-file", duration: 3, text: "Approved original" } };
	const calls: string[] = [];
	let release!: () => void, pollSignal: AbortSignal | null | undefined;
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input), method = init?.method ?? "GET";
		calls.push(`${method}:${url}`);
		if (method === "POST" && url === "/api/studio/jobs/voiceover") return Response.json(accepted);
		if (method === "DELETE" && url === `/api/studio/jobs/${id}`) return Response.json({ cancelled: false });
		if (method === "GET" && url === `/api/studio/jobs/${id}`) {
			if (calls.filter(c => c === `GET:${url}`).length === 1) {
				pollSignal = init?.signal;
				// Deliberately resolve even after local abort, like a response already buffered on arrival.
				return new Promise<Response>(resolve => { release = () => resolve(Response.json(completed)); });
			}
			return Response.json(completed);
		}
		if (url === "/api/studio/file/voice-file") return new Response(new Blob(["synthetic"], { type: "audio/mp4" }));
		if (url === "/api/studio/settings") return Response.json({ settings: {}, voices: [], tools: { ffmpeg: true, ytdlp: false } });
		throw new Error(`Unexpected synthetic request: ${method} ${url}`);
	}) as unknown as typeof globalThis.fetch);
	const save = spyOn(bridge, "importToMedia").mockImplementation(async (_editor, file) => ({ id: "recovered-voice", name: file.name, type: "audio", file, duration: 3 }));
	try {
		const running = voiceover(editor, projectId, undefined, { clipId, chain: true, modelId: PAID_QWEN_TTS, voiceId: "own:vivian", maxUsd: .02, chainApproval: { total: 1, voiceMax: .02, lipsyncModel: FAL_DEFAULTS.lipsync } });
		await waitUntil(() => !!release);
		expect(s().pending[id]).toMatchObject({ jobId: id, projectId });
		const current = s().clipRuns[`voiceover|${key}`]!;
		current.cancel!();
		current.cancel!();
		release();
		const stopped = await running;
		expect(s().draft(key).speech?.fileId).toBe("earlier-file");
		expect(save).not.toHaveBeenCalled();
		expect(s().pending[id]).toMatchObject({ jobId: id, projectId, waitStopped: true, receiptOnly: true });
		expect(stopped?.error).toContain("Waiting stopped");
		expect(stopped?.done).toBeUndefined();
		expect(pollSignal?.aborted).toBe(true);
		expect(calls).toEqual(["POST:/api/studio/jobs/voiceover", `GET:/api/studio/jobs/${id}`, `DELETE:/api/studio/jobs/${id}`]);
		stopped!.retry!();
		await waitUntil(() => s().draft(key).speech?.mediaId === "recovered-voice" && !s().pending[id]);
		expect(save).toHaveBeenCalledTimes(1);
		expect(calls.filter(c => c.startsWith("POST:"))).toEqual(["POST:/api/studio/jobs/voiceover"]);
		expect(calls.filter(c => c.startsWith("GET:/api/studio/jobs/"))).toEqual(Array(4).fill(`GET:/api/studio/jobs/${id}`));
		expect(s().clipRuns[`voiceover|${key}`]?.done).toBeDefined();
	} finally {
		fetch.mockRestore(); save.mockRestore(); useFal.setState({ status: prior }); s().setRun("voiceover", undefined, key); s().removePending(id);
	}
});


test("Stop during the local poll interval prevents any status request", async () => {
	const { followJob } = await import("../api");
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ id: "never-read", status: "done" })) as unknown as typeof globalThis.fetch);
	const controller = new AbortController();
	try {
		const waiting = followJob("never-read", () => { throw new Error("No update after Stop"); }, controller.signal);
		controller.abort();
		await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
		expect(fetch).not.toHaveBeenCalled();
	} finally { fetch.mockRestore(); }
});

test("an aborted in-flight status request does not consume retry attempts or emit a false update", async () => {
	const { followJob } = await import("../api");
	const controller = new AbortController();
	let requested = false;
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async (_input: RequestInfo | URL, init?: RequestInit) => {
		requested = true;
		return new Promise<Response>((_, reject) => {
			init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
		});
	}) as unknown as typeof globalThis.fetch);
	try {
		const waiting = followJob("abort-in-flight", () => { throw new Error("No update after Stop"); }, controller.signal);
		await waitUntil(() => requested);
		controller.abort();
		await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
		expect(fetch).toHaveBeenCalledTimes(1);
	} finally { fetch.mockRestore(); }
});
