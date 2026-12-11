import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import { FAL_DEFAULTS } from "@/fal/models";
import * as spend from "@/cloud/spend";
import * as generation from "@/generate/run";
import type { MediaAsset } from "@/media/types";
import * as api from "../api";
import * as bridge from "../editor-bridge";
import { lipsyncMediaClip, quoteMediaLipsync } from "../media-tools";
import { useStudioStore } from "../studio-store";

const source = { id: "source", name: "source.mp4", type: "video", duration: 12, file: new File(["source"], "source.mp4", { type: "video/mp4" }) } as MediaAsset;
const voice = { id: "voice", name: "voice.wav", type: "audio", duration: 2.5, file: new File(["voice"], "voice.wav", { type: "audio/wav" }) } as MediaAsset;
const result = { id: "result", name: "result.mp4", type: "video", duration: 3, file: new File(["result"], "result.mp4", { type: "video/mp4" }) } as MediaAsset;
let projectId = "A";
const options = { text: "A short translated line.", speaker: "Ryan", lang: "en", modelId: FAL_DEFAULTS.lipsync, voiceModelId: FAL_DEFAULTS.tts };
let savedStudio: ReturnType<typeof useStudioStore.getState>;

beforeEach(() => {
	projectId = "A";
	savedStudio = useStudioStore.getState();
	spyOn(EditorCore, "getInstance").mockReturnValue({ project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) } } as unknown as EditorCore);
	spyOn(api, "uploadOnce").mockImplementation(async (key) => ({ fileId: key, duration: key.startsWith("voice") ? 2.5 : 12, hasAudio: true, hasVideo: !key.startsWith("voice") }));
	spyOn(api.studioApi, "preflight").mockResolvedValue({ checks: [], seconds: 3, typical: "", usd: 0.3, lipsyncAccount: "account", connection: { backend: "modal", account: "account" } } as never);
	spyOn(api.studioApi, "quoteGenerateVoice").mockResolvedValue({ usd: 0.02, estimated: false, account: "account" });
	spyOn(spend, "approveSpend").mockImplementation(async (_what, usd) => ({ usd } as never));
	spyOn(generation, "generate").mockImplementation(async (_kind, _body, o) => { o?.toMedia?.(voice); return true; });
	spyOn(api.studioApi, "startLipsync").mockResolvedValue({ id: "job" } as never);
	spyOn(api.studioApi, "cancel").mockResolvedValue({ cancelled: true });
	spyOn(api, "followJob").mockResolvedValue({ id: "job", status: "done", result: { fileId: "rendered" }, stages: [] } as never);
	spyOn(api.studioApi, "fetchFile").mockResolvedValue(result.file);
	spyOn(bridge, "importToMedia").mockResolvedValue(result);
});
afterEach(() => { mock.restore(); useStudioStore.setState(savedStudio); });

