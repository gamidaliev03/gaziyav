import { beforeEach, describe, expect, test } from "bun:test";
import { FAL_DEFAULTS, falModel, modelsFor, price } from "@/fal/models";
import type { JobState } from "@/studio/server/jobs";
import { createWebLipsync } from "../adapter";
import { CONNECT_HOSTS, mayCarryKey } from "../hosts";
import { forgetKey, KEY_SLOT, readKey, saveKey } from "../key";
import { memoryPark, type Park } from "../park";
import { APP_CHEAPER, keyForHttp, SENTENCES } from "../sentences";
import { lipUsd, needsConfirm, runPrice, voiceUsd } from "../price";
import { queued, readStatus } from "../provider";
import { clip, fakeMedia, fakeProvider, KEY, sound } from "./fake";

const kv = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v), removeItem: (k: string) => void kv.delete(k) };

// The default the engine really sends (FAL_DEFAULTS.lipsync, TBDub Teacher) — not the cheapest row of the catalog:
// modelsFor() sorts by price, so the first row became TBDub Student while the default stayed the Teacher.
const latent = falModel(FAL_DEFAULTS.lipsync)!;
const LIP_ID = latent.id;

function rig(park: Park = memoryPark(), fake = fakeProvider()) {
	const made = createWebLipsync({ fetch: fake.fetch, park, media: fakeMedia, pollMs: 2, lang: () => "ru" });
	const call = async (method: string, path: string, body?: unknown) => {
		const init: RequestInit = { method, ...(body instanceof Blob ? { body } : body ? { body: JSON.stringify(body) } : {}) };
		const r = await made.adapter.answer(path, init, new URL(`http://page.test${path}`));
		return { status: r.status, data: r.headers.get("Content-Type")?.includes("json") ? await r.json() : await r.blob() };
	};
	const upload = async (f: File) => (await call("POST", `/api/studio/upload?name=${f.name}`, f)).data as { fileId: string; duration: number };
	const until = async (id: string) => {
		for (let i = 0; i < 2000; i++) {
			const s = (await call("GET", `/api/studio/jobs/${id}`)).data as JobState;
			if (s.status !== "running") return s;
			await new Promise((r) => setTimeout(r, 2));
		}
		throw new Error("never ended");
	};
	return { ...made, fake, park, call, upload, until };
}

beforeEach(() => {
	kv.clear();
	kv.set(KEY_SLOT, KEY);
});

describe("same-origin Modal transport and migration", () => {
	test("request handles and progress states are local", () => {
		expect(queued(LIP_ID, { request_id: "r1" })).toEqual({
			endpoint: LIP_ID,
			requestId: "r1",
			statusUrl: "/api/modal/jobs/r1/status",
			responseUrl: "/api/modal/jobs/r1",
			cancelUrl: "/api/modal/jobs/r1/cancel",
		});
		expect(readStatus({ status: "IN_QUEUE", queue_position: 3 })).toEqual({ state: "queued", position: 3 });
		expect(readStatus({ status: "IN_PROGRESS", progress: 0.4, stage: "render" })).toEqual({ state: "working", progress: 0.4, stage: "render" });
		expect(readStatus({ status: "COMPLETED", error: "flagged by a content checker" })).toEqual({ state: "failed", error: "flagged by a content checker", refused: true });
		expect(readStatus({ status: "COMPLETED" })).toEqual({ state: "done" });
	});

	test("no external host may carry a key, and the legacy browser key is deleted", () => {
		expect(mayCarryKey("https://queue.fal.run/x")).toBe(false);
		expect(mayCarryKey("https://rest.fal.ai/storage")).toBe(false);
		expect(mayCarryKey("/api/modal/jobs")).toBe(false);
		expect(CONNECT_HOSTS).toEqual([]);
		expect(readKey()).toBeNull();
		expect(kv.size).toBe(0);
		expect(saveKey("a-new-secret-that-must-not-be-kept")).toBe(false);
		expect(kv.size).toBe(0);
		forgetKey();
	});

	test("account status reads the server connection and the Modal catalog", async () => {
		const r = rig();
		const status = (await r.call("GET", "/api/fal/status")).data as { key: boolean; models: Array<{ api: string }> };
		expect(status.key).toBe(true);
		expect(status.models.length).toBeGreaterThan(0);
		expect(status.models.every((model) => model.api === "modal")).toBe(true);
		r.fake.mode.connected = false;
		expect(((await r.call("GET", "/api/fal/status")).data as { key: boolean }).key).toBe(false);
	});
});

