import { beforeAll, expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(installOpenCutWasm);

test("the local voice changer offers saved recordings from both TTS platforms", async () => {
	const { VoiceChanger } = await import("../components/ai-tools");
	const voices = await import("@/generate/components/my-voices");
	const picker = await import("@/generate/components/voice-picker");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTimeFromSeconds } = await import("@/wasm");
	const recordings = [
		{ id: "local:a", name: "Modal sample", platform: "own" as const, seconds: 10, createdAt: 1 },
		{ id: "local:b", name: "WaveSpeed sample", platform: "wavespeed-qwen" as const, seconds: 10, createdAt: 2 },
	];
	const unfiltered = spyOn(voices, "useAllSavedVoices").mockReturnValue(recordings);
	const tts = spyOn(voices, "useSavedVoices").mockReturnValue([recordings[0]]);
	const list = spyOn(picker, "VoicePicker").mockImplementation(({ cards }) => <span>{cards.map(c => c.id).join(",")}</span>);
	try {
		const element = buildElementFromMedia({ mediaId: "source", mediaType: "audio", name: "Speech", duration: mediaTimeFromSeconds({ seconds: 2 }), startTime: mediaTimeFromSeconds({ seconds: 0 }) });
		const html = renderToStaticMarkup(<VoiceChanger element={{ ...element, id: "clip" }} trackId="audio" />);
		expect(html).toContain("my:local:a");
		expect(html).toContain("my:local:b");
		expect(html).toContain("robot");
	} finally {
		list.mockRestore();
		tts.mockRestore();
		unfiltered.mockRestore();
	}
});
