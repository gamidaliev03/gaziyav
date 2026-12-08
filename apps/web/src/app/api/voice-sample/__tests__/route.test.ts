import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MODAL_TTS } from "@/modal/models";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-voice-samples-"));
const previousHome = process.env.LIPSYNC_HOME;
process.env.LIPSYNC_HOME = directory;
const { GET, POST } = await import("../[id]/route");

afterAll(() => {
	if (previousHome === undefined) delete process.env.LIPSYNC_HOME;
	else process.env.LIPSYNC_HOME = previousHome;
	fs.rmSync(directory, { recursive: true, force: true });
});

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (id: string, init: RequestInit = {}) => {
	const headers = new Headers(init.headers);
	headers.set("Host", "localhost");
	return new Request(`http://localhost/api/voice-sample/${encodeURIComponent(id)}`, { ...init, headers });
};

describe("made voice sample files", () => {
	test("a VoiceDesign WAV keeps its type and model-scoped cache id", async () => {
		const key = `${MODAL_TTS}|vd-english-female-adult-warm-calm`;
		const id = `made:${key}`;
		const bytes = new Uint8Array(600).fill(7);
		const kept = await POST(request(id, { method: "POST", headers: { "X-Studio": "1", "Content-Type": "audio/wav" }, body: bytes }), context(encodeURIComponent(id)));
		expect(kept.status).toBe(200);

		const played = await GET(request(id), context(encodeURIComponent(id)));
		expect(played.status).toBe(200);
		expect(played.headers.get("Content-Type")).toBe("audio/wav");
		expect(new Uint8Array(await played.arrayBuffer())).toEqual(bytes);

		const list = await GET(request("kept"), context("kept"));
		expect(await list.json()).toEqual({ ids: [key] });
	});

	test("existing MP4 samples still use their original type", async () => {
		const id = `made:${MODAL_TTS}|vd-english-male-adult-deep-confident`;
		const kept = await POST(request(id, { method: "POST", headers: { "X-Studio": "1", "Content-Type": "audio/mp4" }, body: new Uint8Array(600) }), context(encodeURIComponent(id)));
		expect(kept.status).toBe(200);
		const played = await GET(request(id), context(encodeURIComponent(id)));
		expect(played.headers.get("Content-Type")).toBe("audio/mp4");
	});
});

test("the nine ready voices serve their own recordings and an unknown voice gives 404", async () => {
	const samples = await Promise.all(["ryan", "aiden", "eric", "dylan", "uncle_fu", "vivian", "serena", "ono_anna", "sohee"].map(async (id) => {
		const r = await GET(request(id), context(id));
		expect(r.status).toBe(200);
		expect(r.headers.get("Content-Type")).toBe("audio/mp4");
		const bytes = Buffer.from(await r.arrayBuffer());
		expect(bytes.subarray(4, 8).toString()).toBe("ftyp");
		return Bun.hash(bytes);
	}));
	expect(new Set(samples).size).toBe(9);
	expect((await GET(request("unknown"), context("unknown"))).status).toBe(404);
});

test("bundled VoiceDesign audio serves the byte ranges Chromium requests", async () => {
	const id = "vd:vd-english-female-adult-warm-calm";
	const whole = await GET(request(id), context(id));
	const bytes = new Uint8Array(await whole.arrayBuffer());
	const beginning = await GET(request(id, { headers: { Range: "bytes=0-15" } }), context(id));
	expect(beginning.status).toBe(206);
	expect(beginning.headers.get("Content-Range")).toBe("bytes 0-15/" + bytes.length);
	expect(new Uint8Array(await beginning.arrayBuffer())).toEqual(bytes.subarray(0, 16));
	const invalid = await GET(request(id, { headers: { Range: "bytes=" + bytes.length + "-" } }), context(id));
	expect(invalid.status).toBe(416);
});

test("the desktop layout finds VoiceDesign audio inside Resources/modal-backend", async () => {
	const preset = "vd-english-female-adult-warm-calm";
	const id = "vd:" + preset;
	const { bundledVoiceDesignSample } = await import("@/studio/server/voice-design-samples");
	const original = bundledVoiceDesignSample(preset);
	expect(original).not.toBeNull();
	const bytes = fs.readFileSync(original!);
	const resources = path.join(directory, "Resources");
	const packaged = path.join(resources, "modal-backend", "studio", "voice_samples", preset, "sample.m4a");
	fs.mkdirSync(path.dirname(packaged), { recursive: true });
	fs.writeFileSync(packaged, bytes);
	fs.writeFileSync(path.join(resources, "modal-backend", "studio", "voice_samples", "manifest.json"), JSON.stringify({
		samples: [{ id: preset }, { id: "vd-russian-male-adult-warm-calm" }, { id: "../missing" }, null],
	}));
	const previous = process.env.STUDIO_BIN_DIR;
	process.env.STUDIO_BIN_DIR = path.join(resources, "bin");
	try {
		expect(bundledVoiceDesignSample(preset)).toBe(packaged);
		const list = await GET(request("designs"), context("designs"));
		expect(await list.json()).toEqual({ samples: [{ id: preset, language: "english" }] });
		const result = await GET(request(id, { headers: { Range: "bytes=0-15" } }), context(id));
		expect(result.status).toBe(206);
		expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes.subarray(0, 16));
	} finally {
		if (previous === undefined) delete process.env.STUDIO_BIN_DIR;
		else process.env.STUDIO_BIN_DIR = previous;
	}
});

test("personal recordings are never cached, including ranges; removing a recording revokes its URL", async () => {
	const previous = process.env.STUDIO_SUPPORT_DIR;
	process.env.STUDIO_SUPPORT_DIR = directory;
	const { saveVoice, removeVoice } = await import("@/studio/server/my-voices");
	try {
		const sample = path.join(directory, "synthetic.wav");
		fs.writeFileSync(sample, new Uint8Array(800));
		const voice = saveVoice(sample, "Synthetic test speech", "Test", 10);
		for (const [range, status] of [["", 200], ["bytes=4-15", 206], ["bytes=900-", 416]] as const) {
			const headers = new Headers();
			if (range) headers.set("Range", range);
			const res = await GET(request(voice.id, { headers }), context(voice.id));
			expect(res.status).toBe(status);
			expect(res.headers.get("cache-control")).toBe("private, no-store");
		}
		removeVoice(voice.id);
		expect((await GET(request(voice.id), context(voice.id))).status).toBe(404);
	} finally {
		if (previous === undefined) delete process.env.STUDIO_SUPPORT_DIR;
		else process.env.STUDIO_SUPPORT_DIR = previous;
	}
});

test("an oversized sample is refused before it can replace a saved preview", async () => {
	const id = "made:test|saved-preview";
	const bytes = new Uint8Array(600).fill(42);
	const headers = { "X-Studio": "1", "Content-Type": "audio/wav" };
	expect((await POST(request(id, { method: "POST", headers, body: bytes }), context(id))).status).toBe(200);
	const res = await POST(request(id, { method: "POST", headers: { ...headers, "Content-Length": "5000001" }, body: new Uint8Array(1) }), context(id));
	expect(res.status).toBe(413);
	const previous = await GET(request(id), context(id));
	expect(new Uint8Array(await previous.arrayBuffer())).toEqual(bytes);
});
