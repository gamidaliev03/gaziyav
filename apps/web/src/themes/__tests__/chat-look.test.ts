import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHAT_TOKENS, CHAT_VALUE, chatLook } from "../chat-look";
import { contrast, labL } from "../color";
import { DEFAULT_STATE, MODES, resolve, type ThemeState } from "../engine";
import { ACCENT_SWATCHES, familyById } from "../families";

// The Claude chat column drawn from the editor's own theme (WISHES 99): one source, the column one surface level under
// the editor's panels, the same text, hairline, filled button and accent — for every accent and tint a person can set.
// both looks: Minimal (the default) and Liquid glass
const GLASS: ThemeState = { ...DEFAULT_STATE, family: "glass" };
const STATES: ThemeState[] = [DEFAULT_STATE, GLASS].flatMap((base) => [
	base,
	...ACCENT_SWATCHES.map((s) => ({ ...base, accent: s.hex })),
	...["#000000", "#ffffff", "#ffff00", "#7f00ff"].map((accent) => ({ ...base, accent })),
	...["#ff0000", "#0a84ff", "#30d158"].flatMap((tint) => [0, 100].map((clarity) => ({ ...base, tint, tintAmount: 100, clarity, accent: "#ff9f0a" }))),
]);
const familyOfState = (state: ThemeState) => familyById(state.family)!;