describe("Media-only translator request ownership and quote contracts", () => {
	for (const fit of ["loop", "pad"] as const) {
		test(`one scoped approval, explicit models and consistent ${fit} quote/request`, async () => {
			useStudioStore.setState({ pins: { A: "timeline" }, drafts: { "A|timeline": { model: "unrelated" } } } as never);
			const before = JSON.stringify(useStudioStore.getState().drafts);
			expect(await lipsyncMediaClip(source, { ...options, fit }, () => {})).toBe(result);
			expect(api.studioApi.preflight).toHaveBeenCalledTimes(1);
			const preflight = (api.studioApi.preflight as ReturnType<typeof mock>).mock.calls[0][0];
			expect(preflight).toMatchObject({ model: options.modelId, fit, estimate: { length: 12 } });
			expect(preflight.estimate.seconds).toBeLessThan(12);
			expect(spend.approveSpend).toHaveBeenCalledTimes(1);
			expect((spend.approveSpend as ReturnType<typeof mock>).mock.calls[0][1]).toBeCloseTo(0.32);
			expect((spend.approveSpend as ReturnType<typeof mock>).mock.calls[0][4]).toMatchObject({ scope: { backend: "modal", account: "account" } });
			expect((generation.generate as ReturnType<typeof mock>).mock.calls[0][1]).toMatchObject({ model: options.voiceModelId, maxUsd: 0.02, expectedAccount: "account" });
			expect((api.studioApi.startLipsync as ReturnType<typeof mock>).mock.calls[0][0]).toMatchObject({ model: options.modelId, fit, video: { start: 0, length: 12 }, maxUsd: 0.3, expectedAccount: "account" });
			expect(JSON.stringify(useStudioStore.getState().drafts)).toBe(before);
		});
	}
	test("an unverified lipsync account never receives spend approval or a generation", async () => {
		(api.studioApi.preflight as ReturnType<typeof mock>).mockResolvedValue({ checks: [], seconds: 3, typical: "", usd: 0.3, lipsyncAccount: "other-account" });
		await expect(lipsyncMediaClip(source, options, () => {})).rejects.toThrow("Could not verify the lipsync price");
		expect(spend.approveSpend).not.toHaveBeenCalled();
		expect(generation.generate).not.toHaveBeenCalled();
	});
	test("caller budget cannot silently expand to a larger server quote", async () => {
		await expect(lipsyncMediaClip(source, { ...options, maxUsd: 0.01 }, () => {})).rejects.toThrow("Could not verify");
		expect(spend.approveSpend).not.toHaveBeenCalled();
	});
	test("quote cancellation after awaited server response is terminal", async () => {
		const ctl = new AbortController();
		(api.studioApi.quoteGenerateVoice as ReturnType<typeof mock>).mockImplementation(async () => { ctl.abort(); return { usd: 0.02, estimated: false, account: "account" }; });
		await expect(quoteMediaLipsync({ ...options, modelId: options.modelId, voiceModelId: options.voiceModelId, length: 12, fit: "loop", signal: ctl.signal })).rejects.toMatchObject({ name: "AbortError" });
	});
	for (const boundary of ["upload", "voice", "job", "poll", "fetch"] as const) {
		test(`abort after ${boundary} prevents later import`, async () => {
			const ctl = new AbortController();
			if (boundary === "upload") (api.uploadOnce as ReturnType<typeof mock>).mockImplementation(async () => { ctl.abort(); return { fileId: "video", duration: 12, hasAudio: true, hasVideo: true }; });
			if (boundary === "voice") (generation.generate as ReturnType<typeof mock>).mockImplementation(async (_kind, _body, o) => { o.toMedia(voice); ctl.abort(); return true; });
			if (boundary === "job") (api.studioApi.startLipsync as ReturnType<typeof mock>).mockImplementation(async () => { ctl.abort(); return { id: "job" }; });
			if (boundary === "poll") (api.followJob as ReturnType<typeof mock>).mockImplementation(async () => { ctl.abort(); return { id: "job", status: "done", result: { fileId: "rendered" }, stages: [] }; });
			if (boundary === "fetch") (api.studioApi.fetchFile as ReturnType<typeof mock>).mockImplementation(async () => { ctl.abort(); return result.file; });
			await expect(lipsyncMediaClip(source, { ...options, signal: ctl.signal }, () => {})).rejects.toMatchObject({ name: "AbortError" });
			expect(bridge.importToMedia).not.toHaveBeenCalled();
			if (boundary === "upload" || boundary === "voice") expect(api.studioApi.startLipsync).not.toHaveBeenCalled();
			if (boundary === "job") expect(api.studioApi.cancel).toHaveBeenCalledWith("job");
		});
	}
	for (const boundary of ["job", "fetch"] as const) {
		test(`project changes while ${boundary} resolves cannot import into the new project`, async () => {
			if (boundary === "job") (api.studioApi.startLipsync as ReturnType<typeof mock>).mockImplementation(async () => { projectId = "B"; return { id: "job" }; });
			if (boundary === "fetch") (api.studioApi.fetchFile as ReturnType<typeof mock>).mockImplementation(async () => { projectId = "B"; return result.file; });
			await expect(lipsyncMediaClip(source, options, () => {})).rejects.toMatchObject({ name: "AbortError" });
			expect(bridge.importToMedia).not.toHaveBeenCalled();
			expect(api.studioApi.cancel).toHaveBeenCalledTimes(1);
		});
	}
	test("a project change during an already-started import keeps its captured destination and refuses success", async () => {
		(bridge.importToMedia as ReturnType<typeof mock>).mockImplementation(async (_editor, _file, destination) => {
			expect(destination).toBe("A");
			projectId = "B";
			return result;
		});
		await expect(lipsyncMediaClip(source, options, () => {})).rejects.toMatchObject({ name: "AbortError" });
		expect(bridge.importToMedia).toHaveBeenCalledTimes(1);
		expect((bridge.importToMedia as ReturnType<typeof mock>).mock.calls[0][2]).toBe("A");
	});
	test("switching project while the voice resolves cannot submit the lipsync", async () => {
		(generation.generate as ReturnType<typeof mock>).mockImplementation(async (_kind, _body, o) => { o.toMedia(voice); projectId = "B"; return true; });
		await expect(lipsyncMediaClip(source, options, () => {})).rejects.toMatchObject({ name: "AbortError" });
		expect(api.studioApi.startLipsync).not.toHaveBeenCalled();
		expect(bridge.importToMedia).not.toHaveBeenCalled();
	});
});
