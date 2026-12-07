// MCP money against Modal stand-ins: connection and daily-cap status, local catalog estimates, the project's budget,
// recent-refusal holds and one spend record per generation. No real deployment, network request or paid job is touched.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

const modal = { connected: true, error: null as string | null, spent: 0.125, limit: 0.8, empty: null as number | null };

type Budget = { limit: number; budget: number; own: boolean; spent: number; left: number; byApi: Record<string, number>; steps: unknown[]; mode?: string; capped?: boolean };
let budget: Budget;
const posted: Array<Record<string, unknown>> = [];
const fetched: string[] = [];
const estimates: Array<Record<string, unknown>> = [];
const T2V = "modal/h3-video-quick/text";
const I2V = "modal/h3-video-quick/image";
const OTHER_I2V = "modal/h3-video/image";
const model = (id: string, usd = 0.0216, extra: Record<string, unknown> = {}) => ({ id, title: id.split("/").slice(-2).join(" "), api: "modal", usd, limits: { supported_durations_seconds: [5, 10], supported_qualities: ["480p", "720p"], supported_aspect_ratios: ["9:16"] }, ...extra });
const realFetch = globalThis.fetch;

function stand(input: string | URL | Request, init?: RequestInit): Promise<Response> {
	const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
	fetched.push(url);
	const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
	if (url.startsWith("/api/mcp/budget")) {
		if (init?.method === "POST") posted.push(JSON.parse(String(init.body)));
		return ok(budget);
	}
	if (url.startsWith("/api/cloud/status")) return ok({ connected: modal.connected, name: "Modal", error: modal.error });
	if (url.startsWith("/api/services/modal")) return ok({ configured: modal.connected, credentials: true, ready: modal.connected, spent: modal.spent, limit: modal.limit });
	if (url === "/api/services") return ok({ keyRows: [], jobs: [], project: null, live: {}, empty: modal.empty ? { modal: { since: modal.empty, held: true } } : {} });
	if (url.startsWith("/api/cloud/models/video")) {
		const q = new URL(url, "http://x").searchParams;
		const mode = q.get("mode") ?? "text";
		const models = mode === "image"
			? [model(I2V, 0.0216, { default: true, fields: [{ name: "prompt", role: "prompt", type: "string", required: true }, { name: "first_frame", role: "image", type: "string", required: true }, { name: "duration", role: "duration", type: "integer", required: false, default: 5, min: 4, max: 15 }, { name: "resolution", role: "resolution", type: "string", required: false, default: "720p", options: ["480p", "720p"] }] }), model(OTHER_I2V, 0.03)]
			: [model(T2V, 0.0216, { default: true })];
		const named = q.get("model");
		const resolved = named === T2V && mode === "image" ? { error: `${T2V} is a text model, not an image one. Models for image: ${I2V}` } : named ? { id: named } : undefined;
		return ok({ models, ...(resolved ? { resolved } : {}) });
	}
	if (url.startsWith("/api/cloud/estimate")) {
		const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
		estimates.push(body);
		const other = String(body.model) === OTHER_I2V;
		return ok({ cost: (other ? 0.03 : 0.0216) * (typeof body.duration_seconds === "number" ? body.duration_seconds : 5), exact: false });
	}
	return ok({});
}

let M: typeof import("../money");
let core: typeof import("@/core");
beforeAll(async () => {
	globalThis.fetch = stand as unknown as typeof fetch;
	await installOpenCutWasm();
	core = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({ project: { metadata: { id: "p1", name: "p1", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [scene], currentSceneId: scene.id, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }, version: 31 } as never });
	M = await import("../money");
}, 60_000);

afterAll(() => {
	core?.EditorCore.reset();
	globalThis.fetch = realFetch;
});

beforeEach(() => {
	modal.connected = true;
	modal.error = null;
	modal.spent = 0.125;
	modal.limit = 0.8;
	modal.empty = null;
	posted.length = 0;
	fetched.length = 0;
	estimates.length = 0;
	budget = { limit: 1, budget: 1, own: false, spent: 0, left: 1, byApi: {}, steps: [], mode: "balance", capped: false };
});