describe("price", () => {
	test("the current Modal catalog drives voice, clone and lipsync estimates", () => {
		const tts = falModel(FAL_DEFAULTS.tts)!;
		const clone = falModel(FAL_DEFAULTS.clone)!;
		expect(voiceUsd(100, true)).toBeCloseTo(price(tts, 100) + price(clone), 10);
		expect(lipUsd(latent, 6, 12)).toBeCloseTo(price(latent, 12), 10);
		const p = runPrice({ model: latent, span: 12, estimateSeconds: 5, voice: { chars: 100, clone: true } });
		expect(p.total).toBeCloseTo(voiceUsd(100, true) + lipUsd(latent, 5, 12), 10);
		expect(p.estimated).toBe(true);
		expect(needsConfirm(0.21)).toBe(false);
		expect(needsConfirm(1.01)).toBe(true);
		expect(needsConfirm(0.21, 0.1)).toBe(true);
	});

	test("pre-flight keeps its response shape and identifies an unsupported saved model", async () => {
		const r = rig();
		const v = await r.upload(clip(20));
		const a = await r.upload(sound(6));
		const pf = (await r.call("POST", "/api/studio/preflight", { video: { fileId: v.fileId, start: 2, length: 12 }, audioFileId: a.fileId, model: "fal-ai/latentsync", voice: { chars: 100, clone: true } })).data;
		expect(pf.usd).toBeCloseTo(lipUsd(latent, 6, 12), 10);
		expect(pf.total).toBeCloseTo(lipUsd(latent, 6, 12) + voiceUsd(100, true), 10);
		expect(pf.estimated).toBe(false);
		expect(pf.checks.map((c: { text: string }) => c.text)).toContain(APP_CHEAPER.ru);
		const blank = (await r.call("POST", "/api/studio/preflight", { model: "fal-ai/latentsync" })).data;
		expect(blank.seconds).toBe(0);
		const bad = (await r.call("POST", "/api/studio/preflight", { estimate: { seconds: 4, length: 8 }, model: "fal-ai/sync-lipsync/v2" })).data;
		expect(bad.blocking).toBe(SENTENCES["web.model_app_only"].ru);
	});
});

