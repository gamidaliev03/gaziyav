import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as assist from "@/assist/scenes";
import * as spend from "@/cloud/spend";
import { EditorCore } from "@/core";
import { FAL_DEFAULTS } from "@/fal/models";
import * as generation from "@/generate/run";
import type { MediaAsset } from "@/media/types";
import * as transcribe from "@/transcribe/client";
import * as api from "../api";
import * as bridge from "../editor-bridge";
import { lipsyncMediaClip, quoteMediaLipsync, translateMediaClip } from "../media-tools";
import { useStudioStore } from "../studio-store";

const source = { id: "peer-source", name: "source.mp4", type: "video", duration: 12, file: new File(["source"], "source.mp4", { type: "video/mp4" }) } as MediaAsset;
const voice = { id: "peer-voice", name: "voice.m4a", type: "audio", duration: 2, file: new File(["voice"], "voice.m4a", { type: "audio/mp4" }) } as MediaAsset;
const result = { id: "peer-result", name: "result.mp4", type: "video", duration: 3, file: new File(["result"], "result.mp4", { type: "video/mp4" }) } as MediaAsset;
const options = { text: "A short line.", speaker: "Ryan", lang: "en", modelId: FAL_DEFAULTS.lipsync, voiceModelId: FAL_DEFAULTS.tts };
let projectId: string;
let savedStudio: ReturnType<typeof useStudioStore.getState>;
let savedGeneration: ReturnType<typeof generation.useGenerateStore.getState>;
const stubVoice = () => spyOn(generation, "generate").mockImplementation(async (_kind, _body, o) => { o?.toMedia?.(voice); return true; });

beforeEach(() => {
  projectId = "peer-A";
  savedStudio = useStudioStore.getState();
  savedGeneration = generation.useGenerateStore.getState();
  generation.useGenerateStore.setState({ running: {}, results: [] });
  spyOn(EditorCore, "getInstance").mockReturnValue({ project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) }, media: { getAssets: () => [] } } as unknown as EditorCore);
  spyOn(api, "uploadOnce").mockImplementation(async (key) => ({ fileId: key, duration: key.startsWith("voice") ? 2 : 12, hasAudio: true, hasVideo: !key.startsWith("voice") }));
  spyOn(api.studioApi, "preflight").mockResolvedValue({ checks: [], seconds: 3, typical: "", usd: 0.3, lipsyncAccount: "peer-account", connection: { backend: "modal", account: "peer-account" } } as never);
  spyOn(api.studioApi, "quoteGenerateVoice").mockResolvedValue({ usd: 0.02, estimated: false, account: "peer-account" });
  spyOn(spend, "approveSpend").mockImplementation(async (_what, usd) => ({ usd } as never));
  spyOn(api.studioApi, "startLipsync").mockResolvedValue({ id: "peer-job" } as never);
  spyOn(api.studioApi, "cancel").mockResolvedValue({ cancelled: true });
  spyOn(api, "followJob").mockResolvedValue({ id: "peer-job", status: "done", result: { fileId: "peer-rendered", name: "voice.m4a" }, stages: [] } as never);
  spyOn(api.studioApi, "fetchFile").mockResolvedValue(result.file);
  spyOn(bridge, "importToMedia").mockResolvedValue(result);
});
afterEach(() => {
  mock.restore();
  useStudioStore.setState(savedStudio);
  generation.useGenerateStore.setState(savedGeneration);
});

