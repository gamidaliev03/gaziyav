// WaveSpeed as the base of the picture and video generators, server side (27.11): the list is WaveSpeed's own (read with
// the key, kept on disk), in one price order with kie.ai's; a request is built from the model's schema and sent under the
// model's own id; the price is WaveSpeed's quote; an empty WaveSpeed hands the request to kie.ai's nearest model and
// says so. The network is a fetch stand-in (WaveSpeed, kie.ai); nothing leaves the Mac.
const ENV_BEFORE = { STUDIO_TEST: process.env.STUDIO_TEST, STUDIO_FAKE_TIMEOUT: process.env.STUDIO_FAKE_TIMEOUT, LIPSYNC_HOME: process.env.LIPSYNC_HOME };
process.env.STUDIO_TEST = "1";
process.env.STUDIO_FAKE_TIMEOUT = "5";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import snapshot from "../../wavespeed/snapshot.json";
import type { WsRaw } from "../../wavespeed/schema";

setDefaultTimeout(60_000);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws-gen-"));
process.env.LIPSYNC_HOME = dir;
const slots = globalThis as Record<string, unknown>;

type Server = typeof import("../server");
let S: Server;
let empty: typeof import("@/ai/empty");
let catalog: typeof import("@/wavespeed/gen-catalog");

const FF = (args: string[]) => execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]);
const PNG = path.join(dir, "face.png");
const MP4 = path.join(dir, "clip.mp4");

// ── WaveSpeed's rows the stand-in lists: real ones, as its API gives them (no `unit`) ──
const I2V = "bytedance/seedance-2.0-mini/image-to-video";
const T2V = "bytedance/seedance-2.0-mini/text-to-video";
const HOT = "alibaba/wan-2.7/image-to-video-spicy";
const PIC = "bytedance/seedream-v5.5";
const EDIT = "google/nano-banana-2/edit";
const AVATAR = "kwaivgi/kling-v2-ai-avatar-standard";
const IDS = [I2V, T2V, HOT, PIC, EDIT, AVATAR, "google/veo3.1-fast/text-to-video", "kwaivgi/kling-v3.0-std/image-to-video", "wavespeed-ai/wan-2.2-spicy/image-to-video-lora", "google/veo3.1-lite/start-end-to-video"];
const ALL = (snapshot as unknown as { models: WsRaw[] }).models;
const ROWS = ALL.filter((m) => IDS.includes(m.model_id));
const row = (id: string) => ROWS.find((m) => m.model_id === id) as WsRaw;
const propsOf = (id: string) => Object.keys(row(id).api_schema?.api_schemas?.[0]?.request_schema?.properties ?? {});
/** The stand-in's price: the base for a run; base × seconds for a per-second model. */
const priceOf = (id: string, input: Record<string, unknown> = {}) => {
	const r = row(id);
	const d = r.api_schema?.api_schemas?.[0]?.request_schema?.properties?.duration;
	return Math.round(Number(r.base_price) * (r.unit === "second" ? Number(input.duration ?? d?.default ?? 5) : 1) * 1e6) / 1e6;
};

