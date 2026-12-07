import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modalRawModel } from "@/modal/models";
import { MODAL_TBDUB, WS_LATENTSYNC, WS_MODELS } from "@/wavespeed/catalog";
import { falModel, price } from "../models";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lipsync-modal-"));
const sourceVideo = path.join(directory, "source.mp4");
const sourceAudio = path.join(directory, "speech.wav");
fs.writeFileSync(sourceVideo, "video");
fs.writeFileSync(sourceAudio, "audio");
process.env.STUDIO_TEST = "1";
process.env.LIPSYNC_HOME = directory;
process.env.MODAL_TEST_URL = "https://modal.test";
process.env.MODAL_TEST_KEY = "test";

const state = {
	usd: undefined as number | undefined,
	run: undefined as { model: string; inputs: Record<string, unknown> } | undefined,
	uploads: 0,
	requests: [] as string[],
	missingAccepted: false,
	spend: undefined as { task: string; usd: number } | undefined,
};

const media = await import("@/studio/server/media");
spyOn(media, "probe").mockImplementation(async (file: string) => ({ format: "mov,mp4", duration: file.endsWith(".mp4") ? 4 : 6, width: 1920, height: 1080, hasVideo: true, hasAudio: true }));
spyOn(media, "lastFrame").mockImplementation(async (_source, destination) => { fs.writeFileSync(destination, "last-frame"); });
const { falLipsync } = await import("../lipsync");
const { modalProvider } = await import("@/modal/provider");
const { acceptedModalLipsync } = await import("@/modal/lipsync-recovery");
const { modalResultScope } = await import("@/modal/results");
const { paidMap } = await import("@/ai/paid-jobs");
const paid = paidMap<{ id: string; at: number; scope?: string }>("modal");
const scope = modalResultScope("https://modal.test");
const latent = falModel(MODAL_TBDUB)!;
let fetchMock: ReturnType<typeof spyOn>;
let spendMock: ReturnType<typeof spyOn>;

beforeEach(() => {
	state.usd = undefined;
	state.run = undefined;
	state.uploads = 0;
	state.requests = [];
	state.missingAccepted = false;
	state.spend = undefined;
	spendMock = spyOn(modalProvider, "spend").mockImplementation((task, usd) => { state.spend = { task, usd }; });
	fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		state.requests.push(`${method} ${url.pathname}`);
		if (url.pathname === "/api/quote") return Response.json({ detail: "Price service unavailable" }, { status: 503 });
		if (url.pathname === "/api/upload" && method === "POST") {
			state.uploads++;
			const form = init?.body as FormData;
			const file = form.get("file") as { name?: string } | null;
			const video = file?.name?.endsWith(".mp4");
			return Response.json({ rel: video ? `video-${state.uploads}.mp4` : `audio-${state.uploads}.wav`, kind: video ? "video" : "audio" });
		}
		if (url.pathname === "/api/jobs" && method === "POST") {
			const payload = JSON.parse(String(init?.body)) as { model_id: string; inputs: Record<string, unknown> };
			state.run = { model: payload.model_id, inputs: payload.inputs };
			return Response.json({ id: "lipsync-job", status: "queued" });
		}
		if (url.pathname === "/api/jobs/lipsync-job") return Response.json({ id: "lipsync-job", status: "done", outputs: [{ rel: "out/lipsync.mp4", kind: "video" }], ...(state.usd !== undefined ? { cost_usd: state.usd } : {}) });
		if (url.pathname === "/api/jobs/accepted-resume" && !state.missingAccepted) return Response.json({
			id: "accepted-resume", status: "done", outputs: [{ rel: "out/resumed.mp4", kind: "video" }], cost_usd: 0.036,
		});
		if (url.pathname === "/api/files/out/resumed.mp4") return new Response(new Uint8Array([1, 2, 3]));
		if (url.pathname === "/api/files/out/lipsync.mp4") return new Response(new Uint8Array([1, 2, 3]));
		return Response.json({ detail: `${method} ${url.pathname}` }, { status: 404 });
	}) as unknown as typeof fetch);
});

afterEach(() => {
	fetchMock.mockRestore();
	spendMock.mockRestore();
});
afterAll(() => {
	mock.restore();
	fs.rmSync(directory, { recursive: true, force: true });
});