describe("voice, clone and lipsync flows", () => {
	test("sample upload + Qwen speech → lipsync → downloaded result files", async () => {
		const r = rig();
		const v = await r.upload(clip(20));
		const voice = (await r.call("POST", "/api/studio/jobs/voiceover", { source: { fileId: v.fileId, start: 2, length: 12 }, text: "Привет, это новые слова." })).data as JobState;
		const vs = await r.until(voice.id);
		expect(vs.status).toBe("done");
		expect(vs.stages.map((s) => `${s.id}:${s.status}`)).toEqual(["sample:done", "speech:done", "words:skipped"]);
		const vr = vs.result as { voiceId: string; fileId: string; name: string; duration: number };
		expect(vr.voiceId).toMatch(/^webclone:modal-file:uploads\//);
		expect(vr.name).toBe("Voice.wav");
		expect(vr.duration).toBe(3.2);
		const speech = [...r.fake.jobs.values()].find((job) => job.endpoint === "modal/qwen3-tts-clone")!;
		expect(speech.input).toMatchObject({ text: "Привет, это новые слова.", language: "Russian", audio: expect.stringMatching(/^modal-file:uploads\//) });
		expect(r.engine.counts.submits.sample ?? 0).toBe(0);
		expect(r.engine.counts.submits.speech).toBe(1);

		const voiceFile = (await r.call("GET", `/api/studio/file/${vr.fileId}`)).data as Blob;
		expect(voiceFile.type).toBe("audio/wav");
		const a = await r.upload(new File([voiceFile], "Voice.wav", { type: "audio/wav" }));
		const lip = (await r.call("POST", "/api/studio/jobs/lipsync", { video: { fileId: v.fileId, start: 2, length: 3.2 }, audioFileId: a.fileId, model: LIP_ID })).data as JobState;
		const ls = await r.until(lip.id);
		expect(ls.status).toBe("done");
		expect(ls.stages.map((s) => `${s.id}:${s.status}`)).toEqual(["prepare:done", "lipsync:done"]);
		expect(ls.cost).toBeCloseTo(lipUsd(latent, 3.2, 3.2), 10);
		const lipJob = [...r.fake.jobs.values()].find((job) => job.endpoint === LIP_ID)!;
		expect(lipJob.input).toEqual({ video: expect.stringMatching(/^modal-file:/), audio: expect.stringMatching(/^modal-file:/) });
		const sentVideo = r.fake.files.get(String(lipJob.input.video))!;
		expect(JSON.parse(await sentVideo.text())).toMatchObject({ d: 3.2, from: 2 });
		const res = ls.result as { fileId: string; duration: number; name: string };
		expect(res.name).toBe(`Lipsync ${latent.title}.mp4`);
		expect(((await r.call("GET", `/api/studio/file/${res.fileId}`)).data as Blob).type).toBe("video/mp4");

		expect(r.fake.submits(/./)).toBe(2);
		expect(r.fake.calls.filter((c) => c.url.startsWith("/api/modal/upload") && c.method === "POST")).toHaveLength(3);
		for (const c of r.fake.calls) {
			expect(c.url.startsWith("/api/modal/")).toBe(true);
			expect(c.url.includes(KEY)).toBe(false);
			expect(c.auth).toBeNull();
		}

		const again = await r.until(((await r.call("POST", "/api/studio/jobs/voiceover", { source: { fileId: v.fileId, start: 2, length: 12 }, text: "Ещё раз." })).data as JobState).id);
		expect(again.stages[0].detail).toBe("the voice sample was uploaded before");
		expect([...r.fake.jobs.values()].filter((job) => job.endpoint === "modal/qwen3-tts-clone")).toHaveLength(2);
		expect(r.fake.calls.filter((c) => c.url.startsWith("/api/modal/upload"))).toHaveLength(3);
	});

	test("reload collects the parked Modal request without another submission", async () => {
		const park = memoryPark();
		const fake = fakeProvider();
		fake.mode.polls = 6;
		const r1 = rig(park, fake);
		const v = await r1.upload(clip(10));
		const a = await r1.upload(sound(4));
		const lip = (await r1.call("POST", "/api/studio/jobs/lipsync", { video: { fileId: v.fileId, start: 0, length: 4 }, audioFileId: a.fileId, model: LIP_ID })).data as JobState;
		while (!(await park.getJob(lip.id))?.reqs.lipsync) await new Promise((x) => setTimeout(x, 1));
		fake.mode.hang = true;
		expect((await park.getJob(lip.id))?.reqs.lipsync?.statusUrl).toMatch(/^\/api\/modal\//);
		fake.mode.hang = false;
		const r2 = rig(park, fake);
		expect((await r2.until(lip.id)).status).toBe("done");
		expect(fake.submits(new RegExp(LIP_ID))).toBe(1);
		expect(r2.engine.counts.collected).toBe(1);
		expect(r2.engine.counts.submits.lipsync ?? 0).toBe(0);
	});

	test("closed before anything was sent fails without a paid request", async () => {
		const park = memoryPark();
		const r1 = rig(park);
		const v = await r1.upload(clip(10));
		const a = await r1.upload(sound(4));
		r1.fake.mode.hang = true;
		const lip = (await r1.call("POST", "/api/studio/jobs/lipsync", { video: { fileId: v.fileId, start: 0, length: 4 }, audioFileId: a.fileId })).data as JobState;
		await new Promise((x) => setTimeout(x, 20));
		const r2 = rig(park);
		const s = await r2.until(lip.id);
		expect(s.status).toBe("failed");
		expect(s.error).toBe(SENTENCES["web.closed_before_send"].ru);
		expect(r2.fake.submits(/./)).toBe(0);
	});

	test("failed download retries the paid answer; a delivered take is a new job", async () => {
		const r = rig();
		const v = await r.upload(clip(10));
		const a = await r.upload(sound(4));
		r.fake.mode.failDownload = 1;
		const body = { video: { fileId: v.fileId, start: 1, length: 4 }, audioFileId: a.fileId, model: LIP_ID };
		const first = await r.until(((await r.call("POST", "/api/studio/jobs/lipsync", body)).data as JobState).id);
		expect(first.status).toBe("failed");
		expect(first.error).toBe(SENTENCES["web.no_file"].ru);
		const second = await r.until(((await r.call("POST", "/api/studio/jobs/lipsync", body)).data as JobState).id);
		expect(second.status).toBe("done");
		expect(r.fake.submits(new RegExp(LIP_ID))).toBe(1);
		expect(r.engine.counts.reusedPaid).toBe(1);
		await r.until(((await r.call("POST", "/api/studio/jobs/lipsync", body)).data as JobState).id);
		expect(r.fake.submits(new RegExp(LIP_ID))).toBe(2);
	});

	test("provider failure retries; cancel stops polling and cancels the proxy job", async () => {
		const r = rig();
		const v = await r.upload(clip(10));
		const a = await r.upload(sound(4));
		const body = { video: { fileId: v.fileId, start: 0, length: 4 }, audioFileId: a.fileId };
		r.fake.mode.failNext = 1;
		const failed = await r.until(((await r.call("POST", "/api/studio/jobs/lipsync", body)).data as JobState).id);
		expect(failed).toMatchObject({ status: "failed", error: SENTENCES["web.failed"].ru, errorKey: "web.failed" });
		expect((await r.until(((await r.call("POST", "/api/studio/jobs/lipsync", body)).data as JobState).id)).status).toBe("done");
		expect(r.fake.submits(new RegExp(LIP_ID))).toBe(2);
		r.fake.mode.polls = 10_000;
		const run = (await r.call("POST", "/api/studio/jobs/lipsync", body)).data as JobState;
		while (r.fake.submits(new RegExp(LIP_ID)) < 3) await new Promise((x) => setTimeout(x, 1));
		expect((await r.call("DELETE", `/api/studio/jobs/${run.id}`)).data).toEqual({ cancelled: true });
		expect((await r.call("GET", `/api/studio/jobs/${run.id}`)).data).toMatchObject({ status: "cancelled", error: SENTENCES["web.cancelled"].ru });
		expect(r.fake.calls.filter((c) => c.method === "POST" && /\/cancel$/.test(c.url))).toHaveLength(1);
		const polls = r.fake.calls.length;
		await new Promise((x) => setTimeout(x, 30));
		expect(r.fake.calls.length).toBe(polls);
	});

	test("above the agreed sum or with an unknown legacy model nothing is sent", async () => {
		const r = rig();
		const v = await r.upload(clip(60));
		const a = await r.upload(sound(50));
		const over = await r.until(((await r.call("POST", "/api/studio/jobs/lipsync", { video: { fileId: v.fileId, start: 0, length: 50 }, audioFileId: a.fileId, maxUsd: 0.0000001 })).data as JobState).id);
		expect(over).toMatchObject({ status: "failed", errorKey: "web.over_limit" });
		const bad = await r.call("POST", "/api/studio/jobs/lipsync", { video: { fileId: v.fileId, start: 0, length: 4 }, audioFileId: a.fileId, model: "fal-ai/sync-lipsync/v2" });
		expect(bad.status).toBe(400);
		expect(bad.data).toMatchObject({ errorKey: "web.model_app_only" });
		expect(r.fake.calls).toHaveLength(0);
	});
});

describe("sentences", () => {
	test("failures stay bilingual and HTTP mapping is preserved", () => {
		for (const [k, s] of Object.entries(SENTENCES)) {
			expect(s.ru.length).toBeGreaterThan(10);
			expect(s.en.length).toBeGreaterThan(10);
			expect(/\n/.test(s.ru + s.en)).toBe(false);
			expect(/[а-яё]/i.test(s.ru)).toBe(true);
			expect(/[а-яё]/i.test(s.en)).toBe(false);
			expect(k.startsWith("web.")).toBe(true);
		}
		expect(keyForHttp(403, "User is locked. Reason: Exhausted balance")).toBe("web.balance");
		expect(keyForHttp(401, "")).toBe("web.key_refused");
		expect(keyForHttp(422, "content_policy_violation")).toBe("web.refused");
		expect(keyForHttp(422, "credit card field")).toBe("web.invalid");
	});
});
