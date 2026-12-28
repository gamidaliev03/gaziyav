import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { MODAL_TTS } from "@/modal/models";
import { falModel } from "@/fal/models";
import { useStudioStore } from "@/studio/client/studio-store";
import { chooseVoice, findVoice, speaks, voiceChoices, voiceListing, speechToSpeechVoices, langOf } from "../voice-choice";

const QWEN = falModel(MODAL_TTS)!;

let previousServer: ReturnType<typeof useStudioStore.getState>["server"];
beforeAll(() => {
	previousServer = useStudioStore.getState().server;
	useStudioStore.setState({
		server: {
			voices: [
				{ id: "local:q1", name: "Мой голос", createdAt: 1, seconds: 12, platform: "qwen" },
				{ id: "local:m1", name: "Диктор", createdAt: 2, seconds: 14, platform: "minimax" },
			],
		} as never,
	});
});

afterAll(() => {
	useStudioStore.setState({ server: previousServer });
});

describe("the connector's voices on Modal", () => {
	test("speech-to-speech lists saved reference IDs from every provider and filters by name", async () => {
		const both = await speechToSpeechVoices("");
		expect(both).toContain("my:local:q1");
		expect(both).toContain("my:local:m1");
		expect(both).not.toContain("own:ryan");
		const match = await speechToSpeechVoices("диктор");
		expect(match).toContain("my:local:m1");
		expect(match).not.toContain("my:local:q1");
		expect(await speechToSpeechVoices("missing voice")).toContain("No saved voice matches");
	});

	test("the list contains only Qwen voices and compatible saved samples", () => {
		const ids = voiceChoices(QWEN).map((voice) => voice.id);
		expect(ids).toContain("own:ryan");
		expect(ids).toContain("local:q1");
		expect(ids.some((id) => id.startsWith("trend:"))).toBe(false);
		expect(ids.some((id) => /^(mm|el|svc|fal-el):/.test(id) || id === "local:m1")).toBe(false);
		expect(voiceChoices({ id: "kie/any" })).toEqual([]);
	});

	test("a voice is found by its card id, speaker name or saved name", () => {
		expect(findVoice(voiceChoices(QWEN), "ryan")?.id).toBe("own:ryan");
		expect(findVoice(voiceChoices(QWEN), "Мой голос")?.id).toBe("local:q1");
		expect(findVoice(voiceChoices(QWEN), "Диктор")).toBeUndefined();
	});

	test("no speaker uses the first ready voice; a saved compatible sample is accepted", () => {
		expect(chooseVoice("", QWEN)).toMatchObject({ choice: { id: "own:ryan" } });
		expect(chooseVoice("clone", QWEN)).toMatchObject({ choice: { id: "own:ryan" } });
		expect(chooseVoice("Мой голос", QWEN)).toMatchObject({ choice: { id: "local:q1", kind: "mine" } });
	});

	test("an unknown or incompatible voice is refused without a silent default or a paid fallback", () => {
		const unknown = chooseVoice("svc-something", QWEN) as { error: string };
		expect(unknown.error).toContain("Qwen3 TTS has no voice");
		expect(unknown.error).toContain("Nearest:");
		const retired = chooseVoice("mm:Calm_Woman", QWEN) as { error: string };
		expect(retired.error).toContain("Qwen3 TTS has no voice");
		expect(retired.error).not.toContain("model:\"undefined\"");
		const other = chooseVoice("Диктор", QWEN) as { error: string };
		expect(other.error).toContain("Qwen3 TTS has no voice «Диктор»");
		expect(other.error).not.toContain("model:\"");
	});

	test("Qwen languages are enforced and Turkish is reported honestly", () => {
		const turkish = langOf("tr");
		expect(turkish?.en).toBe("Turkish");
		if (turkish) expect(speaks(turkish, QWEN)).toBe(false);
	});

	test("the listing names the model, its voices and no retired provider", async () => {
		const listing = await voiceListing("", QWEN, []);
		expect(listing).toContain("Qwen3 TTS");
		expect(listing).toContain("own:ryan");
		expect(listing).not.toMatch(/\bmm:|\bel:|svc:|fal-el:|fal\.ai|WaveSpeed|Vast\.ai/);
		expect(await voiceListing("turkish", QWEN, [])).toContain("Qwen3 TTS has no Turkish language");
	});
});
