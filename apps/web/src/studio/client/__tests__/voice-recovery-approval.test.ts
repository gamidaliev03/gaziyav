import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import { FAL_DEFAULTS } from "@/fal/models";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";
import type { PendingJob } from "../studio-store";

beforeAll(installOpenCutWasm);
const cases = [
	{ name: "changed mutable text cannot reuse an old voice approval", text: "Changed draft", saved: "Original draft", cap: .02, model: PAID_QWEN_TTS, blocked: true },
	{ name: "legacy receipt without an approved ceiling cannot start a voice", text: "Original draft", saved: "Original draft", model: PAID_QWEN_TTS, blocked: true },
	{ name: "legacy receipt without exact model cannot start a substitute voice", text: "Original draft", saved: "Original draft", cap: .02, blocked: true },
	{ name: "exact unchanged selection and approved zero ceiling follows the existing recovery path", text: "Original draft", saved: "Original draft", cap: 0, model: PAID_QWEN_TTS, blocked: false },
];
for (const [i, c] of cases.entries()) test(c.name, async () => {
	const { resumePaid } = await import("../actions");
	const { studioApi } = await import("../api");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const projectId = `synthetic-recovery-project-${i}`, clipId = "fixture-clip", key = `${projectId}|${clipId}`, id = `forgotten-voice-${i}`;
	const editor = { media: { getAssets: () => [] }, scenes: { getActiveSceneOrNull: () => null }, project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) } } as unknown as EditorCore;
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No network"); }) as unknown as typeof globalThis.fetch);
	const read = spyOn(studioApi, "job").mockImplementation(async () => { throw new Error("Job not found"); });
	const start = spyOn(studioApi, "startVoiceover").mockImplementation(async () => { throw new Error("QA stops before inference"); });
	const s = useStudioStore.getState;
	const pending: PendingJob = { kind: "voiceover", projectId, jobId: id, startedAt: 1, meta: { name: "Voice.m4a", key, clipId, chain: true, modelId: c.model, voiceId: "own:vivian", voiceMaxUsd: c.cap, voiceText: c.saved, voiceLanguage: null, voiceAccount: "fixture-account" } };
	s().patch(key, { text: c.text, voice: "own:vivian", speech: { fileId: "earlier-result", name: "Earlier voice", seconds: 3, text: "Earlier", voiceId: "own:vivian" } });
	useStudioStore.setState({ pending: { ...s().pending, [id]: pending } });
	try {
		await resumePaid(editor, pending);
		expect(read).toHaveBeenCalledWith(id);
		if (c.blocked) {
			expect(start).not.toHaveBeenCalled();
			expect(s().pending[id]).toEqual(pending);
			expect(s().draft(key).text).toBe(c.text);
			expect(s().draft(key).speech?.fileId).toBe("earlier-result");
			expect(s().clipRuns[`voiceover|${key}`]?.error).toContain("previous voice request cannot be matched");
		} else {
			expect(start).toHaveBeenCalledTimes(1);
			expect(start.mock.calls[0]?.[0]).toMatchObject({ text: c.saved, voiceId: "own:vivian", model: PAID_QWEN_TTS, maxUsd: 0 });
		}
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		fetch.mockRestore(); read.mockRestore(); start.mockRestore(); useFal.setState({ status: prior }); s().setRun("voiceover", undefined, key); s().removePending(id);
	}
});

test("accepted receipt saves the actual submitted text and language, not edits made while accepting it", async () => {
	const { voiceover } = await import("../actions");
	const { studioApi } = await import("../api");
	const { useStudioStore } = await import("../studio-store");
	const { useFal } = await import("@/fal/client");
	const prior = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: { backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null, choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent, kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent } } });
	const projectId = "synthetic-receipt-capture", clipId = "fixture-capture", key = `${projectId}|${clipId}`;
	const editor = { media: { getAssets: () => [] }, scenes: { getActiveSceneOrNull: () => null }, project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) } } as unknown as EditorCore;
	const s = useStudioStore.getState;
	s().patch(key, { text: "Approved original", voice: "own:vivian" });
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No network"); }) as unknown as typeof globalThis.fetch);
	const started = { id: "synthetic-accepted", status: "running" as const, kind: "voiceover", cost: 0, startedAt: 1, stages: [] };
	const start = spyOn(studioApi, "startVoiceover").mockImplementation(async () => {
		s().patch(key, { text: "New edit during acceptance" });
		return started;
	});
	const read = spyOn(studioApi, "job").mockResolvedValue({ ...started, status: "cancelled" });
	let capture: PendingJob | undefined;
	const originalAddPending = s().addPending;
	const saved = spyOn(s(), "addPending").mockImplementation(job => { capture = job; });
	try {
		await voiceover(editor, projectId, undefined, { clipId, chain: true, modelId: PAID_QWEN_TTS, voiceId: "own:vivian", maxUsd: 0 });
		expect(start.mock.calls[0]?.[0]).toMatchObject({ text: "Approved original", model: PAID_QWEN_TTS, maxUsd: 0 });
		expect(capture?.meta).toMatchObject({ voiceText: "Approved original", voiceLanguage: null, voiceId: "own:vivian", modelId: PAID_QWEN_TTS, voiceMaxUsd: 0 });
		expect((capture?.meta.draft as { text: string }).text).toBe("New edit during acceptance");
		expect(fetch).not.toHaveBeenCalled();
	} finally { start.mockRestore(); read.mockRestore(); saved.mockRestore();
		// Zustand copies methods into new state objects while running; restore the live reference too.
		useStudioStore.setState({ addPending: originalAddPending });
		fetch.mockRestore(); useFal.setState({ status: prior }); s().setRun("voiceover", undefined, key); }
});