type Log = { method: string; host: string; path: string; json?: Record<string, unknown> };
const log: Log[] = [];
const realFetch = globalThis.fetch;
const net = { wsEmpty: false, priceFail: false, modelsFail: false, discount: 100 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
let ids = 0;
const predictions = new Map<string, string>();

async function fake(input: string | URL | Request, init?: RequestInit): Promise<Response> {
	const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
	const method = init?.method ?? "GET";
	let parsed: Record<string, unknown> | undefined;
	try {
		parsed = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
	} catch {}
	log.push({ method, host: u.host, path: u.pathname, json: parsed });
	if (u.host === "api.wavespeed.ai") {
		const p = u.pathname.replace(/^\/api\/v3\//, "");
		if (p === "models") return net.modelsFail ? json({ code: 500, message: "internal" }, 500) : json({ code: 200, message: "success", data: ROWS.map(({ unit: _unit, ...r }) => r) });
		if (p === "model/price") {
			if (net.priceFail) return json({ code: 4005, message: "Failed to retrieve model pricing." }, 400);
			const price = priceOf(String(parsed?.model_id), (parsed?.input ?? {}) as Record<string, unknown>);
			return json({ code: 200, message: "success", data: { model_id: parsed?.model_id, price, discounted_price: Math.round(((price * net.discount) / 100) * 1e6) / 1e6, discount_rate: net.discount, currency: "USD" } });
		}
		if (p === "balance") return json({ code: 200, data: { balance: 12.34 } });
		if (p === "media/uploads") return json({ code: 200, data: { upload: { method: "PUT", url: `https://files.wavespeed.test/up/${++ids}` }, download_url: `https://files.wavespeed.test/f/${ids}${path.extname(String(parsed?.filename ?? ""))}` } });
		const poll = /^predictions\/([^/]+)\/result$/.exec(p);
		if (poll) return json({ code: 200, data: { id: poll[1], status: "completed", outputs: [`https://files.wavespeed.test/out${/-to-image$/.test(String(row(predictions.get(poll[1]) ?? "")?.type)) ? ".png" : ".mp4"}`] } });
		if (method === "POST") {
			if (net.wsEmpty) return json({ code: 402, message: "Insufficient balance" }, 402);
			const id = `ws_${++ids}`;
			predictions.set(id, p);
			return json({ code: 200, data: { id, status: "created", outputs: [] } });
		}
	}
	if (u.host === "files.wavespeed.test" || u.host === "files.kie.test") return new Response(method === "PUT" ? "" : fs.readFileSync(u.pathname.endsWith(".png") ? PNG : MP4), { status: 200 });
	if (u.host === "kieai.redpandaai.co") return json({ code: 200, data: { downloadUrl: `https://files.kie.test/up/${++ids}` } });
	if (u.host === "api.kie.ai" && u.pathname.endsWith("/chat/credit")) return json({ code: 200, data: 1000 });
	if (u.host === "api.kie.ai" && u.pathname.endsWith("/createTask")) return json({ code: 200, data: { taskId: `task_${++ids}` } });
	if (u.host === "api.kie.ai" && u.pathname.endsWith("/recordInfo")) return json({ code: 200, data: { state: "success", resultJson: JSON.stringify({ resultUrls: ["https://files.kie.test/out.mp4"] }) } });
	return json({ error: `no stand-in for ${u.host}${u.pathname}` }, 404);
}

const sent = (model: string) => log.filter((l) => l.host === "api.wavespeed.ai" && l.method === "POST" && l.path === `/api/v3/${model}`);
const kieTasks = () => log.filter((l) => l.host === "api.kie.ai" && l.path.endsWith("/createTask"));
async function settled(id: string) {
	for (let i = 0; i < 400; i++) {
		const v = S.job(id);
		if (v.state === "succeeded" || v.state === "failed") return v;
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error("the job never ended");
}
const keys = (ws: boolean, kie: boolean) => {
	slots.__gaziyavWsKey = ws ? "fake-wavespeed-key-for-the-test" : null;
	slots.__gaziyavKieKey = kie ? "fake-kie-key-for-the-test" : null;
};
const picture = async () => (await S.uploadReference("image", "image/png", fs.readFileSync(PNG))).assetId;

beforeAll(async () => {
	FF(["-f", "lavfi", "-i", "color=c=0x3366aa:s=96x128:d=1", "-frames:v", "1", PNG]);
	FF(["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=2", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", MP4]);
	globalThis.fetch = fake as unknown as typeof fetch;
	keys(true, true);
	S = await import("../server");
	empty = await import("@/ai/empty");
	catalog = await import("@/wavespeed/gen-catalog");
});
beforeEach(() => {
	globalThis.fetch = fake as unknown as typeof fetch;
	keys(true, true);
	log.length = 0;
	Object.assign(net, { wsEmpty: false, priceFail: false, modelsFail: false, discount: 100 });
	empty.clearEmpty("wavespeed");
});
afterEach(() => {
	globalThis.fetch = realFetch;
});
afterAll(() => {
	fs.rmSync(dir, { recursive: true, force: true });
	delete slots.__gaziyavWsKey;
	delete slots.__gaziyavKieKey;
	for (const [k, v] of Object.entries(ENV_BEFORE)) v === undefined ? delete process.env[k] : (process.env[k] = v);
});

describe("the list is WaveSpeed's own, read with the key", () => {
	test("one request, kept on disk, used again without asking; a failed read keeps it", async () => {
		const first = await S.models("video", "image");
		expect(first.catalog).toMatchObject({ source: "live", count: ROWS.length });
		expect(log.filter((l) => l.path === "/api/v3/models").length).toBe(1);
		expect(JSON.parse(fs.readFileSync(path.join(dir, "wavespeed-models.json"), "utf8")).models.length).toBe(ROWS.length);
		await S.models("image");
		expect(log.filter((l) => l.path === "/api/v3/models").length).toBe(1);
		net.modelsFail = true;
		await catalog.refreshWsCatalog(true);
		expect(catalog.wsCatalogInfo().count).toBe(ROWS.length);
	});

	test("one list per mode, cheapest first, of the job's ONE service (WaveSpeed here, both keys in: kie.ai's never beside them); the uncensored ones are there", async () => {
		const { models } = await S.models("video", "image");
		const mine = models.filter((m) => m.api === "wavespeed").map((m) => m.id).sort();
		expect(mine).toEqual(ROWS.filter((r) => r.type === "image-to-video" && r.model_id !== "google/veo3.1-lite/start-end-to-video").map((r) => r.model_id).sort());
		expect(mine).toContain(HOT);
		// WISHES 122: the service is chosen per job (Settings → Services): no mixed list
		expect(models.some((m) => m.api === "kie")).toBe(false);
		const prices = models.map((m) => (m.usd > 0 ? m.usd : Number.POSITIVE_INFINITY));
		expect(prices).toEqual([...prices].sort((a, b) => a - b));
		expect(models.find((m) => m.id === I2V)?.fields?.map((f) => `${f.name}${f.required ? "*" : ""}`)).toEqual(["prompt*", "image*", "last_image", "aspect_ratio", "resolution", "duration", "enable_web_search", "generate_audio"]);
		// a must-have last frame is the Frames tab's model
		expect((await S.models("video", "frames")).models.filter((m) => m.api === "wavespeed").map((m) => m.id)).toEqual(["google/veo3.1-lite/start-end-to-video"]);
		// the form starts on a WaveSpeed model
		expect(models.find((m) => m.default)?.api).toBe("wavespeed");
		expect((await S.models("video", "image", "spicy wan")).models.map((m) => m.id)).toEqual(expect.arrayContaining([HOT]));
	});

	test("each key lists its own: WaveSpeed alone is never an empty list, kie.ai alone is kie.ai's", async () => {
		keys(true, false);
		const ws = (await S.models("video", "text")).models;
		expect(ws.length).toBeGreaterThan(0);
		expect(ws.every((m) => m.api === "wavespeed")).toBe(true);
		keys(false, true);
		const kie = (await S.models("video", "text")).models;
		expect(kie.length).toBeGreaterThan(0);
		expect(kie.every((m) => m.api === "kie")).toBe(true);
		expect((await S.models("image")).models.every((m) => m.api === "kie")).toBe(true);
	});
});

describe("the price before a run", () => {
	test("WaveSpeed's own quote for the very request (its discount too); the list price when it can't say, marked not exact", async () => {
		const g = { kind: "video" as const, mode: "image" as const, model: I2V, prompt: "waves", fields: { duration: 8, resolution: "720p" }, media_counts: { image: 1 } };
		expect(await S.estimate(g)).toEqual({ cost: priceOf(I2V, { duration: 8 }), exact: true });
		const asked = log.filter((l) => l.path === "/api/v3/model/price").at(-1)?.json as { model_id: string; input: Record<string, unknown> };
		expect(asked.model_id).toBe(I2V);
		expect(asked.input).toMatchObject({ prompt: "waves", duration: 8, resolution: "720p" });
		net.discount = 90;
		expect((await S.estimate({ ...g, fields: { duration: 6, resolution: "720p" } })).cost).toBeCloseTo(priceOf(I2V, { duration: 6 }) * 0.9, 6);
		net.priceFail = true;
		const list = await S.estimate({ ...g, fields: { duration: 10, resolution: "720p" } });
		expect(list.exact).toBe(false);
		expect(list.cost).toBeCloseTo(Number(row(I2V).base_price) * 10, 6);
		expect(empty.emptyNow().wavespeed).toBeUndefined();
	});

	test("a whole list is priced without asking WaveSpeed (live:false); a price that follows a sound's length is «from» until the sound is sent", async () => {
		log.length = 0;
		const local = await S.estimate({ kind: "video", mode: "image", model: I2V, prompt: "waves", reference_count: 1, duration_seconds: 5, live: false });
		expect(local).toEqual({ cost: Math.round(Number(row(I2V).base_price) * 5 * 1e6) / 1e6, exact: false });
		expect(log.filter((l) => l.path === "/api/v3/model/price").length).toBe(0);
		const avatar = await S.estimate({ kind: "video", mode: "avatar", model: AVATAR, prompt: "she sings", media_counts: { image: 1, audio: 1 }, reference_audio_duration_seconds: 7 });
		expect(avatar.exact).toBe(false);
		expect(avatar.cost).toBeCloseTo(Number(row(AVATAR).base_price) * 7, 6);
	});

	test("what is missing is said before anything is priced", async () => {
		expect(S.estimate({ kind: "video", mode: "image", model: I2V, prompt: "waves" })).rejects.toThrow("Pick the start frame.");
		expect(S.estimate({ kind: "image", model: EDIT, prompt: "a red hat" })).rejects.toThrow("Pick at least one reference picture.");
		expect(S.estimate({ kind: "image", model: PIC, prompt: "" })).rejects.toThrow("Describe what to generate.");
	});
});

describe("a run on WaveSpeed", () => {
	test("the model's own id, its own input names, the picture uploaded to WaveSpeed (never kie.ai); the job costs the quote", async () => {
		const photo = await picture();
		const { jobId, cost } = await S.generate({ kind: "video", mode: "image", model: I2V, prompt: "the photo comes alive", fields: { duration: 6, resolution: "720p", generate_audio: false }, media: { image: [photo] } });
		const v = await settled(jobId);
		expect(v.state).toBe("succeeded");
		expect(cost).toBeCloseTo(priceOf(I2V, { duration: 6 }), 6);
		expect(v.cost).toBeCloseTo(priceOf(I2V, { duration: 6 }), 6);
		const [post] = sent(I2V);
		expect(Object.keys(post.json ?? {}).every((k) => propsOf(I2V).includes(k))).toBe(true);
		expect(post.json).toMatchObject({ prompt: "the photo comes alive", duration: 6, resolution: "720p", generate_audio: false });
		expect(String(post.json?.image)).toMatch(/^https:\/\/files\.wavespeed\.test\/f\//);
		expect(log.some((l) => l.host === "kieai.redpandaai.co" || l.host === "api.kie.ai")).toBe(false);
	});

	test("Claude's words (prompt, from, duration, quality, options) land in the model's own inputs; the same call again is the same job", async () => {
		const photo = await picture();
		const g = { kind: "video" as const, mode: "image" as const, model: HOT, prompt: `she dances on the beach ${Date.now()}`, image_asset_ids: [photo], duration_seconds: 10, quality: "1080p", fields: { shot_type: "multi" } };
		const a = await S.generate(g, 99, { once: true });
		const b = await S.generate(g, 99, { once: true });
		expect(b.jobId).toBe(a.jobId);
		expect((await settled(a.jobId)).state).toBe("succeeded");
		// an uncensored model: its own id, the words exactly as given, nothing added
		const posts = sent(HOT);
		expect(posts.length).toBe(1);
		expect(posts[0].json).toMatchObject({ prompt: g.prompt, duration: 10, resolution: "1080p", shot_type: "multi" });
		expect(Object.keys(posts[0].json ?? {}).every((k) => propsOf(HOT).includes(k))).toBe(true);
	});

	test("a picture with reference pictures sends them under the model's own name and saves a picture", async () => {
		const photo = await picture();
		const { jobId } = await S.generate({ kind: "image", model: EDIT, prompt: "a warm sunset sky", aspect_ratio: "9:16", image_asset_ids: [photo] });
		const v = await settled(jobId);
		expect(v.state).toBe("succeeded");
		expect(v.files[0].path).toMatch(/\.png$/);
		const [post] = sent(EDIT);
		expect(post.json?.images).toEqual([expect.stringMatching(/files\.wavespeed\.test/)]);
		expect(post.json?.aspect_ratio).toBe("9:16");
	});

	test("Claude's limit is held against the final quote: a dearer price is refused before anything is sent", async () => {
		const photo = await picture();
		expect(S.generate({ kind: "video", mode: "image", model: I2V, prompt: `limit ${Date.now()}`, image_asset_ids: [photo], duration_seconds: 5 }, 0.01)).rejects.toThrow(/This now costs/);
		expect(sent(I2V).length).toBe(0);
	});
});

describe("WaveSpeed has no money left", () => {
	test("the same request runs on kie.ai's same model, the job says so with the price; the next one goes there at once", async () => {
		const photo = await picture();
		net.wsEmpty = true;
		const { jobId } = await S.generate({ kind: "video", mode: "image", model: I2V, prompt: `wind ${Date.now()}`, fields: { duration: 5 }, media: { image: [photo] } });
		const v = await settled(jobId);
		expect(v.state).toBe("succeeded");
		expect(v.model).toBe("Seedance 2.0 Mini");
		expect(v.note).toMatch(/^WaveSpeed is out of money: made on kie\.ai with Seedance 2\.0 Mini for \$\d/);
		expect(kieTasks().length).toBe(1);
		expect((kieTasks()[0].json as { model?: string }).model).toMatch(/seedance-2-mini/);
		expect(empty.emptyNow().wavespeed).toBeGreaterThan(0);
		// refused minutes ago: the next request is not sent to WaveSpeed at all
		log.length = 0;
		const next = await S.generate({ kind: "video", mode: "image", model: I2V, prompt: `rain ${Date.now()}`, fields: { duration: 5 }, media: { image: [photo] } });
		expect(next.note).toMatch(/kie\.ai/);
		expect((await settled(next.jobId)).state).toBe("succeeded");
		expect(sent(I2V).length).toBe(0);
	});

	test("an uncensored model has no kie.ai twin: it stops on WaveSpeed's balance sentence; so does any model without a kie.ai key", async () => {
		const photo = await picture();
		net.wsEmpty = true;
		const hot = await settled((await S.generate({ kind: "video", mode: "image", model: HOT, prompt: `night ${Date.now()}`, media: { image: [photo] } })).jobId);
		expect(hot.state).toBe("failed");
		// (studio/server/errors.ts still renames WaveSpeed in every server sentence: either spelling is the balance sentence)
		expect(hot.error).toMatch(/^(WaveSpeed|Lipsync service): the balance is empty/);
		expect(kieTasks().length).toBe(0);
		empty.clearEmpty("wavespeed");
		keys(true, false);
		const alone = await settled((await S.generate({ kind: "video", mode: "image", model: I2V, prompt: `alone ${Date.now()}`, media: { image: [photo] } })).jobId);
		expect(alone.state).toBe("failed");
		expect(alone.error).toMatch(/^(WaveSpeed|Lipsync service): the balance is empty/);
	});
});

describe("one resolver for a model id", () => {
	test("a WaveSpeed id is its own mode's; kie.ai's ids still map inside their family", () => {
		expect(S.resolveVideoModel(I2V, "image")).toEqual({ id: I2V });
		expect(S.resolveVideoModel(T2V, "image")).toEqual({ error: expect.stringMatching(/is a text model, not a image one\. Models for image: .*seedance-2\.0-mini\/image-to-video/) });
		expect(S.resolveVideoModel("bytedance/seedance-2-mini#text", "image")).toEqual({ id: "bytedance/seedance-2-mini#image", note: expect.stringMatching(/used its image model/) });
		expect(S.resolveVideoModel("no/such-model", "image")).toEqual({ error: expect.stringMatching(/^There is no video model «no\/such-model»/) });
	});

	test("time limits per kind; files by their bytes, not their names", () => {
		expect([S.limitSeconds("image"), S.limitSeconds("video", "text"), S.limitSeconds("video", "avatar")]).toEqual([240, 900, 1200]);
		expect(S.sniff(fs.readFileSync(PNG).subarray(0, 16))).toBe("png");
		expect(S.sniff(fs.readFileSync(MP4).subarray(0, 16))).toBe("mp4");
	});
});
