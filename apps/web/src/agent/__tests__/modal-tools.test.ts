import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { jobCenter, useJobsStore } from "@/jobs/store";
import type { TProject } from "@/project/types";

let tools: typeof import("@/agent/tools");
let point: typeof import("@/cloud/client");
let spend: typeof import("@/cloud/spend");
let runMcp: typeof import("@/mcp/run").runMcp;
beforeAll(async () => {
	await installOpenCutWasm();
	tools = await import("@/agent/tools");
	point = await import("@/cloud/client");
	spend = await import("@/cloud/spend");
	({ runMcp } = await import("@/mcp/run"));
}, 60_000);

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	spend.answerSpend("no");
	spend.useSpend.setState({ budget: null, spent: 0 });
	point.usePoint.setState({ jobs: [], status: null });
});

const localStatus = "/api/cloud/status?check=0";
const probeStatus = "/api/cloud/status?service=modal";
const modal = { configured: true, name: "Modal", backend: "modal" };
const requestUrl = (input: string | URL | Request) => typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
const stockStatus = (url: string, online = true) => url === localStatus
	? Response.json({ ...modal, connected: false })
	: url === probeStatus
		? Response.json({ ...modal, connected: online })
		: undefined;

test("the shared sound tool identifies the local CLAP model", () => {
	const description = tools.TOOL_SPECS.find((tool) => tool.function.name === "sounds_like")?.function.description;
	expect(description).toContain("local CLAP audio model");
	expect(description).not.toContain("Claude");
});

describe("the agent's generation surface", () => {
	test("ai_models and ai_generate describe the selected providers and supported video modes", () => {
		const models = tools.TOOL_SPECS.find((tool) => tool.function.name === "ai_models");
		const generate = tools.TOOL_SPECS.find((tool) => tool.function.name === "ai_generate");
		const voice = tools.TOOL_SPECS.find((tool) => tool.function.name === "generate_voice");
		expect(models?.function.description).toContain("Modal or WaveSpeed");
		expect(generate?.function.description).toContain("Modal or WaveSpeed");
		expect(JSON.stringify(generate?.function.parameters)).toContain("text | image | frames | reference");
		expect(JSON.stringify(generate?.function.parameters)).toContain("480p or 720p");
		expect(JSON.stringify(generate)).toContain("extend");
		expect(JSON.stringify(generate)).not.toMatch(/kie\.ai|Vast|1080p|motion \| edit \| avatar/);
		expect(voice?.function.description).toContain("sample-based voices");
	});

	test.each(["motion", "edit", "avatar"])("%s is refused before catalog, upload or generation", async (mode: string) => {
		const fetched: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = requestUrl(input);
			fetched.push(url);
			const status = stockStatus(url);
			if (status) return status;
			throw new Error(`unexpected request before refusal: ${url}`);
		}) as typeof fetch;
		const answer = await tools.runTool("ai_generate", JSON.stringify({ kind: "video", mode, prompt: "test" }), new AbortController().signal);
		expect(answer.ok).toBe(false);
		expect(answer.content).toContain(`video mode "${mode}" is not available on Modal yet`);
		expect(answer.content).toContain("Nothing was spent");
		expect(fetched).toEqual([localStatus, probeStatus]);
	});

	test("the first ai_models call waits for the configured Modal probe", async () => {
		const fetched: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = requestUrl(input);
			fetched.push(url);
			if (url === "/api/cloud/models/image?service=modal") return Response.json({ models: [] });
			const status = stockStatus(url);
			if (status) return status;
			throw new Error(`unexpected list request: ${url}`);
		}) as typeof fetch;
		const answer = await tools.runTool("ai_models", JSON.stringify({ kind: "image" }), new AbortController().signal);
		expect(answer.ok).toBe(true);
		expect(fetched).toEqual([localStatus, probeStatus, "/api/cloud/models/image?service=modal"]);
	});
});