describe("the chat column's look is made from the editor's", () => {
	test("the default look (Minimal), by its values: its room, its panel, the same accent", () => {
		const look = chatLook(DEFAULT_STATE);
		expect(look.v).toBe(1);
		expect(look.mode).toBeUndefined();
		expect(look.dark["--bg-panel"]).toBe("#0e1012");
		expect(look.dark["--bg-raised"]).toBe("#181a1d");
		expect(look.dark["--text"]).toBe("#faf6f0");
		expect(look.dark["--primary"]).toBe("#ff744a");
		expect(look.dark["--accent"]).toBe("#ff744a");
		expect(look.light["--bg-panel"]).toBe("#efeae4");
		expect(look.light["--bg-raised"]).toBe("#fbf8f3");
		expect(look.light["--text"]).toBe("#211c19");
		expect(look.light["--primary"]).toBe("#a53a1e");
	});
	test("Liquid glass, by its values", () => {
		const look = chatLook(GLASS);
		expect(look.dark["--bg-panel"]).toBe("#07090d");
		expect(look.dark["--bg-raised"]).toBe("#13161d");
		expect(look.dark["--primary"]).toBe("#ff744a");
		expect(look.dark["--accent"]).toBe("#ff744a");
		expect(look.light["--bg-panel"]).toBe("#e9edf6");
		expect(look.light["--bg-raised"]).toBe("#f8fafe");
		expect(look.light["--primary"]).toBe("#a53a1e");
		expect(chatLook(GLASS, "light").mode).toBe("light");
		expect(chatLook(DEFAULT_STATE, "dark").mode).toBe("dark");
	});
	test("every token, and only the column's own names with a plain colour", () => {
		for (const state of STATES) {
			const look = chatLook(state);
			for (const mode of MODES) {
				expect(Object.keys(look[mode])).toEqual([...CHAT_TOKENS]);
				for (const name of CHAT_TOKENS) expect(`${name}: ${look[mode][name]}`).toMatch(new RegExp(`^${name}: (#[0-9a-f]{6}|rgb\\(.+\\))$`));
				expect(CHAT_TOKENS.filter((name) => !CHAT_VALUE.test(look[mode][name]))).toEqual([]);
			}
		}
	});
	test("the same tokens as the editor: the pane is its room, a card its panel; its text, its filled button", () => {
		for (const state of STATES)
			for (const mode of MODES) {
				const t = chatLook(state)[mode];
				const r = resolve(familyOfState(state), mode, state);
				expect(t["--bg-panel"]).toBe(r.vars["--gz-room"]);
				expect(t["--bg-app"]).toBe(r.vars["--gz-room"]);
				expect(t["--bg-raised"]).toBe(r.vars["--gz-timeline"]);
				expect(t["--text"]).toBe(r.vars["--foreground"]);
				expect(t["--text-muted"]).toBe(r.vars["--muted-foreground"]);
				expect(t["--primary"]).toBe(r.vars["--gz-accent-fill"]);
				expect(t["--on-primary"]).toBe(r.vars["--primary-foreground"]);
				expect(t["--switch-on"]).toBe(r.vars["--gz-accent-fill"]);
			}
	});
	test("one surface step: the pane is ≥ 4 L* darker than the editor's panel and than a card on it, dark and light", () => {
		for (const state of STATES)
			for (const mode of MODES) {
				const t = chatLook(state)[mode];
				const r = resolve(familyOfState(state), mode, state);
				// Minimal's opaque panels are a step above the pane in both variants (glass: its shelves are judged by their
				// rim and over the glows — the timeline step above holds for it)
				if (state.family === "minimal") expect(labL(r.vars["--gz-panel-matte"]) - labL(t["--bg-panel"])).toBeGreaterThanOrEqual(4);
				expect(labL(r.vars["--gz-timeline"]) - labL(t["--bg-panel"])).toBeGreaterThanOrEqual(4);
				expect(labL(t["--bg-raised"]) - labL(t["--bg-panel"])).toBeGreaterThanOrEqual(4);
			}
		// in the dark the pane is darker than every panel of the editor, the glass shelves over any backdrop included
		for (const state of [DEFAULT_STATE, GLASS]) {
			const d = resolve(familyOfState(state), "dark", state);
			const pane = labL(chatLook(state).dark["--bg-panel"]);
			for (const shelf of [...d.surfaces.s1, d.vars["--gz-panel-matte"], d.vars["--gz-timeline"]]) expect(pane).toBeLessThan(labL(shelf));
		}
	});
	test("readable: text 7 : 1, the second and third text levels, the accent and the status colours 4.5 : 1, on the pane and on a card", () => {
		const bad: string[] = [];
		for (const state of STATES)
			for (const mode of MODES) {
				const t = chatLook(state)[mode];
				const on = [t["--bg-panel"], t["--bg-raised"]];
				const need = (name: (typeof CHAT_TOKENS)[number], min: number) => {
					for (const bg of on) if (contrast(t[name], bg) + 1e-9 < min) bad.push(`${mode} ${name} ${t[name]} on ${bg} = ${contrast(t[name], bg).toFixed(2)} (accent ${state.accent}, tint ${state.tint})`);
				};
				need("--text", 7);
				need("--text-muted", 4.5);
				need("--text-faint", 4.5);
				need("--accent", 4.5);
				need("--ok", 4.5);
				need("--warn", 4.5);
				need("--err", 4.5);
				if (contrast(t["--on-primary"], t["--primary"]) < 4.5) bad.push(`${mode} label on the filled button ${contrast(t["--on-primary"], t["--primary"]).toFixed(2)} (accent ${state.accent})`);
				if (contrast(t["--on-primary"], t["--primary-hover"]) < 4.5) bad.push(`${mode} label on hover (accent ${state.accent})`);
				if (contrast(t["--on-accent"], t["--accent"]) < 4.5) bad.push(`${mode} label on the accent ${contrast(t["--on-accent"], t["--accent"]).toFixed(2)} (accent ${state.accent})`);
				if (contrast(t["--dock-line"], t["--bg-panel"]) < 1.24) bad.push(`${mode} the seam ${contrast(t["--dock-line"], t["--bg-panel"]).toFixed(2)}`);
			}
		expect(bad).toEqual([]);
	});
	test("the accent reaches the column in both looks, the glass's tint under glass only", () => {
		for (const state of [DEFAULT_STATE, GLASS]) {
			const base = chatLook(state);
			const orange = chatLook({ ...state, accent: "#ff9f0a" });
			expect(orange.dark["--primary"]).not.toBe(base.dark["--primary"]);
			expect(orange.dark["--accent"]).toBe("#ff9f0a");
			expect(orange.dark["--bg-panel"]).toBe(base.dark["--bg-panel"]);
		}
		// the look switches the column's surfaces; Minimal keeps its greys whatever tint is stored for the glass
		expect(chatLook(GLASS).dark["--bg-panel"]).not.toBe(chatLook(DEFAULT_STATE).dark["--bg-panel"]);
		expect(chatLook({ ...DEFAULT_STATE, tint: "#30d158", tintAmount: 100 })).toEqual(chatLook(DEFAULT_STATE));
		const base = chatLook(GLASS);
		const tinted = chatLook({ ...GLASS, tint: "#30d158", tintAmount: 100 });
		expect(tinted.dark["--bg-panel"]).not.toBe(base.dark["--bg-panel"]);
		expect(tinted.light["--bg-raised"]).not.toBe(base.light["--bg-raised"]);
	});
});