describe("Modal lipsync execution", () => {
	test("video and audio handles go directly to Modal, with real usd in the ledger", async () => {
		state.usd = 0.087;
		const out = path.join(directory, "lipsynced.mp4");
		const result = await falLipsync({ video: sourceVideo, audio: sourceAudio, out, model: MODAL_TBDUB });
		expect(state.run?.model).toBe("tbdub-teacher");
		expect(state.run?.inputs).toMatchObject({ video: [{ rel: "video-1.mp4" }], audio: [{ rel: "audio-2.wav" }] });
		expect(result.cost).toBe(0.087);
		expect(state.spend).toEqual({ task: "lipsync", usd: 0.087 });
		expect(fs.existsSync(out)).toBe(true);
	});

	test("the old estimate is only a fallback when actual usd is absent", async () => {
		const result = await falLipsync({ video: sourceVideo, audio: sourceAudio, out: path.join(directory, "fallback.mp4"), model: MODAL_TBDUB });
		expect(result.cost).toBeCloseTo(price(latent, 6), 10);
		expect(state.spend?.usd).toBe(result.cost);
	});

	test("LatentSync is catalogued, and TBDub is catalogued exactly when its visible registry row exists", () => {
		expect(WS_MODELS.some((m) => m.id === WS_LATENTSYNC && m.task === "lipsync")).toBe(!!modalRawModel("latentsync-1.6"));
		const raw = modalRawModel("tbdub-teacher");
		expect(WS_MODELS.some((m) => m.id === MODAL_TBDUB && m.task === "lipsync")).toBe(!!raw);
		expect(WS_MODELS.some((m) => /avatar|chatterbox/i.test(m.id))).toBe(false);
	});

	test("unsupported provider-specific knobs are refused before an upload", async () => {
		await expect(falLipsync({ video: sourceVideo, audio: sourceAudio, out: path.join(directory, "refused.mp4"), model: MODAL_TBDUB, options: { guidance: 1.5 } })).rejects.toThrow("does not support lip guidance");
		expect(state.uploads).toBe(0);
		expect(state.run).toBeUndefined();
		expect(state.spend).toBeUndefined();
	});

	test("a scoped accepted take is downloaded while quote and uploads are unavailable", async () => {
		const key = "existing-scoped-take";
		paid.set(`${scope}:${key}`, { id: "accepted-resume", scope, at: Date.now() });
		const out = path.join(directory, "recovered.mp4");
		const result = await falLipsync({ video: "unavailable.mp4", audio: "unavailable.wav", out, model: MODAL_TBDUB, resumeKey: key, approvedMaxUsd: 0 });
		expect(result.cost).toBe(0.036);
		expect(fs.readFileSync(out)).toEqual(Buffer.from([1, 2, 3]));
		expect(state.requests).toContain("GET /api/jobs/accepted-resume");
		expect(state.requests.every((request) => request.startsWith("GET "))).toBe(true);
	});

	test("a legacy accepted ID is verified with GET instead of asking for a new quote", async () => {
		const key = "existing-legacy-take";
		paid.set(key, { id: "accepted-resume", at: Date.now() });
		const result = await falLipsync({ video: "gone.mp4", audio: "gone.wav", out: path.join(directory, "legacy.mp4"), model: MODAL_TBDUB, resumeKey: key, recoverOnly: true });
		expect(result.cost).toBe(0.036);
		expect(state.requests).toContain("GET /api/jobs/accepted-resume");
		expect(state.requests.every((request) => request.startsWith("GET "))).toBe(true);
	});

	test("a disappeared durable record still supplies only the explicit accepted job ID", async () => {
		const key = "record-removed-before-reattaching";
		paid.set(`${scope}:${key}`, { id: "accepted-resume", scope, at: Date.now() });
		const accepted = acceptedModalLipsync(key)!;
		expect(accepted?.id).toBe("accepted-resume");
		paid.delete(`${scope}:${key}`);
		state.missingAccepted = true;
		await expect(falLipsync({ video: sourceVideo, audio: sourceAudio, out: path.join(directory, "gone.mp4"), model: MODAL_TBDUB, resumeKey: key, accepted, approvedMaxUsd: 0.4, recoverOnly: true })).rejects.toThrow();
		expect(state.requests).toEqual(["GET /api/jobs/accepted-resume"]);
	});

	test("an unknown recovery and a legacy row from another workspace make no network request", async () => {
		const base = { video: sourceVideo, audio: sourceAudio, out: path.join(directory, "unknown.mp4"), model: MODAL_TBDUB, recoverOnly: true };
		await expect(falLipsync({ ...base, resumeKey: "unknown-id" })).rejects.toThrow("No accepted lipsync");
		paid.set("foreign-id", { id: "accepted-resume", scope: "other-scope", at: Date.now() });
		await expect(falLipsync({ ...base, resumeKey: "foreign-id" })).rejects.toThrow("Reconnect the Modal workspace");
		expect(state.requests).toEqual([]);
	});

	test("a new approval still refuses to upload when its quote is unavailable", async () => {
		await expect(falLipsync({ video: sourceVideo, audio: sourceAudio, out: path.join(directory, "new.mp4"), model: MODAL_TBDUB, resumeKey: "new-take", approvedMaxUsd: 0.4 })).rejects.toThrow();
		expect(state.requests).toEqual(["POST /api/quote"]);
	});
});
