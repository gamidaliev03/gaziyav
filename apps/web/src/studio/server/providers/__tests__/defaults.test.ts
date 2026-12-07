import { afterAll, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-defaults-test-"));
process.env.LIPSYNC_HOME = home;
process.env.STUDIO_TEST = "1";
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

beforeEach(async () => {
	const { setServiceKeysForTests } = await import("../services");
	const { setProjectScope } = await import("../../project-scope");
	setServiceKeysForTests({});
	setProjectScope(null);
	fs.rmSync(path.join(home, "settings.json"), { force: true });
	fs.rmSync(path.join(home, "services.json"), { force: true });
});

test("Modal has two independent secure values; public key state contains neither them nor their secrets", async () => {
	const { serviceKey, serviceKeyView, keysView, setServiceKeysForTests } = await import("../services");
	const id = "ak-test-id-12345678";
	const secret = "sk-test-secret-abcdefgh";
	setServiceKeysForTests({ "modal-token-id": id, "modal-token-secret": secret });
	expect(serviceKey("modal-token-id")).toBe(id);
	expect(serviceKey("modal-token-secret")).toBe(secret);
	expect(serviceKeyView("modal-token-id")).toEqual({ key: true, hint: "…5678" });
	expect(serviceKeyView("modal-token-secret")).toEqual({ key: true, hint: "…efgh" });
	const view = keysView();
	expect(Object.keys(view)).toEqual(["pexels", "pixabay", "brave", "tavily", "keenable"]);
	expect(JSON.stringify(view)).not.toContain(id);
	expect(JSON.stringify(view)).not.toContain(secret);
});

test("API keys contain search/stock only, without media balances or spend", async () => {
	const { keyRows } = await import("../defaults");
	const rows = keyRows();
	expect(rows.map((row) => row.id)).toEqual(["pexels", "pixabay", "brave", "tavily", "keenable"]);
	expect(rows.find((row) => row.id === "keenable")?.keyless).toBe(true);
	for (const row of rows) {
		expect("balance" in row).toBe(false);
		expect("spent" in row).toBe(false);
	}
});

test("Modal media registry entries need both values; search choices keep their existing fallback", async () => {
	const { optionsOf } = await import("../registry");
	const { usable, chosen, choose, setServiceKeysForTests } = await import("../services");
	for (const ability of ["tts", "image", "video"] as const) {
		setServiceKeysForTests({});
		const option = optionsOf(ability)[0];
		expect(option.en).toBe("Modal");
		expect(option.keys).toEqual(["modal-token-id", "modal-token-secret"]);
		expect(usable(option)).toBe(false);
		setServiceKeysForTests({ "modal-token-id": "id" });
		expect(usable(option)).toBe(false);
		setServiceKeysForTests({ "modal-token-id": "id", "modal-token-secret": "secret" });
		expect(usable(option)).toBe(true);
	}
	setServiceKeysForTests({});
	choose("image-search", "pexels:photos");
	expect(chosen("image-search").id).toBe("gaziyav");
	setServiceKeysForTests({ pexels: "k".repeat(20) });
	expect(chosen("image-search").id).toBe("pexels:photos");
});

test("media defaults are model-only Modal options; the separate text-agent catalog remains", async () => {
	const { jobOptions, jobRows, jobService } = await import("../defaults");
	for (const job of ["image", "video", "tts", "clone", "lipsync"] as const) {
		const options = jobOptions(job);
		expect(options.length).toBeGreaterThan(0);
		expect(options.every((option) => option.api === "modal")).toBe(true);
		expect(options.every((option) => option.needs === null && option.usable)).toBe(true);
		expect(jobService(job)).toBe("modal");
	}
	for (const row of jobRows().filter((row) => ["image", "video", "tts", "clone", "lipsync"].includes(row.id))) {
		expect(row.services.map((service) => service.id)).toEqual(["modal"]);
		expect(row.moved).toBeUndefined();
	}
	expect(jobOptions("llm").every((option) => option.api === "wavespeed")).toBe(true);
});

test("a picture default is a Modal model and a project override stays out of Settings", async () => {
	const { genDefault, jobOptions, setDefault, validPicks, jobService } = await import("../defaults");
	const { setProjectScope } = await import("../../project-scope");
	const options = jobOptions("image");
	expect(options.length).toBeGreaterThan(1);
	setDefault("image", options[0].id);
	expect(genDefault("image")).toBe(options[0].id);
	setProjectScope({ projectId: "p1", picks: validPicks({ image: options[1].id }) });
	expect(genDefault("image")).toBe(options[1].id);
	expect(jobService("image")).toBe("modal");
	const saved = JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")) as { falModels: Record<string, string> };
	expect(saved.falModels.image).toBe(options[0].id);
	setProjectScope(null);
	expect(genDefault("image")).toBe(options[0].id);
	expect(() => setDefault("image", "no/such-model")).toThrow();
});

test("search/stock project picks survive while media picks reject unknown providers", async () => {
	const { validPicks, jobRows } = await import("../defaults");
	const { setProjectScope } = await import("../../project-scope");
	const picks = validPicks({ "web-search": "brave:web", image: "kie/old-model", bogus: "x" });
	expect(picks).toEqual({ "web-search": "brave:web" });
	setProjectScope({ projectId: "p1", picks });
	const web = jobRows().find((row) => row.id === "web-search");
	expect(web?.project).toBe("brave:web");
	expect(web?.projectService).toBe("brave");
	expect(web?.services.some((service) => service.id === "gaziyav")).toBe(true);
});

test("Qwen voice clone follows the Modal voice model", async () => {
	const { appPick, setDefault } = await import("../defaults");
	const { MODAL_CLONE, MODAL_TTS } = await import("@/modal/models");
	expect(appPick("tts")).toBe(MODAL_TTS);
	expect(appPick("clone")).toBe(MODAL_CLONE);
	setDefault("clone", MODAL_CLONE);
	expect(appPick("tts")).toBe(MODAL_TTS);
	expect(appPick("clone")).toBe(MODAL_CLONE);
});

test("the two lists and Modal connection have Russian strings", async () => {
	const { RU } = await import("@/i18n/ru");
	const words = [
		"API keys", "Defaults", "Works", "Refused", "No money left", "No answer", "No key", "Saved", "Checking…", "Paste", "Replace", "Remove",
		"Paste the key", "Get a key", "Where to get the key", "no key needed; a key lifts limits", "That doesn't look like a whole key. Copy it again.",
		"{name} key", "Remove the {provider} key?", "needs a {api} key", "As in Settings: {name}", "from {price}", "free",
		"Confirm spending above", "Voice", "Voice clone", "Lipsync", "Pictures", "Video", "Text", "Picture search", "Video search", "Web search", "Services",
		"Both Modal tokens are required.", "Enter a daily limit of 0 or more.", "Modal could not be disconnected. Try again.",
		"The tokens were saved, but the Mac app has not shared them yet. Retry.", "Spent today: {spent} / {limit}",
		"One private deployment for every AI model. Tokens are stored by the Mac app and are never shown.", "Modal token ID", "Modal token secret",
		"Paste token ID", "Paste token secret", "Daily spend limit", "Deploying…", "Ready", "Connection error",
	];
	expect(words.filter((word) => !RU[word])).toEqual([]);
});
