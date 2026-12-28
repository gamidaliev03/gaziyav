import { describe, expect, test } from "bun:test";
import { MODAL_TTS } from "@/modal/models";
import { PAID_QWEN_TTS } from "@/wavespeed/paid-speech";
import { makeNode, migrateNodeParams, validateBoards } from "../model";
import { nodeLipModel, nodeLipModels, nodeVoiceId, nodeVoiceModel } from "../params";
import { generationFilePorts, generationInput, generationTextProblem, imageReferenceProblem, modelInMode } from "../generation";

describe("Modal node migration", () => {
	test("legacy service is discarded without touching a valid model or the other settings", () => {
		expect(migrateNodeParams("voice", { service: "kie", model: MODAL_TTS, voice: "ryan", lang: "en" })).toEqual({ model: MODAL_TTS, voice: "ryan", lang: "en" });
		expect(migrateNodeParams("picture", { service: "own", model: "own/h3-image-quick", prompt: "cat" })).toEqual({ model: "modal/h3-image-quick", prompt: "cat" });
		expect(migrateNodeParams("video", { service: "wavespeed", model: "saved/unknown", fields: { duration: 5 } })).toEqual({ model: "saved/unknown", fields: { duration: 5 } });
	});

	test("saved boards run the same migration", () => {
		const board = {
			id: "b",
			name: "Board",
			nodes: [{ id: "v", kind: "voice", x: 0, y: 0, params: { service: "own", model: "own/qwen3-tts", text: "Hello" } }],
			edges: [],
			view: { x: 0, y: 0, zoom: 1 },
		};
		const doc = validateBoards({ v: 1, shown: "b", list: [board] });
		expect(doc?.list[0].nodes[0].params).toEqual({ model: MODAL_TTS, text: "Hello" });
	});

	test("valid voice and lipsync models stay selected; unknown ones are explicit errors", () => {
		// Old files retain their original model id (migration above); the removed backend must not run or silently change.
		expect(() => nodeVoiceModel({ service: "kie", model: MODAL_TTS })).toThrow("not available on the selected generation service");
		expect(nodeVoiceModel({ model: PAID_QWEN_TTS }).id).toBe(PAID_QWEN_TTS);
		const lipsync = nodeLipModels()[0];
		expect(lipsync).toBeDefined();
		expect(nodeLipModel({ service: "own", model: lipsync.id }).id).toBe(lipsync.id);
		expect(() => nodeVoiceModel({ model: "kie/old-voice" })).toThrow("not available on the selected generation service");
		expect(() => nodeLipModel({ model: "own/old-lipsync" })).toThrow("not available on the selected generation service");
	});
});

describe("Modal generator inputs", () => {
	test("only the current schema's non-media fields are sent, with legacy values folded into it", () => {
		const node = makeNode("video", { x: 0, y: 0 }, {
			mode: "generate",
			params: {
				service: "kie",
				fields: { duration: 5, first_frame: " stale ", unknown: "drop" },
				aspect: "9:16",
				quality: "720p",
				generate_audio: false,
				negative_prompt: "not in this schema",
				seed: 7,
			},
		});
		expect(generationInput(node, "video", "modal/h3-video-quick/frames", "  A shot  ", "frames")).toEqual({
			kind: "video",
			model: "modal/h3-video-quick/frames",
			prompt: "A shot",
			mode: "frames",
			fields: { duration: 5, aspect: "9:16", resolution: "720p", audio: false, seed: 7 },
		});
	});

	test("text, image, frames and reference upload only their own connector types", () => {
		expect(generationFilePorts("video", "text")).toEqual([]);
		expect(generationFilePorts("video", "image")).toEqual(["start"]);
		expect(generationFilePorts("video", "frames")).toEqual(["start", "end"]);
		expect(generationFilePorts("video", "reference")).toEqual(["start", "refs", "clip", "sound"]);
		expect(generationFilePorts("image")).toEqual(["refs"]);
	});

	test("the project shape used for the node label is sent to the model", () => {
		const node = makeNode("video", { x: 0, y: 0 }, { mode: "generate" });
		const endpoint = "modal/h3-video-quick/text";
		expect(generationInput(node, "video", endpoint, "A shot", "text", false).fields?.aspect).toBe("16:9");
		expect(generationInput(node, "video", endpoint, "A shot", "text", true).fields?.aspect).toBe("9:16");
	});

	test("reject unsupported references and oversized prompts before uploading or starting", () => {
		expect(imageReferenceProblem("modal/h3-image-quick", 0)).toBeUndefined();
		expect(imageReferenceProblem("modal/h3-image-quick", 1)).toContain("does not take reference pictures");
		expect(generationTextProblem("🙂".repeat(4000), "image")).toBeUndefined();
		expect(generationTextProblem("🙂".repeat(4001), "image")).toBe("The prompt is too long for this model.");
	});

	test("a compatible model changes only its mode suffix", () => {
		const rows = [{ id: "modal/h3-video-quick/text" }, { id: "modal/h3-video-quick/image" }, { id: "modal/h3-video-quick/frames" }, { id: "modal/h3-video-ref/reference" }];
		expect(modelInMode("modal/h3-video-quick/text", "video", "image", rows)).toBe("modal/h3-video-quick/image");
		expect(modelInMode("modal/h3-video-quick/image", "video", "frames", rows)).toBe("modal/h3-video-quick/frames");
		expect(modelInMode("modal/h3-video-quick/text", "video", "reference", rows)).toBeUndefined();
		expect(modelInMode("modal/h3-video-ref/reference", "video", "reference", rows)).toBe("modal/h3-video-ref/reference");
	});
});

describe("Modal voice compatibility", () => {
	test("saved speaker names migrate and the picker and runner agree on absent voices", () => {
		expect(nodeVoiceId(MODAL_TTS, "own:ryan")).toBe("own:ryan");
		expect(nodeVoiceId(MODAL_TTS, "local:mine")).toBe("local:mine");
		expect(nodeVoiceId(MODAL_TTS, "serena")).toBe("own:serena");
		expect(nodeVoiceId(MODAL_TTS, "unknown-speaker")).toBe("own:ryan");
		expect(nodeVoiceId(MODAL_TTS, "local:mine", [{ id: "local:mine", platform: "wavespeed-qwen" }])).toBe("own:ryan");
	});
});
