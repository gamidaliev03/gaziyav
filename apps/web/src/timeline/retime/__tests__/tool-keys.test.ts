// R is the Rate stretch tool (WISH 114): in both keymaps, a real listed command (so the shortcuts window lists it on its
// Timeline tab and ⌘K finds it), rebindable; a saved keymap gets R when it left the key free and keeps its own key
// otherwise; and R takes nothing from another command.
import { beforeAll, describe, expect, test } from "bun:test";
import type { ShortcutKey } from "@/actions/keybinding";
import type { TActionWithOptionalArgs } from "@/actions/types";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let presets: typeof import("@/actions/keybindings/presets");
let persistence: typeof import("@/actions/keybindings/persistence");
let editor: typeof import("@/actions/keybindings/shortcuts-editor");
let definitions: typeof import("@/actions/definitions");
let names: typeof import("@/actions/names");
let ru: typeof import("@/i18n/ru").ru;
let tool: typeof import("@/timeline/retime/tool");

beforeAll(async () => {
	await installOpenCutWasm();
	presets = await import("@/actions/keybindings/presets");
	persistence = await import("@/actions/keybindings/persistence");
	editor = await import("@/actions/keybindings/shortcuts-editor");
	definitions = await import("@/actions/definitions");
	names = await import("@/actions/names");
	({ ru } = await import("@/i18n/ru"));
	tool = await import("@/timeline/retime/tool");
});

const key = (shortcut: string) => shortcut as ShortcutKey;

describe("R", () => {
	test("is the Rate stretch tool in the CapCut and the Final Cut keymaps", () => {
		for (const preset of ["capcut", "finalcut"] as const) {
			const bound = presets.getPresetBindings({ preset });
			expect([preset, bound.get(key("r"))]).toEqual([preset, "tool-rate-stretch"]);
		}
	});
	test("was free: no other command of either keymap has plain R, and the R chords keep their commands", () => {
		for (const preset of ["capcut", "finalcut"] as const) {
			const others = presets.KEYMAP_PRESETS[preset].table.filter(([action, keys]) => action !== "tool-rate-stretch" && keys.includes(key("r")));
			expect([preset, others]).toEqual([preset, []]);
			const bound = presets.getPresetBindings({ preset });
			expect([bound.get(key("cmd+r")), bound.get(key("alt+shift+r"))]).toEqual(["speed-duration", "reset-transform"]);
		}
		expect(presets.getPresetBindings({ preset: "capcut" }).get(key("alt+cmd+r"))).toBe("toggle-rulers");
	});
	test("the tool keys stay one each: A, B, T, R", () => {
		const bound = presets.getPresetBindings({ preset: "capcut" });
		expect([bound.get(key("a")), bound.get(key("b")), bound.get(key("t")), bound.get(key("r"))]).toEqual(["tool-select", "tool-split", "tool-trim", "tool-rate-stretch"]);
	});
});

describe("the command", () => {
	test("is listed (the shortcuts window, ⌘K), on the Timeline tab, with one name in both languages", () => {
		expect((definitions.getListedActions() as string[]).includes("tool-rate-stretch")).toBe(true);
		expect(editor.getShortcutTab("tool-rate-stretch")).toBe("timeline");
		expect(editor.getTabActions("timeline").includes("tool-rate-stretch")).toBe(true);
		expect(names.withoutNote(names.actionKey("tool-rate-stretch"))).toBe("Rate stretch tool");
		expect(names.withoutNote(ru(names.actionKey("tool-rate-stretch")))).toBe("Растягивание по скорости");
	});
	test("can be given another key, and its old key goes", () => {
		const capcut = presets.getPresetBindings({ preset: "capcut" });
		expect(editor.findConflict({ keymap: capcut, key: key("r"), action: "tool-rate-stretch" })).toBeNull();
		expect(editor.findConflict({ keymap: capcut, key: key("r"), action: "split" })).toBe("tool-rate-stretch");
		const moved = editor.assignInDraft({ keymap: capcut, key: key("shift+r"), action: "tool-rate-stretch" });
		expect([moved.get(key("shift+r")), moved.get(key("r"))]).toEqual(["tool-rate-stretch", undefined]);
	});
});

describe("a keymap saved before the tool", () => {
	const saved = (entries: Array<[string, string]>) => new Map(entries as Array<[ShortcutKey, TActionWithOptionalArgs]>);
	const offered = (preset: "capcut" | "finalcut") => [...new Set(presets.getPresetBindings({ preset }).values())].filter((action) => action !== "tool-rate-stretch");
	test("gets R when it left the key free", () => {
		const out = persistence.withNewDefaults({ keybindings: saved([["cmd+b", "split"], ["x", "split-left"]]), shipped: presets.getPresetBindings({ preset: "capcut" }), offered: offered("capcut") });
		expect(out.get(key("r"))).toBe("tool-rate-stretch");
		expect(out.get(key("x"))).toBe("split-left");
	});
	test("keeps R for the command the user gave it to", () => {
		const out = persistence.withNewDefaults({ keybindings: saved([["r", "reverse-selected"]]), shipped: presets.getPresetBindings({ preset: "finalcut" }), offered: offered("finalcut") });
		expect(out.get(key("r"))).toBe("reverse-selected");
		expect([...out.values()].includes("tool-rate-stretch")).toBe(false);
	});
});

describe("the tool's switch", () => {
	test("is off until taken, and says so outside React", () => {
		expect(tool.rateStretchOn()).toBe(false);
		tool.useRateStretchTool.getState().setOn(true);
		expect(tool.rateStretchOn()).toBe(true);
		tool.useRateStretchTool.getState().setOn(false);
		expect(tool.rateStretchOn()).toBe(false);
	});
});
