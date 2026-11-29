// Settings → Services as two lists (WISHES 101): the keys, the defaults, a project's own picks, and the three defects of
// the 27.11 map (the WaveSpeed key never reaching serviceKey, stale «needs a … key» names, no Russian for the key rows).
import { afterAll, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-defaults-test-"));
process.env.LIPSYNC_HOME = home;
process.env.STUDIO_TEST = "1";
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

const g = globalThis as { __gaziyavWsKey?: string | null; __gaziyavKieKey?: string | null };
const TURBO = "minimax/speech-2.6-turbo";
const HD = "minimax/speech-2.6-hd";

beforeEach(async () => {
	const { setServiceKeysForTests } = await import("../services");
	const { setProjectScope } = await import("../../project-scope");
	setServiceKeysForTests(null);
	setProjectScope(null);
	g.__gaziyavWsKey = null;
});

test("defect a: the WaveSpeed key the app handed over is the key serviceKey() sees", async () => {
	const { serviceKey, keysView } = await import("../services");
	expect(serviceKey("wavespeed")).toBe("");
	g.__gaziyavWsKey = "ws-0123456789abcdef";
	expect(serviceKey("wavespeed")).toBe("ws-0123456789abcdef");
	const view = keysView();
	expect(Object.keys(view)).toEqual(["wavespeed", "kie", "pexels", "pixabay", "brave", "tavily", "keenable", "huggingface"]);
	expect(view.wavespeed).toEqual({ key: true, hint: "…cdef" });
	const { checkService } = await import("../check");
	g.__gaziyavWsKey = null;
	expect((await checkService("wavespeed")).state).toBe("nokey");
});

test("API keys: eight rows in one order (the Hugging Face key opens the gated own-card weights), a balance only where the service reports one", async () => {
	const { keyRows } = await import("../defaults");
	const rows = keyRows();
	expect(rows.map((r) => r.id)).toEqual(["wavespeed", "kie", "pexels", "pixabay", "brave", "tavily", "keenable", "huggingface"]);
	expect(rows.filter((r) => r.balance).map((r) => r.id)).toEqual(["wavespeed", "kie"]);
	expect(rows.find((r) => r.id === "keenable")?.keyless).toBe(true);
});

test("Defaults: one row per job in one order; every option cheapest first with its price", async () => {
	const { jobRows } = await import("../defaults");
	const { modelsFor } = await import("@/fal/models");
	const rows = jobRows();
	const ids: string[] = rows.map((r) => r.id);
	const order: string[] = ["image", "video", "tts", "clone", "lipsync", "llm", "image-search", "video-search", "web-search"];
	expect(ids).toEqual(order.filter((id) => ids.includes(id)));
	for (const must of ["tts", "lipsync", "image", "video", "web-search"]) expect(ids).toContain(must as never);
	// a saved row of the removed face swap is not a job any more (WISHES 121)
	expect(ids).not.toContain("faceswap" as never);
	for (const r of rows) expect(r.options.length > 1 || r.services.length > 1).toBe(true);
	const tts = rows.find((r) => r.id === "tts");
	expect(tts?.options.map((o) => o.id)).toEqual(modelsFor("tts").map((m) => m.id));
	// pictures: WaveSpeed's own generators beside kie.ai's, priced, cheapest first
	const image = rows.find((r) => r.id === "image");
	expect(image?.options.some((o) => o.api === "wavespeed")).toBe(true);
	expect(image?.options.some((o) => o.api === "kie")).toBe(true);
	const rates = (image?.options ?? []).map((o) => o.price?.usd ?? Number.POSITIVE_INFINITY);
	expect(rates).toEqual([...rates].sort((a, b) => a - b));
});

test("defect b: an option says the key of its own service (kie.ai, WaveSpeed), greyed until it is in", async () => {
	const { jobRows } = await import("../defaults");
	const { KEY_NAMES, keyOfApi } = await import("@/settings/jobs");
	const image = jobRows().find((r) => r.id === "image");
	const kie = image?.options.find((o) => o.api === "kie");
	const ws = image?.options.find((o) => o.api === "wavespeed");
	expect(KEY_NAMES[kie?.needs ?? ""]).toBe("kie.ai");
	expect(KEY_NAMES[ws?.needs ?? ""]).toBe("WaveSpeed");
	expect(ws?.usable).toBe(false);
	expect(KEY_NAMES[keyOfApi("own")]).toBe("Vast.ai");
	g.__gaziyavWsKey = "ws-0123456789abcdef";
	expect(jobRows().find((r) => r.id === "image")?.options.find((o) => o.api === "wavespeed")?.usable).toBe(true);
});

test("a project's pick runs for that project only; Settings' file never takes it", async () => {
	const { chooseModel, globalChoices, modelFor } = await import("@/fal/server");
	const { setProjectScope } = await import("../../project-scope");
	const { validPicks, jobRows } = await import("../defaults");
	const { chosen, setServiceKeysForTests } = await import("../services");
	chooseModel("tts", TURBO);
	setProjectScope({ projectId: "p1", picks: validPicks({ tts: HD, "web-search": "brave:web", lipsync: TURBO, bogus: "x" }) });
	expect(modelFor("tts").id).toBe(HD);
	// the clone follows the voice model's platform
	expect(modelFor("clone").id).toBe("minimax/voice-clone");
	// a voice model is not a lipsync option, an unknown job is nothing
	expect(modelFor("lipsync").id).not.toBe(TURBO);
	expect(globalChoices().tts).toBe(TURBO);
	const tts = jobRows().find((r) => r.id === "tts");
	expect(tts?.app).toBe(TURBO);
	expect(tts?.project).toBe(HD);
	// a search pick without its key runs Gaziyav's way; with it, the pick
	setServiceKeysForTests({});
	expect(chosen("web-search").id).toBe("gaziyav");
	setServiceKeysForTests({ brave: "k".repeat(12) });
	expect(chosen("web-search").id).toBe("brave:web");
	setServiceKeysForTests(null);
	// a change of Settings while a project is open stays Settings'
	chooseModel("lipsync", "bytedance/latentsync");
	const saved = JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")) as { falModels: Record<string, string> };
	expect(saved.falModels.tts).toBe(TURBO);
	// the second project (no picks) and the projects page follow Settings
	setProjectScope({ projectId: "p2", picks: {} });
	expect(modelFor("tts").id).toBe(TURBO);
	setProjectScope(null);
	expect(modelFor("tts").id).toBe(TURBO);
});

test("a picture default is where the generator starts (project over Settings)", async () => {
	const { genDefault, jobOptions, setDefault, validPicks } = await import("../defaults");
	const { setProjectScope } = await import("../../project-scope");
	const ws = jobOptions("image").filter((o) => o.api === "wavespeed");
	setDefault("image", ws[0].id);
	expect(genDefault("image")).toBe(ws[0].id);
	setProjectScope({ projectId: "p1", picks: validPicks({ image: ws[1].id }) });
	expect(genDefault("image")).toBe(ws[1].id);
	setProjectScope(null);
	expect(genDefault("image")).toBe(ws[0].id);
	expect(() => setDefault("image", "no/such-model")).toThrow();
});

test("Voice clone picks the voice model's platform", async () => {
	const { setDefault, appPick } = await import("../defaults");
	const { chooseModel } = await import("@/fal/server");
	chooseModel("tts", "wavespeed-ai/qwen3-tts/text-to-speech");
	expect(appPick("clone")).toBe("wavespeed-ai/qwen3-tts/voice-clone");
	setDefault("clone", "minimax/voice-clone");
	expect(appPick("tts").startsWith("minimax/")).toBe(true);
	expect(appPick("clone")).toBe("minimax/voice-clone");
	chooseModel("tts", HD);
	setDefault("clone", "minimax/voice-clone");
	expect(appPick("tts")).toBe(HD);
});

test("defect c: every word of the two lists has its Russian line", async () => {
	const { RU } = await import("@/i18n/ru");
	const words = [
		"API keys", "Defaults", "Works", "Refused", "No money left", "No answer", "No key", "Saved", "Checking…", "Paste", "Replace", "Remove",
		"Paste the key", "Get a key", "Where to get the key", "Balance", "no key needed; a key lifts limits", "That doesn't look like a whole key. Copy it again.",
		"{name} key", "Remove the {provider} key?", "Spent so far: {usd}", "needs a {api} key", "own card", "As in Settings: {name}", "from {price}", "free",
		"Confirm spending above", "Voice", "Voice clone", "Lipsync", "Pictures", "Video", "Text", "Picture search", "Video search", "Web search", "Services",
	];
	expect(words.filter((w) => !RU[w])).toEqual([]);
});

test("WISHES 122: a job's first choice is its service — WaveSpeed, kie.ai, own card in one order, each with its start", async () => {
	const { jobRows, jobService } = await import("../defaults");
	const { optionsOfService, rowService, startOfService } = await import("@/settings/jobs");
	g.__gaziyavWsKey = "ws-0123456789abcdef";
	const rows = jobRows();
	const image = rows.find((r) => r.id === "image");
	expect(image?.services.map((s) => s.id)).toEqual(["wavespeed", "kie", "own"]);
	// the own card is named even without its key, greyed: it needs the Vast.ai key and has nothing to start on yet
	const own = image?.services.find((s) => s.id === "own");
	expect(own?.needs).toBe("vast");
	const { hasOwnKey } = await import("@/owngpu/provider");
	expect(own?.usable).toBe(hasOwnKey());
	if (!own?.usable) expect(own?.start).toBeNull();
	else expect(image?.options.find((o) => o.id === own.start)?.api).toBe("own");
	// with the WaveSpeed key Pictures runs on WaveSpeed, and the service's start is one of its own models
	expect(image?.service).toBe("wavespeed");
	expect(rowService(image as never)).toBe("wavespeed");
	expect(jobService("image")).toBe("wavespeed");
	const ws = image?.services.find((s) => s.id === "wavespeed");
	expect(optionsOfService(image?.options ?? [], "wavespeed").some((o) => o.id === ws?.start)).toBe(true);
	// kie.ai's start is kie.ai's cheapest priced model
	const kie = image?.services.find((s) => s.id === "kie");
	expect(image?.options.find((o) => o.id === kie?.start)?.api).toBe("kie");
	// the current pick stays when it is of the service asked for
	expect(startOfService(image as never, "wavespeed", image?.app)).toBe(image?.app ?? "");
	// voices: WaveSpeed and the own card only (kie.ai makes no voices)
	expect(rows.find((r) => r.id === "tts")?.services.map((s) => s.id)).toEqual(["wavespeed", "own"]);
	// the searches: their services from the registry, Gaziyav's keyless way first
	expect(rows.find((r) => r.id === "web-search")?.services[0]?.id).toBe("gaziyav");
});

test("WISHES 122: picking another service's model moves the job there (Settings and a project apart)", async () => {
	const { jobRows, jobService, setDefault, validPicks } = await import("../defaults");
	const { setProjectScope } = await import("../../project-scope");
	g.__gaziyavWsKey = "ws-0123456789abcdef";
	g.__gaziyavKieKey = "kie-0123456789abcdef";
	const image = jobRows().find((r) => r.id === "image");
	const kieStart = image?.services.find((s) => s.id === "kie")?.start as string;
	const wsStart = image?.services.find((s) => s.id === "wavespeed")?.start as string;
	setDefault("image", wsStart);
	expect(jobService("image")).toBe("wavespeed");
	setProjectScope({ projectId: "p1", picks: validPicks({ image: kieStart }) });
	expect(jobService("image")).toBe("kie");
	const row = jobRows().find((r) => r.id === "image");
	expect(row?.service).toBe("wavespeed");
	expect(row?.projectService).toBe("kie");
	setProjectScope({ projectId: "p2", picks: {} });
	expect(jobService("image")).toBe("wavespeed");
	setProjectScope(null);
	setDefault("image", kieStart);
	expect(jobService("image")).toBe("kie");
	g.__gaziyavKieKey = null;
});

test("WISHES 122 (4): WaveSpeed out of money moves pictures and video to kie.ai, and the row says so", async () => {
	const { jobRows, movesToKie, setDefault } = await import("../defaults");
	const empty = await import("@/ai/empty");
	g.__gaziyavWsKey = "ws-0123456789abcdef";
	g.__gaziyavKieKey = "kie-0123456789abcdef";
	const image = jobRows().find((r) => r.id === "image");
	setDefault("image", image?.services.find((s) => s.id === "wavespeed")?.start as string);
	expect(movesToKie("image")).toBe(false);
	empty.noteEmpty("wavespeed");
	expect(movesToKie("image")).toBe(true);
	expect(jobRows().find((r) => r.id === "image")?.moved).toBe("kie");
	// a voice does not move (kie.ai makes no voices)
	expect(jobRows().find((r) => r.id === "tts")?.moved).toBeUndefined();
	empty.clearEmpty("wavespeed");
	expect(jobRows().find((r) => r.id === "image")?.moved).toBeUndefined();
	g.__gaziyavKieKey = null;
});
