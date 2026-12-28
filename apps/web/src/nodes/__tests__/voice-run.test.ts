import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { FAL_DEFAULTS } from "@/fal/models";
import { MODAL_TTS } from "@/modal/models";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";
import { makeNode } from "../model";

let voiceRunner: typeof import("../run/voice").voiceRunner;
let studioApi: typeof import("@/studio/client/api").studioApi;
let useFal: typeof import("@/fal/client").useFal;

beforeAll(async () => {
	await installOpenCutWasm();
	({ voiceRunner } = await import("../run/voice"));
	({ studioApi } = await import("@/studio/client/api"));
	({ useFal } = await import("@/fal/client"));
});

test("a WaveSpeed voice node quotes and sends its selected model and uses Auto for an unsupported saved language", async () => {
	const previous = useFal.getState().status;
	const spent = { total: 0, byTask: {} };
	useFal.setState({ status: {
		backend: "wavespeed", key: true, wavespeed: true, modal: true, hint: null,
		choices: { ...FAL_DEFAULTS, tts: PAID_QWEN_TTS }, models: [], spent,
		kie: { key: false, hint: null, spent }, argo: { key: false, hint: null, spent },
	} });
	const quote = spyOn(studioApi, "quoteGenerateVoice").mockResolvedValue({ usd: 0.01, estimated: false, cached: false, account: "test-account" });
	// Only the local route is observed. Every attempted request stops here, before inference.
	const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "QA stops before inference" }, { status: 422 }));
	const node = makeNode("voice", { x: 0, y: 0 }, {
		params: { text: "Local test", model: PAID_QWEN_TTS, voice: "own:vivian", lang: "Cantonese", style: "calm" },
	});
	const request = { text: "Local test", model: PAID_QWEN_TTS, speaker: "own:vivian", lang: "auto", style: "calm" };
	const ctl = { projectId: "qa-project", sig: "qa", signal: new AbortController().signal, onStage() {}, budgetUsd: 0.01, budgetAccount: "test-account", quotedVoiceModelId: PAID_QWEN_TTS };
	try {
		expect(await voiceRunner.price(node, {})).toMatchObject({ usd: 0.01, voiceModelId: PAID_QWEN_TTS, account: "test-account" });
		expect(quote).toHaveBeenCalledWith({ ...request, newTake: false });
		await expect(voiceRunner.run(node, {}, ctl)).rejects.toThrow("QA stops before inference");
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0]?.[0]).toBe("/api/studio/jobs/generate-voice");
		expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ ...request, maxUsd: 0.01, expectedAccount: "test-account" });
		fetch.mockClear();

		const inherited = { ...node, params: { ...node.params, model: undefined } };
		useFal.setState(({ status }) => ({ status: status && { ...status, backend: "modal", choices: { ...FAL_DEFAULTS, tts: MODAL_TTS } } }));
		quote.mockClear();
		expect((await voiceRunner.price(inherited, {})).blocking).toContain("The voice model changed");
		expect(quote).not.toHaveBeenCalled();
		await expect(voiceRunner.run(inherited, {}, ctl)).rejects.toThrow("The voice model changed");
		expect(fetch).not.toHaveBeenCalled();
		// An explicit compatible node pick still works even if an old Settings file mentions a retired provider.
		expect(await voiceRunner.price(node, {})).toMatchObject({ usd: 0.01, voiceModelId: PAID_QWEN_TTS });
		expect(quote).toHaveBeenCalledTimes(1);
	} finally {
		quote.mockRestore();
		fetch.mockRestore();
		useFal.setState({ status: previous });
	}
});
