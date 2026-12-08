import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { MODAL_TTS } from "@/modal/models";
import { PAID_QWEN_TTS, PAID_SYNC_2, PAID_SYNC_3 } from "@/wavespeed/paid-speech";

const MODAL_LIP = "modal/tbdub-teacher";
const PROJECT = "planned-speech";
let backend: "modal" | "wavespeed" = "modal";
let funds = 1;
let calls: string[] = [];
let duringEstimate: (() => void) | undefined;
let M: typeof import("../money");
let core: typeof import("@/core");
let points: typeof import("@/cloud/client").usePoint;
let fal: typeof import("@/fal/client").useFal;
let studio: typeof import("@/studio/client/studio-store").useStudioStore;
const realFetch = globalThis.fetch;

function fetchLocally(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://studio.invalid");
	const method = init?.method ?? "GET";
	calls.push(`${method} ${url.pathname}${url.search}`);
	if (url.origin !== "http://studio.invalid") throw new Error(`Unexpected network request: ${method} ${url}`);
	if (url.pathname === "/api/cloud/estimate" && method === "POST" && duringEstimate) {
		const input = JSON.parse(String(init?.body));
		expect(input).toMatchObject({ backend: "wavespeed", live: false });
		duringEstimate();
		return Promise.resolve(Response.json({ cost: 0.015 }));
	}
	if (method !== "GET") throw new Error(`Unexpected network request: ${method} ${url}`);
	const ok = (body: unknown) => Promise.resolve(Response.json(body));
	switch (url.pathname) {
		case "/api/mcp/budget":
			return ok({ limit: 1, budget: 1, own: false, spent: 0, left: 1, byApi: {}, steps: [], mode: "balance", capped: false });
		case "/api/cloud/status": {
			const service = url.searchParams.get("service") ?? backend;
			return ok({ backend: service, configured: true, connected: true, ...(service === "wavespeed" && { balance: funds }) });
		}
		case "/api/fal/status":
			return ok({ backend, key: true, modal: true, wavespeed: true, choices: backend === "wavespeed" ? { tts: PAID_QWEN_TTS, lipsync: PAID_SYNC_2 } : { tts: MODAL_TTS, lipsync: MODAL_LIP }, models: [], kie: { key: false }, argo: { key: false } });
		case "/api/cloud/models/image":
			expect(url.searchParams.get("service")).toBe("wavespeed");
			return ok({ models: [{ id: "image-for-pricing", api: "wavespeed", title: "Test picture", default: true }] });
		case "/api/services":
			return ok({ keyRows: [], jobs: [], project: null, live: {} });
		case "/api/services/modal":
			return ok({ configured: true, credentials: true, ready: true });
		default:
			throw new Error(`Unexpected network request: ${method} ${url}`);
	}
}

beforeAll(async () => {
	globalThis.fetch = fetchLocally as typeof fetch;
	await installOpenCutWasm();
	core = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({ project: { metadata: { id: PROJECT, name: PROJECT, createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [scene], currentSceneId: scene.id, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }, version: 31 } as never });
	({ usePoint: points } = await import("@/cloud/client"));
	({ useFal: fal } = await import("@/fal/client"));
	({ useStudioStore: studio } = await import("@/studio/client/studio-store"));
	M = await import("../money");
}, 60_000);

beforeEach(() => {
	backend = "wavespeed";
	funds = 1;
	calls = [];
	duringEstimate = undefined;
	points.setState({ status: null });
	fal.setState({ status: null });
	studio.getState().patch(PROJECT, { model: "" });
});

afterAll(() => {
	core?.EditorCore.reset();
	points?.setState({ status: null });
	fal?.setState({ status: null });
	globalThis.fetch = realFetch;
});

