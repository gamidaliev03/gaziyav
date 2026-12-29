import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";
import type { JobState } from "../api";

beforeAll(installOpenCutWasm);
async function waitUntil(predicate: () => boolean) {
	for (let i = 0; i < 200; i++) {
		if (predicate()) return;
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	throw new Error("Synthetic job did not settle");
}

for (const mode of ["running", "done", "cancelled", "disconnect", "acknowledged"] as const) test(`Stop before a ${mode} accepted voice receipt arrives`, async () => {
	const { voiceover, resumePendingJobs } = await import("../actions");
	const api = await import("../api");
	const bridge = await import("../editor-bridge");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const projectId = `synthetic-stop-project-${mode}`, clipId = "fixture-clip", key = `${projectId}|${clipId}`, id = `accepted-after-stop-${mode}`;
	const editor = { media: { getAssets: () => [] }, scenes: { getActiveSceneOrNull: () => null }, project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) } } as unknown as EditorCore;
	const s = useStudioStore.getState;
	s().patch(key, { text: "Approved original", voice: "own:vivian", speech: { fileId: "earlier-file", name: "Earlier voice", seconds: 3, text: "Earlier", voiceId: "own:vivian" } });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No external network in fixture"); }) as unknown as typeof globalThis.fetch);
	const completed = { id, kind: "voiceover", status: "done" as const, startedAt: 1, stages: [], cost: .02, result: { voiceId: "own:vivian", fileId: "voice-file", duration: 3, text: "Approved original" } };
	let answer!: (job: JobState) => void;
	const acceptance = new Promise<JobState>(resolve => { answer = resolve; });
	const start = spyOn(api.studioApi, "startVoiceover").mockImplementation(() => acceptance);
	const cancel = spyOn(api.studioApi, "cancel");
	if (mode === "disconnect") cancel.mockImplementation(async () => { throw new Error("Synthetic cancel transport disconnected"); });
	else cancel.mockResolvedValue({ cancelled: mode === "acknowledged" });
	const read = spyOn(api.studioApi, "job").mockResolvedValue(completed);
	const startLip = spyOn(api.studioApi, "startLipsync").mockImplementation(async () => { throw new Error("No new lipsync in stopped-voice fixture"); });
	const file = new File(["synthetic"], "Voice.m4a", { type: "audio/mp4" });
	const download = spyOn(api.studioApi, "fetchFile").mockResolvedValue(file);
	const refresh = spyOn(api.studioApi, "state").mockResolvedValue({ settings: {}, voices: [], tools: { ffmpeg: true, ytdlp: false } } as unknown as Awaited<ReturnType<typeof api.studioApi.state>>);
	const save = spyOn(bridge, "importToMedia").mockImplementation(async () => ({ id: "recovered-voice", name: file.name, type: "audio", file, duration: 3 }));
	try {
		const running = voiceover(editor, projectId, undefined, { clipId, chain: true, modelId: PAID_QWEN_TTS, voiceId: "own:vivian", maxUsd: .02, chainApproval: { total: 1, voiceMax: .02, lipsyncModel: FAL_DEFAULTS.lipsync } });
		await waitUntil(() => start.mock.calls.length === 1);
		s().clipRuns[`voiceover|${key}`]!.cancel!();
		answer({ ...completed, status: mode === "disconnect" || mode === "acknowledged" ? "running" : mode });
		const stopped = await running;
		expect(start).toHaveBeenCalledTimes(1);
		expect(read).not.toHaveBeenCalled();
		expect(download).not.toHaveBeenCalled();
		expect(s().draft(key).speech?.fileId).toBe("earlier-file");
		if (mode === "cancelled") {
			expect(stopped?.error).toBe("Cancelled");
			expect(s().pending[id]).toBeUndefined();
			expect(stopped?.retry).toBeUndefined();
			expect(cancel).not.toHaveBeenCalled();
		} else {
			expect(s().pending[id]).toMatchObject({ jobId: id, projectId, receiptOnly: true, waitStopped: true });
			expect(stopped?.error).toContain("Waiting stopped");
			expect(typeof stopped?.retry).toBe("function");
			if (mode === "done") expect(cancel).not.toHaveBeenCalled();
			if (mode === "disconnect" || mode === "acknowledged") {
				expect(cancel).toHaveBeenCalledWith(id);
				await new Promise(resolve => setTimeout(resolve, 30));
				expect(s().pending[id]).toMatchObject({ waitStopped: true });
			}
			if (mode === "running") {
				expect(cancel).toHaveBeenCalledTimes(1);
				expect(cancel).toHaveBeenCalledWith(id);
				// Restore the serialized durable receipt without carrying any callback or Run object across the reload.
				const saved = JSON.parse(JSON.stringify(s().pending[id]));
				s().setRun("voiceover", undefined, key);
				useStudioStore.setState({ pending: { ...s().pending, [id]: saved } });
				resumePendingJobs(editor);
				await waitUntil(() => typeof s().clipRuns[`voiceover|${key}`]?.retry === "function");
				await new Promise(resolve => setTimeout(resolve, 50));
				expect(read).not.toHaveBeenCalled();
				expect(s().draft(key).speech?.fileId).toBe("earlier-file");
				s().clipRuns[`voiceover|${key}`]!.retry!();
				await waitUntil(() => s().draft(key).speech?.mediaId === "recovered-voice" && !s().pending[id]);
				expect(read.mock.calls.every(([jobId]) => jobId === id)).toBe(true);
				expect(start).toHaveBeenCalledTimes(1);
				expect(startLip).not.toHaveBeenCalled();
				expect(s().clipRuns[`voiceover|${key}`]?.done).toBeDefined();
			}
		}
		expect(fetch).not.toHaveBeenCalled();
		expect(startLip).not.toHaveBeenCalled();
	} finally {
		fetch.mockRestore(); start.mockRestore(); cancel.mockRestore(); read.mockRestore(); startLip.mockRestore(); download.mockRestore(); refresh.mockRestore(); save.mockRestore(); useFal.setState({ status: prior }); s().setRun("voiceover", undefined, key); s().removePending(id);
	}
});
