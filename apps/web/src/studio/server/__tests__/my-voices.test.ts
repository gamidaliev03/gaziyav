import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// «My voices» live in Application Support/Gaziyav/Voices, not among the working files: those go after two days, and a
// voice cloned last week broke the next voice-over ("file not found").
const support = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-myvoices-"));
const saved = { STUDIO_SUPPORT_DIR: process.env.STUDIO_SUPPORT_DIR, STUDIO_DATA_DIR: process.env.STUDIO_DATA_DIR };
beforeAll(() => {
	process.env.STUDIO_SUPPORT_DIR = support;
	delete process.env.STUDIO_DATA_DIR;
});
afterAll(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	fs.rmSync(support, { recursive: true, force: true });
});

describe("My voices", () => {
	test("a cloned voice is kept with its sample and words, outlives the working files, renames and goes", async () => {
		const { loadVoices, myVoice, publicVoices, removeVoice, renameVoice, saveVoice, voicesDir } = await import("../my-voices");
		const { newFile } = await import("../files");
		// The sample as the clone job leaves it: a working file.
		const work = newFile("sample.wav");
		fs.writeFileSync(work.path, Buffer.alloc(48_000, 1));
		const voice = saveVoice(work.path, "Привет, это мой голос для озвучки.", "  Иван  ", 14.2);
		expect(voice.id).toMatch(/^local:[0-9a-f]{12}$/);
		expect(voice.name).toBe("Иван");

		// The working files are cleared: the voice still speaks.
		fs.rmSync(path.dirname(work.path), { recursive: true, force: true });
		const mine = myVoice(voice.id);
		expect(mine?.path.startsWith(voicesDir())).toBe(true);
		expect(fs.statSync(mine!.path).size).toBe(48_000);
		expect(mine?.text).toBe("Привет, это мой голос для озвучки.");
		expect(mine?.name).toBe("Иван");

		// The page sees the voice, never a path or the words.
		const second = saveVoice(mine!.path, "Second voice.", "", 9);
		expect(second.name).toBe("My voice");
		expect(publicVoices().map((v) => v.id)).toEqual([second.id, voice.id]);
		expect(Object.keys(publicVoices()[0]).sort()).toEqual(["createdAt", "id", "name", "platform", "seconds"]);
		// a voice saved with no platform (before 22.11) is a Qwen voice; the 22.11 build's `family` is read as the platform
		expect(publicVoices()[0].platform).toBe("qwen");
		expect(myVoice(voice.id)?.platform).toBe("qwen");

		renameVoice(voice.id, "Голос Ивана");
		expect(loadVoices().find((v) => v.id === voice.id)?.name).toBe("Голос Ивана");

		removeVoice(voice.id);
		expect(myVoice(voice.id)).toBeNull();
		expect(fs.existsSync(mine!.path)).toBe(false);
		expect(publicVoices().map((v) => v.id)).toEqual([second.id]);

		// A voice whose sample was removed by hand isn't offered.
		fs.rmSync(path.join(voicesDir(), loadVoices()[0].file));
		expect(publicVoices()).toEqual([]);
		expect(myVoice(second.id)).toBeNull();
	});

	test("no voice model on this Mac (voices are made on fal); ready voices are recordings", async () => {
		const { MODELS } = await import("@/ondevice/manifest");
		expect(MODELS.map((m) => m.id)).not.toContain("voices");
		expect(MODELS.map((m) => m.id)).not.toContain("voice");
		// A ready voice is a recording the voice model speaks from (Resources/voices next to the helpers' bin).
		const { readyVoice } = await import("../ready-voices");
		const res = path.join(support, "Resources");
		fs.mkdirSync(path.join(res, "bin"), { recursive: true });
		fs.mkdirSync(path.join(res, "voices"));
		fs.writeFileSync(path.join(res, "voices", "voices.json"), JSON.stringify({ text: "Hi there!", speakers: ["ryan", "serena"] }));
		fs.writeFileSync(path.join(res, "voices", "serena-calm.m4a"), "m4a");
		const bin = process.env.STUDIO_BIN_DIR;
		process.env.STUDIO_BIN_DIR = path.join(res, "bin");
		try {
			expect(readyVoice("serena", "спокойно, мягко")).toEqual({ ref: path.join(res, "bin", "..", "voices", "serena-calm.m4a"), text: "Hi there!" });
			expect(readyVoice("serena", "news anchor")).toBeNull();
		} finally {
			if (bin === undefined) delete process.env.STUDIO_BIN_DIR;
			else process.env.STUDIO_BIN_DIR = bin;
		}
	});
});