test("price_plan lists the generation service's current speech and lipsync models on a cold client", async () => {
	const voice = await M.pricePlan({ kind: "voice" });
	expect(voice).toContain("voice models on WaveSpeed");
	expect(voice).toContain(PAID_QWEN_TTS);
	expect(voice).not.toContain(MODAL_TTS);
	const lip = await M.pricePlan({ kind: "lipsync" });
	expect(lip).toContain("lipsync models on WaveSpeed");
	expect(lip).toContain(PAID_SYNC_2);
	expect(lip).not.toContain(MODAL_LIP);
	expect(calls).toContain("GET /api/fal/status");
});

test("rechecks speech routing after switching away from the cached Modal status", async () => {
	backend = "modal";
	points.setState({ status: { connected: true, backend } });
	await fal.getState().refresh();
	expect(fal.getState().status?.backend).toBe("modal");
	backend = "wavespeed";
	calls = [];
	const plan = await M.pricePlan({ items: [{ kind: "voice", chars: 200 }] });
	expect(plan).toContain("voice ×1 · Qwen3 TTS · WaveSpeed (WaveSpeed)");
	expect(plan).toContain("WaveSpeed can take it");
	expect(calls).toContain("GET /api/fal/status");
	expect(calls.some((call) => call.startsWith("GET /api/cloud/status?") && call.includes("service=wavespeed"))).toBe(true);
});

test("checks a combined lip and voice estimate against WaveSpeed credits", async () => {
	funds = 0.255;
	const plan = await M.pricePlan({ items: [{ kind: "lipsync", duration: 4.2, chars: 200 }] });
	expect(plan).toContain("Sync Lipsync 2 (WaveSpeed)");
	expect(plan).toContain("+ the voice ≈ $0.01");
	expect(plan).toContain("Total $0.26");
	expect(plan).toContain("Can't run on WaveSpeed");
	expect(plan).not.toContain("Can't run on Modal");
});

test("quotes the picked Lipsync draft and rejects models from the other provider", async () => {
	studio.getState().patch(PROJECT, { model: PAID_SYNC_3 });
	const plan = await M.pricePlan({ items: [
		{ kind: "lipsync", duration: 4.2 },
		{ kind: "lipsync", duration: 4.2, model: MODAL_LIP },
		{ kind: "voice", chars: 200, model: MODAL_TTS },
	] });
	expect(plan).toContain("Sync Lipsync 3 (WaveSpeed)");
	expect(plan).toContain(`lipsync: no model "${MODAL_LIP}" on WaveSpeed`);
	expect(plan).toContain(`voice: no model "${MODAL_TTS}" on WaveSpeed`);
	expect(plan).toContain("Some items can't be priced");
});

test("keeps both speech picks if Settings changes during another estimate", async () => {
	backend = "modal";
	const modalStatus = await fal.getState().refresh();
	backend = "wavespeed";
	duringEstimate = () => {
		backend = "modal";
		fal.setState({ status: modalStatus });
	};
	const plan = await M.pricePlan({ items: [{ kind: "image" }, { kind: "lipsync", duration: 4.2, chars: 200 }] });
	expect(plan).toContain("Test picture [image-for-pricing] (WaveSpeed)");
	expect(plan).toContain("Sync Lipsync 2 (WaveSpeed)");
	expect(plan).toContain("+ the voice ≈ $0.01");
	expect(plan).toContain("Total $0.275");
	expect(fal.getState().status?.backend).toBe("modal");
});

test("a Modal session rejects a named WaveSpeed model before estimating it", async () => {
	backend = "modal";
	const listing = await M.pricePlan({ kind: "voice", model: PAID_QWEN_TTS });
	expect(listing).toContain(`No voice model "${PAID_QWEN_TTS}" on Modal`);
	const plan = await M.pricePlan({ items: [{ kind: "lipsync", duration: 4.2, model: PAID_SYNC_2 }] });
	expect(plan).toContain(`lipsync: no model "${PAID_SYNC_2}" on Modal`);
	expect(plan).toContain("Total $0 (estimate)");
});