test("Extend is allowed and asks for the source clip instead of a provider refusal", async () => {
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = requestUrl(input);
		const status = stockStatus(url);
		if (status) return status;
		throw new Error(`unexpected Extend request before source has been selected: ${url}`);
	}) as typeof fetch;
	const answer = await tools.runTool("ai_generate", JSON.stringify({ kind: "video", mode: "extend", prompt: "continue" }), new AbortController().signal);
	expect(answer.content).not.toContain("not available on Modal yet");
	expect(answer.content).toContain("clip");
});

async function setProject() {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "spend-project", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene],
		currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		version: 31,
	} as TProject });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
}

test("an in-flight MCP call does not assign ownership to a manual or mirrored job", async () => {
	await setProject();
	const notes = "A synthetic note";
	const submitted = Promise.withResolvers<void>();
	const saved = Promise.withResolvers<Response>();
	globalThis.fetch = ((input: string | URL | Request) => {
		if (requestUrl(input) !== "/api/mcp/notes") throw new Error(`unexpected request: ${requestUrl(input)}`);
		submitted.resolve();
		return saved.promise;
	}) as typeof fetch;
	const call = runMcp("project", { action: "notes", notes }, { page: "editor", agent: tools, signal: new AbortController().signal });
	const manual = "fixture-manual-job";
	const mirrored = "fixture-mirrored-job";
	const known = "fixture-known-job";
	try {
		await Promise.race([submitted.promise, call.then((answer) => { throw new Error(answer.content); })]);
		jobCenter.start({ id: manual, kind: "export", title: "Manual export" });
		jobCenter.upsert(mirrored, { kind: "other", title: "Existing generation" });
		jobCenter.start({ id: known, kind: "voice", title: "Explicit owner", by: "claude" });
		const owner = (id: string) => useJobsStore.getState().jobs.find((job) => job.id === id)?.by;
		expect([owner(manual), owner(mirrored), owner(known)]).toEqual([undefined, undefined, "claude"]);
	} finally {
		saved.resolve(Response.json({ notes, castMedia: {} }));
		for (const id of [manual, mirrored, known]) jobCenter.remove(id);
		await call;
	}
	expect((await call).content).toContain("Brief kept");
});

const approval = { maxUsd: 0.08, forecast: 0.012, account: "a".repeat(64) };
const generated = { jobId: "fixture-job", backend: "modal", cost: approval.forecast };

function mockGeneration(reuse = false) {
	const requests: Record<string, unknown>[] = [];
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = requestUrl(input);
		const status = stockStatus(url, !reuse);
		if (status) return status;
		if (url === "/api/cloud/models/image?service=modal") return Response.json({ models: [{ id: "fixture-model", title: "Fixture", default: true }] });
		if (url.startsWith("/api/mcp/budget?")) return Response.json({ capped: true, left: 0.03, budget: 0.03 });
		if (url === "/api/cloud/generate") {
			const request = JSON.parse(String(init?.body));
			requests.push(request);
			if (reuse) return Response.json({ ...generated, same: { state: "running" } });
			return request.approvalAccount ? Response.json(generated) : Response.json({ approval });
		}
		if (url === "/api/cloud/job/fixture-job") return Response.json({ state: "failed", files: [], error: "Fixture job ended." });
		throw new Error(`unexpected generation request: ${url}`);
	}) as typeof fetch;
	return requests;
}

const runImage = () => tools.runTool("ai_generate", JSON.stringify({ kind: "image", prompt: "Test card" }), new AbortController().signal);