// The other side of the wire lives in the Mac shell (GaziyavShell): its page's defaults are this engine's output and the
// names it lets through are these names. Checked here when the shell's sources stand beside this tree.
const SHELL = join(import.meta.dir, "../../../../../../GaziyavShell");
const shell = (f: string) => readFileSync(join(SHELL, f), "utf8");
const quoted = (text: string) => [...text.matchAll(/["'](--[a-z-]+)["']/g)].map((m) => m[1]);

describe.skipIf(!existsSync(join(SHELL, "chat/brand/theme.css")))("the shell's side of the chat look", () => {
	test("chat/brand/theme.css holds chatLook(DEFAULT_STATE), both variants", () => {
		const css = shell("chat/brand/theme.css");
		const block = (selector: string) => {
			const i = css.indexOf(selector);
			expect(i).toBeGreaterThan(-1);
			const body = css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
			return Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
		};
		const look = chatLook(DEFAULT_STATE);
		expect(block("html[data-theme='dark'] {")).toEqual(look.dark);
		expect(block("html:root,\nhtml[data-theme='light'] {")).toEqual(look.light);
	});
	test("no colour or face of the look before is left in it", () => {
		const css = shell("chat/brand/theme.css").toLowerCase();
		for (const old of ["#e8a33d", "#b8741a", "#0f1217", "#13171d", "golos", "unbounded", "@font-face"]) expect(css).not.toContain(old);
		expect(existsSync(join(SHELL, "chat/brand/fonts"))).toBe(false);
	});
	test("the chat's face and control radius are the editor's", () => {
		const css = shell("chat/brand/theme.css");
		const editor = /--font-golos:\s*([^;]+);/.exec(readFileSync(join(import.meta.dir, "../themes.css"), "utf8"))?.[1] ?? "";
		const face = (stack: string) => stack.replace(/["'\s]/g, "").replace(/,var\(--font-cjk-sans\)$/, "");
		expect(face(/--font-sans:\s*([^;]+);/.exec(css)?.[1] ?? "x")).toBe(face(editor));
		const radius = /--radius-lg:\s*([^;]+);/.exec(readFileSync(join(import.meta.dir, "../../app/globals.css"), "utf8"))?.[1];
		expect(/--radius-lg:\s*([^;]+);/.exec(css)?.[1]).toBe(radius);
	});
	test("the names and the value rule the shell and the page let through are this file's", () => {
		const host = shell("modules/agent-host.js");
		const names = /const LOOK_TOKENS = \[([^\]]+)\]/.exec(host)?.[1] ?? "";
		expect(quoted(names)).toEqual([...CHAT_TOKENS]);
		expect(host).toContain(`const LOOK_VALUE = ${CHAT_VALUE};`);
		expect(/const LOOK_PANE = \{ dark: "(#[0-9a-f]{6})", light: "(#[0-9a-f]{6})" \}/.exec(host)?.slice(1)).toEqual([chatLook(DEFAULT_STATE).dark["--bg-panel"], chatLook(DEFAULT_STATE).light["--bg-panel"]]);
		const page = shell("chat/page/index.html");
		expect(quoted(/var NAMES = \[([^\]]+)\]/.exec(page)?.[1] ?? "")).toEqual([...CHAT_TOKENS]);
		expect(page).toContain(`var VALUE = ${CHAT_VALUE};`);
	});
	test("the wire is whole: editor page → preload → main → host → chat preload → chat page", () => {
		expect(shell("preload.js")).toContain('setChatLook: (look) => ipcRenderer.send("studio:chat-look"');
		expect(shell("main.js")).toMatch(/ipcMain\.on\("studio:chat-look", \(event, look\) => \{\s*if \(fromApp\(event\)\) agentHost\.lookChanged\(look\);/);
		expect(shell("modules/agent-host.js")).toContain('tell("gz-chat:look", look)');
		expect(shell("modules/agent-chat-preload.js")).toContain("onLook: on('gz-chat:look')");
		expect(shell("chat/page/bridge.ts")).toContain("native.gaziyav.onLook?.(applyLook)");
	});
});