describe("Dept09 independent translator boundary review", () => {
  test("server upload duration, fit, account, and connection reach the same start request", async () => {
    stubVoice();
    (api.uploadOnce as ReturnType<typeof mock>).mockImplementation(async (key) => ({ fileId: key, duration: key.startsWith("voice") ? 2 : 6.25, hasAudio: true, hasVideo: !key.startsWith("voice") }));
    await lipsyncMediaClip(source, { ...options, fit: "speed" }, () => {});
    expect((api.studioApi.preflight as ReturnType<typeof mock>).mock.calls[0][0]).toMatchObject({ model: options.modelId, fit: "speed", estimate: { length: 6.25 } });
    expect((api.studioApi.startLipsync as ReturnType<typeof mock>).mock.calls[0][0]).toMatchObject({ model: options.modelId, fit: "speed", video: { length: 6.25 }, maxUsd: 0.3, expectedAccount: "peer-account", expectedConnection: { backend: "modal", account: "peer-account" } });
  });

  test("cached voice consumes zero voice ceiling and does not inflate combined approval", async () => {
    stubVoice();
    (api.studioApi.quoteGenerateVoice as ReturnType<typeof mock>).mockResolvedValue({ usd: 0.02, estimated: false, account: "peer-account", cached: true });
    await lipsyncMediaClip(source, options, () => {});
    expect((spend.approveSpend as ReturnType<typeof mock>).mock.calls[0][1]).toBe(0.3);
    expect((generation.generate as ReturnType<typeof mock>).mock.calls[0][1]).toMatchObject({ maxUsd: 0, expectedAccount: "peer-account" });
  });

  for (const price of [NaN, Infinity, -1]) test("unverifiable voice price " + price + " refuses a start", async () => {
    stubVoice();
    (api.studioApi.quoteGenerateVoice as ReturnType<typeof mock>).mockResolvedValue({ usd: price, estimated: false, account: "peer-account" });
    await expect(lipsyncMediaClip(source, options, () => {})).rejects.toThrow("Could not verify the voice price");
    expect(spend.approveSpend).not.toHaveBeenCalled();
    expect(generation.generate).not.toHaveBeenCalled();
  });

  test("unavailable server lipsync quote refuses approval", async () => {
    (api.studioApi.preflight as ReturnType<typeof mock>).mockResolvedValue({ usd: 0.3, lipsyncAccount: "peer-account", quoteUnavailable: true });
    await expect(quoteMediaLipsync({ ...options, length: 12, fit: "loop" })).rejects.toThrow("Could not verify the lipsync price");
    expect(spend.approveSpend).not.toHaveBeenCalled();
  });

  test("cancel during combined approval cannot create the voice", async () => {
    stubVoice();
    const ctl = new AbortController();
    (spend.approveSpend as ReturnType<typeof mock>).mockImplementation(async (_what, usd) => { ctl.abort(); return { usd }; });
    await expect(lipsyncMediaClip(source, { ...options, signal: ctl.signal }, () => {})).rejects.toMatchObject({ name: "AbortError" });
    expect(generation.generate).not.toHaveBeenCalled();
    expect(api.studioApi.startLipsync).not.toHaveBeenCalled();
  });

  test("cancel while uploading completed voice cannot start lipsync", async () => {
    stubVoice();
    const ctl = new AbortController();
    (api.uploadOnce as ReturnType<typeof mock>).mockImplementation(async (key) => {
      if (key.startsWith("voice")) ctl.abort();
      return { fileId: key, duration: key.startsWith("voice") ? 2 : 12, hasAudio: true, hasVideo: !key.startsWith("voice") };
    });
    await expect(lipsyncMediaClip(source, { ...options, signal: ctl.signal }, () => {})).rejects.toMatchObject({ name: "AbortError" });
    expect(api.studioApi.startLipsync).not.toHaveBeenCalled();
  });

  test("late accepted job is cancelled once despite abort and follow-up rejection", async () => {
    stubVoice();
    const ctl = new AbortController();
    (api.studioApi.startLipsync as ReturnType<typeof mock>).mockImplementation(async () => { ctl.abort(); return { id: "peer-job" }; });
    await expect(lipsyncMediaClip(source, { ...options, signal: ctl.signal }, () => {})).rejects.toMatchObject({ name: "AbortError" });
    expect(api.studioApi.cancel).toHaveBeenCalledTimes(1);
    expect(api.followJob).not.toHaveBeenCalled();
    expect(bridge.importToMedia).not.toHaveBeenCalled();
  });

  test("project switch during quote blocks approval even without a caller signal", async () => {
    stubVoice();
    (api.studioApi.preflight as ReturnType<typeof mock>).mockImplementation(async () => { projectId = "peer-B"; return { usd: 0.3, lipsyncAccount: "peer-account" }; });
    await expect(lipsyncMediaClip(source, options, () => {})).rejects.toMatchObject({ name: "AbortError" });
    expect(spend.approveSpend).not.toHaveBeenCalled();
    expect(api.studioApi.startLipsync).not.toHaveBeenCalled();
  });

  test("voice-only Cancel before price resolves must not start a paid voice job", async () => {
    const ctl = new AbortController();
    spyOn(transcribe, "transcribeWords").mockResolvedValue({ words: [{ text: "Hello", start: 0, end: 1 }], language: "en" } as never);
    spyOn(assist, "assistPost").mockResolvedValue({ text: "Hola", language: "es" });
    (api.studioApi.quoteGenerateVoice as ReturnType<typeof mock>).mockImplementation(async () => {
      ctl.abort();
      return { usd: 0.02, estimated: false, account: "peer-account" };
    });
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: "paid-voice-job" }), { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(translateMediaClip(source, { language: "es", speaker: "Ryan", lips: false, voiceModelId: FAL_DEFAULTS.tts, signal: ctl.signal }, () => {})).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes("jobs/generate-voice"))).toHaveLength(0);
    expect(bridge.importToMedia).not.toHaveBeenCalled();
  });
});