test.each(["no", "once"] as const)("agent Modal quote uses the real cap and answers %s", async (answer) => {
	await setProject();
	const requests = mockGeneration();
	const run = runImage();
	for (let i = 0; i < 40 && !spend.useSpend.getState().ask; i++) await Bun.sleep(10);
	const ask = spend.useSpend.getState().ask;
	expect(ask).toMatchObject({ cost: approval.maxUsd, forecast: approval.forecast });
	expect(requests).toHaveLength(1);
	expect(requests[0]).toMatchObject({ backend: "modal", confirmModal: true });
	expect(requests[0]).not.toHaveProperty("allowed");
	spend.answerSpend(answer);
	const result = await run;
	if (answer === "once") {
		expect(requests).toHaveLength(2);
		expect(requests[1]).toMatchObject({ allowed: approval.maxUsd, approvalAccount: approval.account });
	} else {
		expect(requests).toHaveLength(1);
		expect(result.content).toContain("Nothing was spent");
	}
});

test("the existing session budget uses the exact cap without a second prompt", async () => {
	await setProject();
	const requests = mockGeneration();
	spend.useSpend.setState({ budget: 0.10, spent: 0.01 });
	await runImage();
	expect(spend.useSpend.getState().ask).toBeNull();
	expect(spend.useSpend.getState().spent).toBeCloseTo(0.09);
	expect(requests).toHaveLength(2);
	expect(requests[1]).toMatchObject({ allowed: approval.maxUsd, approvalAccount: approval.account });
});

test("the exact cap is checked against the MCP project's budget before consent or dispatch", async () => {
	await setProject();
	const requests = mockGeneration();
	const { asClaude } = await import("@/mcp/context");
	const result = await asClaude("ai_generate", runImage);
	expect(result.ok).toBe(false);
	expect(result.content).toContain("more than this video's budget");
	expect(spend.useSpend.getState().ask).toBeNull();
	expect(requests).toHaveLength(1);
});

test("an accepted job can reattach without a new quote or spend prompt", async () => {
	await setProject();
	const requests = mockGeneration(true);
	const { asClaude } = await import("@/mcp/context");
	const result = await asClaude("ai_generate", runImage);
	expect(result.content).toContain("Fixture job ended");
	expect(spend.useSpend.getState().ask).toBeNull();
	expect(requests).toHaveLength(1);
	expect(requests[0]).not.toHaveProperty("allowed");
});

test.each([
	["image", "refusal"],
	["image", "approval"],
	["video", "refusal"],
	["video", "approval"],
	["image", "approval after switching timelines"],
] as const)("MCP WaveSpeed %s uses the quoted provider and account with %s", async (kind, outcome) => {
	await setProject();
	const wave = { configured: true, name: "WaveSpeed", backend: "wavespeed" };
	const quote = { cost: 0.042, exact: true, account: "b".repeat(64) };
	const model = { id: `wavespeed/${kind}`, title: "Fixture", default: true, api: "wavespeed" };
	const catalog = kind === "video" ? "/api/cloud/models/video?mode=text&service=wavespeed" : "/api/cloud/models/image?service=wavespeed";
	const quotes: Record<string, unknown>[] = [];
	const submissions: Record<string, unknown>[] = [];
	let balanceChecked = false;
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = requestUrl(input);
		if (url === localStatus) return Response.json({ ...wave, connected: false });
		if (url === "/api/cloud/status?service=wavespeed") {
			balanceChecked = true;
			return Response.json({ ...wave, connected: true, balance: 12 });
		}
		if (url === "/api/services" || url === "/api/services/modal") return Response.json({});
		if (url === catalog) return Response.json({ models: [model] });
		if (url.startsWith("/api/mcp/budget?")) return Response.json({ capped: true, left: 0.10, budget: 0.10 });
		if (url === "/api/cloud/estimate-variant") {
			quotes.push(JSON.parse(String(init?.body)));
			return Response.json(quote);
		}
		if (url === "/api/cloud/generate") {
			submissions.push(JSON.parse(String(init?.body)));
			return Response.json({ jobId: "wave-fixture", backend: "wavespeed", cost: quote.cost });
		}
		if (url === "/api/cloud/job/wave-fixture") return Response.json({ state: "failed", files: [], error: "Fixture job ended." });
		throw new Error(`unexpected WaveSpeed request: ${url}`);
	}) as typeof fetch;

	const prompt = "A synthetic card for the WaveSpeed consent test";
	const action = runMcp("generate", { kind, prompt, place: false }, { page: "editor", agent: tools, signal: new AbortController().signal });
	for (let i = 0; i < 80 && !spend.useSpend.getState().ask; i++) await Bun.sleep(10);
	const ask = spend.useSpend.getState().ask;
	if (!ask) throw new Error((await action).content);
	expect(balanceChecked).toBe(true);
	expect(ask).toMatchObject({ cost: quote.cost, prompt });
	expect(ask.what).toContain("WaveSpeed");
	expect(quotes).toEqual([expect.objectContaining({ kind, model: model.id, backend: "wavespeed", prompt })]);
	expect(submissions).toHaveLength(0);

	if (outcome === "approval after switching timelines") {
		const { EditorCore } = await import("@/core");
		const { buildDefaultScene } = await import("@/timeline/scenes");
		const { scenes } = EditorCore.getInstance();
		const next = buildDefaultScene({ name: "Second timeline", isMain: false });
		scenes.setScenes({ scenes: [...scenes.getScenes(), next], activeSceneId: next.id });
		expect(scenes.getActiveScene().id).toBe(next.id);
	}
	spend.answerSpend(outcome === "refusal" ? "no" : "once");
	const result = await action;
	if (outcome !== "approval") {
		expect(result.ok).toBe(false);
		expect(result.content).toContain("Nothing was spent");
		if (outcome === "approval after switching timelines") expect(result.content).toContain("timeline changed");
		expect(submissions).toHaveLength(0);
	} else {
		expect(result.content).toContain("Fixture job ended");
		expect(submissions).toEqual([expect.objectContaining({
			kind,
			model: model.id,
			backend: "wavespeed",
			allowed: quote.cost,
			approvalAccount: quote.account,
		})]);
	}
});