describe("VoiceDesign in the Lipsync voice-over", () => {
	test("uses the preset's full instruction and never overrides a trend's own style", async () => {
		const { voiceInstruction } = await import("../voiceover");
		const designed = voiceInstruction({ voiceId: "vd-english-male-adult-deep-confident" });
		expect(designed).toContain("deep and resonant adult male");
		expect(designed).toContain("Speak natural English");
		expect(voiceInstruction({ voiceId: "own:ryan" })).toBeUndefined();
		expect(voiceInstruction({ voiceId: "vd-english-male-adult-deep-confident", trendStyle: "Trend style" })).toBe("Trend style");
		expect(voiceInstruction({ voiceId: "vd-english-male-adult-deep-confident", language: "ru" })).toContain("Speak natural Russian with clear pronunciation and its native accent");
		expect(voiceInstruction({ voiceId: "vd-english-male-adult-deep-confident", language: "ru" })).not.toContain("Speak natural English");
		expect(voiceInstruction({ voiceId: "own:ryan", language: "de" })).toBe("Speak natural German with clear pronunciation and its native accent.");
		const { detectSpeechLanguage } = await import("@/fal/speech-language");
		expect(detectSpeechLanguage("Привет, как дела?")).toBe("ru");
		expect(detectSpeechLanguage("Guten Tag, das ist nicht schwer.")).toBe("de");
		expect(detectSpeechLanguage("Bonjour tout le monde, vous êtes avec nous.")).toBe("fr");
		expect(detectSpeechLanguage("¡Hola! ¿Cómo estás?")).toBe("es");
		expect(detectSpeechLanguage("Olá, como você está?")).toBe("pt");
		expect(detectSpeechLanguage("Ciao, come stai?")).toBe("it");
		expect(detectSpeechLanguage("こんにちは、元気ですか。")).toBe("ja");
		expect(detectSpeechLanguage("안녕하세요. 반갑습니다.")).toBe("ko");
		expect(detectSpeechLanguage("你好，今天怎么样？")).toBe("zh");
	});
});

describe("＋ Add voice: consent first, then platform and legacy price checks", () => {
	const refusal = async (body: Record<string, unknown>): Promise<string> => {
		const { startVoiceClone } = await import("../my-voices");
		try {
			startVoiceClone(body);
		} catch (error) {
			return (error as Error).message;
		}
		return "";
	};

	test("consent is required before any platform or price check", async () => {
		expect(await refusal({ fileId: "x", platform: "minimax" })).toBe("Confirm this is your voice, or the person agreed to have it cloned.");
	});

	test("retired platforms are refused after consent, with no paid legacy training", async () => {
		expect(await refusal({ fileId: "x", consent: true, platform: "minimax" })).toBe("minimax makes no voices. Choose a voice model: Qwen3 TTS.");
		expect(await refusal({ fileId: "x", consent: true, platform: "eleven", confirmUsd: 1.6 })).toBe("eleven makes no voices. Choose a voice model: Qwen3 TTS.");
		expect(await refusal({ fileId: "x", consent: true, platform: "kie" })).toContain("makes no voices");
	});

	test("a retired platform's refusal suggests the WaveSpeed model when WaveSpeed is selected", async () => {
		const { generationBackend, saveGenerationBackend } = await import("@/ai/backend-settings");
		const previous = generationBackend();
		try {
			saveGenerationBackend("wavespeed");
			expect(await refusal({ fileId: "x", consent: true, platform: "minimax" })).toBe("minimax makes no voices. Choose a voice model: Qwen3 TTS · WaveSpeed.");
		} finally {
			saveGenerationBackend(previous);
		}
	});

	test("Qwen is free: no price to confirm (what stops this call is the missing file)", async () => {
		const next = await refusal({ fileId: "no-such-file", consent: true, platform: "qwen" });
		expect(next).not.toContain("Confirm the price");
		expect(next).not.toContain("costs");
	});

	test("a saved voice keeps its platform: `platform`, the 22.11 `family`, else Qwen", async () => {
		const { myVoice, platformOfSaved, publicVoices, saveVoice, voicesDir } = await import("../my-voices");
		const { newFile } = await import("../files");
		const work = newFile("sample.wav");
		fs.writeFileSync(work.path, Buffer.alloc(24_000, 2));
		const trained = saveVoice(work.path, "Слова образца.", "Диктор", 12, { platform: "minimax", voiceId: "GzAbc123456789", paidUsd: 1.6 });
		expect(myVoice(trained.id)).toMatchObject({ platform: "minimax", voiceId: "GzAbc123456789", name: "Диктор" });
		expect(publicVoices().find((v) => v.id === trained.id)?.platform).toBe("minimax");
		// the page never sees the trained id, the price or the words
		expect(Object.keys(publicVoices().find((v) => v.id === trained.id) ?? {}).sort()).toEqual(["createdAt", "id", "name", "platform", "seconds"]);
		expect(platformOfSaved({ family: "minimax" })).toBe("minimax");
		expect(platformOfSaved({ family: "qwen" })).toBe("qwen");
		expect(platformOfSaved({})).toBe("qwen");
		expect(platformOfSaved({ platform: "eleven" })).toBe("eleven");
		// a record written by the 22.11 build (family, no platform) is read as it was meant
		const index = path.join(voicesDir(), "voices.json");
		const list = JSON.parse(fs.readFileSync(index, "utf8")) as Array<Record<string, unknown>>;
		const old = list.find((v) => v.id === trained.id) as Record<string, unknown>;
		delete old.platform;
		old.family = "minimax";
		fs.writeFileSync(index, JSON.stringify(list));
		expect(myVoice(trained.id)?.platform).toBe("minimax");
	});
});
