import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";

beforeAll(installOpenCutWasm);
async function waitUntil(predicate: () => boolean) {
	for (let i = 0; i < 200; i++) {
		if (predicate()) return;
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	throw new Error("Synthetic recovery did not finish");
}

for (const [i, mode] of ["import", "poll", "terminal", "forgotten", "unread"].entries()) test(`accepted paid voice receipt: ${mode} failure`, async () => {
	const { voiceover } = await import("../actions");
	const api = await import("../api");
	const bridge = await import("../editor-bridge");
	const ondevice = await import("@/ondevice/client");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const projectId = `synthetic-delivery-project-${i}`, clipId = "fixture-clip", key = `${projectId}|${clipId}`, id = `accepted-voice-job-${i}`;
	const editor = { media: { getAssets: () => [] }, scenes: { getActiveSceneOrNull: () => null }, project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) } } as unknown as EditorCore;
	const s = useStudioStore.getState;
	s().patch(key, { text: "Approved original", voice: "own:vivian", speech: { fileId: "earlier-file", name: "Earlier voice", seconds: 3, text: "Earlier", voiceId: "own:vivian" } });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No external network in fixture"); }) as unknown as typeof globalThis.fetch);
	const started = { id, kind: "voiceover", status: "running" as const, startedAt: 1, stages: [], cost: .02 };
	const completed = { ...started, status: "done" as const, result: { voiceId: "own:vivian", fileId: "voice-file", duration: 3, text: "Approved original" } };
	const start = spyOn(api.studioApi, "startVoiceover").mockResolvedValue(started);
	const read = spyOn(api.studioApi, "job").mockResolvedValue(mode === "terminal" ? { ...started, status: "failed", error: "Synthetic confirmed provider failure" } : completed);
	const timing = spyOn(ondevice, "requireModel").mockImplementation(async () => { throw new Error("No speech model in fixture"); });
	const file = new File(["synthetic"], "Voice.m4a", { type: "audio/mp4" });
	const download = spyOn(api.studioApi, "fetchFile").mockResolvedValue(file);
	const refresh = spyOn(api.studioApi, "state").mockResolvedValue({ settings: {}, voices: [], tools: { ffmpeg: true, ytdlp: false } } as unknown as Awaited<ReturnType<typeof api.studioApi.state>>);
	let importing = 0;
	const save = spyOn(bridge, "importToMedia").mockImplementation(async () => {
		if ((mode === "import" || mode === "forgotten" || mode === "unread") && importing++ === 0) throw new Error("Synthetic storage full");
		return { id: "recovered-voice", name: file.name, type: "audio", file, duration: 3 };
	});
	const follow = mode === "poll" ? spyOn(api, "followJob").mockImplementationOnce(async () => { throw new Error("Synthetic status disconnected"); }) : undefined;
	try {
		const failed = await voiceover(editor, projectId, undefined, { clipId, modelId: PAID_QWEN_TTS, voiceId: "own:vivian", maxUsd: .02 });
		expect(start).toHaveBeenCalledTimes(1);
		expect(failed?.error).toBe((mode === "import" || mode === "forgotten" || mode === "unread") ? "Synthetic storage full" : mode === "poll" ? "Synthetic status disconnected" : "Synthetic confirmed provider failure");
		expect(s().draft(key).speech?.fileId).toBe("earlier-file");
		if (mode === "terminal") {
			expect(s().pending[id]).toBeUndefined();
			expect(failed?.retry).toBeUndefined();
		} else {
			expect(s().pending[id]).toMatchObject({ jobId: id, projectId, kind: "voiceover" });
			expect(typeof failed?.retry).toBe("function");
			follow?.mockRestore();
			if (mode === "forgotten") {
				read.mockImplementation(async () => { throw new Error("Job not found"); });
				failed!.retry!();
				await waitUntil(() => start.mock.calls.length > 1 || !!s().clipRuns[`voiceover|${key}`]?.error?.includes("accepted job cannot be read"));
				expect(start).toHaveBeenCalledTimes(1);
				expect(s().pending[id]).toMatchObject({ jobId: id, receiptOnly: true });
				expect(s().draft(key).speech?.fileId).toBe("earlier-file");
				expect(fetch).not.toHaveBeenCalled();
				return;
			}
			if (mode === "unread") {
				read.mockImplementation(async () => { throw new Error("Synthetic status read disconnected"); });
				failed!.retry!();
				await waitUntil(() => s().clipRuns[`voiceover|${key}`]?.error === "Synthetic status read disconnected");
				expect(s().pending[id]).toMatchObject({ jobId: id, receiptOnly: true });
				expect(start).toHaveBeenCalledTimes(1);
				expect(typeof s().clipRuns[`voiceover|${key}`]?.retry).toBe("function");
				read.mockResolvedValue(completed);
				s().clipRuns[`voiceover|${key}`]!.retry!();
			} else failed!.retry!();
			await waitUntil(() => s().draft(key).speech?.mediaId === "recovered-voice" && !s().pending[id]);
			expect(start).toHaveBeenCalledTimes(1);
			expect(read.mock.calls.every(([jobId]) => jobId === id)).toBe(true);
			expect(s().clipRuns[`voiceover|${key}`]?.done).toBeDefined();
		}
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		fetch.mockRestore(); start.mockRestore(); read.mockRestore(); timing.mockRestore(); download.mockRestore(); refresh.mockRestore(); save.mockRestore(); follow?.mockRestore(); useFal.setState({ status: prior }); s().setRun("voiceover", undefined, key); s().removePending(id);
	}
});
