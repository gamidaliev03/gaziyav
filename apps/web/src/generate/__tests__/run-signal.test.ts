import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import * as spend from "@/cloud/spend";
import { EditorCore } from "@/core";
import { FAL_DEFAULTS } from "@/fal/models";
import type { MediaAsset } from "@/media/types";
import * as api from "@/studio/client/api";
import * as bridge from "@/studio/client/editor-bridge";
import { generate, useGenerateStore } from "../run";

let projectId = "signal-A";
let sequence = 0;
let saved: ReturnType<typeof useGenerateStore.getState>;
const body = { model: FAL_DEFAULTS.tts, text: "Signal boundary.", speaker: "Ryan", lang: "en" };
const asset = { id: "signal-voice", name: "voice.m4a", type: "audio", file: new File(["voice"], "voice.m4a", { type: "audio/mp4" }) } as MediaAsset;
const response = (id: string) => new Response(JSON.stringify({ id }), { status: 200, headers: { "Content-Type": "application/json" } });
const done = (id: string) => ({ id, status: "done", result: { fileId: id + "-result", name: "voice.m4a" }, stages: [] });

beforeEach(() => {
  projectId = "signal-A";
  saved = useGenerateStore.getState();
  useGenerateStore.setState({ running: {}, results: [] });
  spyOn(EditorCore, "getInstance").mockReturnValue({ project: { getActiveOrNull: () => ({ metadata: { id: projectId } }) }, media: { getAssets: () => [] } } as unknown as EditorCore);
  spyOn(api.studioApi, "quoteGenerateVoice").mockResolvedValue({ usd: 0.02, estimated: false, account: "signal-account" });
  spyOn(spend, "approveSpend").mockImplementation(async (_what, usd) => ({ usd } as never));
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => response("signal-job-" + ++sequence), { preconnect: fetch.preconnect }));
  spyOn(api.studioApi, "cancel").mockResolvedValue({ cancelled: true });
  spyOn(api, "followJob").mockImplementation(async (id) => done(id) as never);
  spyOn(api.studioApi, "fetchFile").mockResolvedValue(asset.file);
  spyOn(bridge, "importToMedia").mockResolvedValue(asset);
  spyOn(toast, "error").mockImplementation(() => "ignored");
});
afterEach(() => { mock.restore(); useGenerateStore.setState(saved); });

describe("Per-invocation voice cancellation", () => {
  test("already-aborted signal performs no quote, approval, or submission", async () => {
    const ctl = new AbortController();
    ctl.abort();
    expect(await generate("voice", body, { signal: ctl.signal })).toBe(false);
    expect(api.studioApi.quoteGenerateVoice).not.toHaveBeenCalled();
    expect(spend.approveSpend).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  for (const boundary of ["quote", "approval"] as const) test("abort during " + boundary + " stops before job submission", async () => {
    const ctl = new AbortController();
    const removed = spyOn(ctl.signal, "removeEventListener");
    if (boundary === "quote") (api.studioApi.quoteGenerateVoice as ReturnType<typeof mock>).mockImplementation(async () => { ctl.abort(); return { usd: 0.02, estimated: false, account: "signal-account" }; });
    else (spend.approveSpend as ReturnType<typeof mock>).mockImplementation(async (_what, usd) => { ctl.abort(); return { usd }; });
    expect(await generate("voice", body, { signal: ctl.signal })).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(api.studioApi.cancel).not.toHaveBeenCalled();
    expect(removed).toHaveBeenCalledTimes(1);
    expect(useGenerateStore.getState().running.voice).toBeUndefined();
    expect(toast.error).not.toHaveBeenCalled();
  });

  test("abort during acceptance cancels the exact late job once without importing", async () => {
    const ctl = new AbortController();
    spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => { ctl.abort(); return response("late-owned-job"); }, { preconnect: fetch.preconnect }));
    const received = mock();
    expect(await generate("voice", body, { signal: ctl.signal, toMedia: received })).toBe(false);
    expect(api.studioApi.cancel).toHaveBeenCalledTimes(1);
    expect(api.studioApi.cancel).toHaveBeenCalledWith("late-owned-job");
    expect(api.followJob).toHaveBeenCalledTimes(1);
    expect(bridge.importToMedia).not.toHaveBeenCalled();
    expect(received).not.toHaveBeenCalled();
  });

  test("repeated cancellation while polling is idempotent and prevents late success", async () => {
    const ctl = new AbortController();
    (api.followJob as ReturnType<typeof mock>).mockImplementation(async (id, update) => {
      const cancel = useGenerateStore.getState().running.voice?.cancel;
      ctl.abort();
      cancel?.();
      cancel?.();
      update({ id, status: "running", stages: [] });
      return done(id);
    });
    expect(await generate("voice", body, { signal: ctl.signal })).toBe(false);
    expect(api.studioApi.cancel).toHaveBeenCalledTimes(1);
    expect(bridge.importToMedia).not.toHaveBeenCalled();
    expect(useGenerateStore.getState().results).toHaveLength(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  test("completed run removes its listener so aborting it cannot cancel a newer run", async () => {
    const first = new AbortController();
    const firstRemoved = spyOn(first.signal, "removeEventListener");
    expect(await generate("voice", body, { signal: first.signal })).toBe(true);
    expect(firstRemoved).toHaveBeenCalledTimes(1);
    const received = mock();
    (api.followJob as ReturnType<typeof mock>).mockImplementation(async (id, update) => {
      first.abort();
      update({ id, status: "running", stages: [] });
      return done(id);
    });
    expect(await generate("voice", { ...body, text: "A different take." }, { signal: new AbortController().signal, toMedia: received })).toBe(true);
    expect(api.studioApi.cancel).not.toHaveBeenCalled();
    expect(received).toHaveBeenCalledWith(asset);
  });

  test("a pending import keeps project A and cannot report success after cancellation", async () => {
    const ctl = new AbortController();
    const received = mock();
    (bridge.importToMedia as ReturnType<typeof mock>).mockImplementation(async (_editor, _file, destination) => {
      expect(destination).toBe("signal-A");
      projectId = "signal-B";
      ctl.abort();
      return asset;
    });
    expect(await generate("voice", body, { signal: ctl.signal, toMedia: received })).toBe(false);
    expect(received).not.toHaveBeenCalled();
    expect(useGenerateStore.getState().results[0].projectId).toBe("signal-A");
    expect(toast.error).not.toHaveBeenCalled();
  });

  test("legacy accepted voice may finish in its captured project without a cross-project callback", async () => {
    const received = mock();
    (api.followJob as ReturnType<typeof mock>).mockImplementation(async (id) => { projectId = "signal-B"; return done(id); });
    expect(await generate("voice", body, { toMedia: received })).toBe(true);
    expect((bridge.importToMedia as ReturnType<typeof mock>).mock.calls[0][2]).toBe("signal-A");
    expect(received).not.toHaveBeenCalled();
    expect(api.studioApi.cancel).not.toHaveBeenCalled();
  });
});