test.each(["no", "once"] as const)("agent voice sends the quoted ceiling and account only after consent: %s", async (answer) => {
	await setProject();
	const quote = { usd: 0.019, forecast: 0.008, account: approval.account };
	const submissions: Record<string, unknown>[] = [];
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = requestUrl(input);
		if (url === "/api/fal/status") return Response.json({ modal: true, backend: "modal", choices: {}, models: [], kie: { key: false }, argo: { key: false } });
		if (url === "/api/ondevice/status") return Response.json({ models: [] });
		if (url === "/api/studio/settings") return Response.json({ settings: {}, voices: [], tools: {} });
		if (url === "/api/studio/quote/generate-voice") return Response.json(quote);
		if (url === "/api/studio/jobs/generate-voice") {
			submissions.push(JSON.parse(String(init?.body)));
			return Response.json({ id: "speech-job", status: "failed", error: "Fixture job ended", stages: [] });
		}
		if (url === "/api/studio/jobs/speech-job") return Response.json({ id: "speech-job", status: "failed", error: "Fixture job ended", stages: [] });
		throw new Error(`unexpected voice request: ${url}`);
	}) as typeof fetch;
	const action = tools.runTool("generate_voice", JSON.stringify({ text: "The test voice asks before sending.", speaker: "own:ryan", place: false }), new AbortController().signal);
	for (let i = 0; i < 80 && !spend.useSpend.getState().ask; i++) await Bun.sleep(10);
	if (!spend.useSpend.getState().ask) throw new Error((await action).content);
	expect(spend.useSpend.getState().ask).toMatchObject({ cost: quote.usd, forecast: quote.forecast });
	expect(submissions).toHaveLength(0);
	spend.answerSpend(answer);
	const result = await action;
	if (answer === "no") {
		expect(result.content).toContain("Nothing was spent");
		expect(submissions).toHaveLength(0);
	} else {
		expect(submissions).toEqual([expect.objectContaining({ maxUsd: quote.usd, expectedAccount: quote.account })]);
	}
});