describe("Modal status and the connector budget", () => {
	test("price_plan reports today's spend and cap, never legacy media balances", async () => {
		budget.spent = 0.4;
		budget.left = 0.6;
		budget.byApi = { modal: 0.4 };
		const text = await M.pricePlan({});
		expect(text).toMatch(/^Spent: this video: \$0\.40 spent \(Modal \$0\.40\)/);
		expect(text).toContain("Balances: Modal connected · pay as you go · $0.125 today · daily cap $0.80");
		expect(text).not.toMatch(/WaveSpeed|kie\.ai|Vast|fal\.ai/);
		expect(fetched.some((url) => url.startsWith("/api/fal/"))).toBe(false);
	});

	test("balance mode has no per-video cap; a project-named budget still caps the step", async () => {
		budget = { ...budget, budget: 1, left: 0, capped: false };
		await expect(M.gate("a 5 s video", 0.6, "modal")).resolves.toBeDefined();
		budget = { ...budget, own: true, budget: 3, left: 0.62, capped: true };
		await expect(M.gate("a 5 s video", 0.7, "modal")).rejects.toThrow(/more than this video's budget has left/);
	});

	test("a disconnected deployment stops before upload and no other provider is substituted", async () => {
		modal.connected = false;
		modal.error = "Modal health check failed";
		await expect(M.gate("a 5 s video", 0.1, "modal")).rejects.toThrow(/Not run: Modal is not connected.*Modal health check failed/);
		const plan = await M.pricePlan({ items: [{ kind: "video", mode: "image", model: "cheapest", duration: 5 }] });
		expect(plan).toContain("Can't run on Modal (not connected)");
		expect(plan).not.toMatch(/Go ahead|another provider/i);
	});

	test("a recent Modal refusal is visible and again:true is the explicit recheck", async () => {
		modal.empty = new Date(2026, 10, 10, 2, 9).getTime();
		expect(await M.pricePlan({})).toContain("Modal: EMPTY (refused 02:09) — Modal models blocked");
		await expect(M.gate("a 5 s video", 0.1, "modal")).rejects.toThrow(/Modal: EMPTY.*Nothing was spent/);
		await expect(M.gate("a 5 s video", 0.1, "modal", undefined, true)).resolves.toBeDefined();
	});
});

describe("Modal catalog estimates", () => {
	test("model lists show only supported qualities and Modal schema inputs", async () => {
		const text = await M.pricePlan({ kind: "video", mode: "image", model: I2V });
		expect(fetched.some((url) => url.startsWith("/api/cloud/models/video?mode=image"))).toBe(true);
		expect(text).toContain("takes (* = needed; [x] = its default): prompt*, first_frame*, duration 4–15 [5], resolution 480p|720p [720p]");
		expect(text).toContain("generate {options:{name: value}}");
		expect(text).not.toMatch(/1080p|WaveSpeed|kie\.ai|fal\.ai/);
	});

	test("cheapest uses only local estimates and returns the cheapest compatible Modal model", async () => {
		const text = await M.pricePlan({ items: [{ kind: "video", mode: "image", model: "cheapest", duration: 5 }] });
		expect(text).toContain(`[${I2V}] (Modal)`);
		expect(text).toContain("Total $0.108 (estimate)");
		expect(text).toContain("Modal can take it");
		expect(estimates).toHaveLength(2);
		expect(estimates.every((input) => input.live === false)).toBe(true);
	});

	test("a model of another video mode is refused instead of silently substituted", async () => {
		const text = await M.pricePlan({ items: [{ kind: "video", mode: "image", model: T2V, duration: 5 }] });
		expect(text).toContain("is a text model, not an image one");
		expect(text).toContain("Some items can't be priced");
		expect(estimates).toHaveLength(0);
	});
});

describe("measured spend", () => {
	test("charged names Modal and the job, so a returned result is counted once", async () => {
		const line = await M.charged("a 5 s video", 0.108, "modal", "gen-modal-123");
		expect(line).toContain("charged $0.108 on Modal");
		expect((posted[0]?.spend as { job?: string; api?: string })).toMatchObject({ job: "gen-modal-123", api: "modal" });
	});
});
