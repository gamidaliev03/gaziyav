import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// No keys in files: old settings never expose a cloud key. Generative media runs on Modal;
// the separately configured text-agent key stays in the test keychain and appears only as a mask.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-nokeys-"));
const saved = { LIPSYNC_HOME: process.env.LIPSYNC_HOME, STUDIO_TEST: process.env.STUDIO_TEST };
process.env.STUDIO_TEST = "1";
beforeAll(() => {
	process.env.LIPSYNC_HOME = home;
	fs.writeFileSync(
		path.join(home, "settings.json"),
		JSON.stringify({ minimaxKey: "mm-old", syncKey: "sync-old", falKey: "fal-old", wavespeedKey: "ws", dashscopeKey: "ds", deepseekKey: "sk-user", pexelsKey: "px", speechSpeed: 1.2 }),
	);
});
afterAll(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	fs.rmSync(home, { recursive: true, force: true });
});

describe("no API keys", () => {
	test("settings carry no keys; the app has no key of its own; the page sees none", async () => {
		const { loadSettings, publicSettings, saveSettings } = await import("../settings");
		const s = loadSettings();
		expect(Object.keys(s).filter((k) => /key/i.test(k))).toEqual(["deepseekKey"]);
		// An old key in settings.json is not used, and with no key in the Keychain Gaziyav AI isn't set up.
		expect(s.deepseekKey).toBe("");
		expect(publicSettings(s).agent).toBe(false);
		expect(s.speechSpeed).toBe(1.2);
		const pub = JSON.stringify(publicSettings(s));
		for (const secret of ["mm-old", "sync-old", "fal-old", "sk-user", "px"]) expect(pub).not.toContain(secret);
		// A key can't be saved through settings either.
		saveSettings({ deepseekKey: "sk-injected" } as never);
		expect(loadSettings().deepseekKey).toBe("");
		expect(fs.readFileSync(path.join(home, "settings.json"), "utf8")).not.toContain("sk-injected");
	});

	test("the separate text-agent key is used and shown only as a mask", async () => {
		const keys = await import("../agent-keys");
		const { loadSettings, publicSettings } = await import("../settings");
		fs.writeFileSync(path.join(home, "test-keychain.json"), JSON.stringify({ deepseek: "sk-test-0123456789abcdef" }));
		const a = keys.activeAgent();
		expect(a?.provider).toBe("deepseek");
		expect(a?.key).toBe("sk-test-0123456789abcdef");
		expect(a?.base).toBe("https://api.deepseek.com");
		const setup = keys.agentSetup();
		expect(setup.providers.some((p) => p.id === "deepseek" && p.mask === "•••• cdef")).toBe(true);
		expect(setup.providers.some((p) => p.id === "fal")).toBe(false);
		expect(JSON.stringify(setup)).not.toContain("0123456789");
		const pub = publicSettings(loadSettings());
		expect(pub.agent).toBe(true);
		expect(pub.brain?.name).toBe("Gaziyav AI");
		expect(JSON.stringify(pub)).not.toContain("0123456789");
	});

	test("no code reads a key carried by the app", () => {
		const root = path.join(import.meta.dir, "..", "..", "..");
		const hits: string[] = [];
		const walk = (dir: string) => {
			for (const name of fs.readdirSync(dir)) {
				const p = path.join(dir, name);
				if (name === "__tests__" || name === "node_modules") continue;
				if (fs.statSync(p).isDirectory()) walk(p);
				else if (/\.(ts|tsx)$/.test(name) && /["']agent\.key["']|STUDIO_AGENT_KEY|builtinAgentKey|spendFree/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p));
			}
		};
		walk(root);
		expect(hits).toEqual([]);
	});

	test("lipsync runs on Modal and old local ids migrate to its visible default", async () => {
		const { LIPSYNC_MODELS, getModel } = await import("@/studio/shared/models");
		expect(LIPSYNC_MODELS.length).toBeGreaterThan(0);
		expect(LIPSYNC_MODELS.every((m) => m.id.startsWith("modal/"))).toBe(true);
		expect(getModel("localLipsync").id).toBe("modal/tbdub-teacher");
		expect(getModel("syncDirect2").id).toBe("modal/tbdub-teacher");
	});

	// The WaveSpeed module is only a safe Modal compatibility surface, checked by wavespeed/server.test.ts.
	test("no code reads a cloud key any more", () => {
		const root = path.join(import.meta.dir, "..", "..", "..");
		const hits: string[] = [];
		const walk = (dir: string) => {
			for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
				const p = path.join(dir, d.name);
				if (d.isDirectory()) {
					if (d.name !== "__tests__" && d.name !== "node_modules") walk(p);
				} else if (/\.(ts|tsx)$/.test(d.name) && !/i18n\//.test(p) && !p.endsWith(path.join("wavespeed", "server.ts"))) {
					const text = fs.readFileSync(p, "utf8");
					if (/\b(minimaxKey|syncKey|wavespeedKey|dashscopeKey|pexelsKey|freesoundKey|getFreesoundKey|openSettings\("keys"\))\b/.test(text)) hits.push(path.relative(root, p));
				}
			}
		};
		walk(root);
		expect(hits).toEqual([]);
	});
});
