import { afterEach, describe, expect, test } from "bun:test";
import { STORAGE_KEY, themeBootScript } from "../boot";
import { CHAT_TOKENS } from "../chat-look";
import { DEFAULT_STATE, ENGINE_VERSION, makeRecord, type ThemeState } from "../engine";

// A profile of an older engine (a look that is gone, WISHES 96, or 1.0.74's forced glass, WISHES 127), start to settled:
// the boot script paints the default Minimal, then the page writes the record anew — Minimal, this engine's version, the
// person's accent, tint and sliders kept — and tells the Claude chat column the look, in the variant on screen.
describe("a profile of an older engine opens as Minimal, once", () => {
	const FAKED = ["window", "document", "localStorage", "MutationObserver"] as const;
	const g = globalThis as unknown as Record<string, unknown>;
	const had = Object.fromEntries(FAKED.map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]));
	afterEach(() => {
		for (const k of FAKED) {
			const d = had[k];
			if (d) Object.defineProperty(g, k, d);
			else delete g[k];
		}
	});
	function page(stored: string | null, cls: string[]) {
		const attrs = new Map<string, string>();
		const styles: Array<{ id: string; textContent: string }> = [];
		const store = new Map<string, string>(stored === null ? [] : [[STORAGE_KEY, stored]]);
		const sent: Array<{ mode?: string; dark: Record<string, string>; light: Record<string, string> }> = [];
		const html = {
			classList: { contains: (c: string) => cls.includes(c) },
			getAttribute: (k: string) => attrs.get(k) ?? null,
			setAttribute: (k: string, v: string) => attrs.set(k, v),
			removeAttribute: (k: string) => attrs.delete(k),
		};
		const win: Record<string, unknown> = { studioApp: { setChatLook: (look: (typeof sent)[number]) => sent.push(look) } };
		g.window = win;
		g.document = {
			documentElement: html,
			head: { appendChild: (el: { id: string; textContent: string }) => styles.push(el) },
			getElementById: (id: string) => styles.find((s) => s.id === id) ?? null,
			createElement: () => ({ id: "", textContent: "" }),
		};
		g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
		new Function(themeBootScript())();
		return { attrs, store, sent, css: () => styles.find((s) => s.id === "gz-theme")?.textContent ?? null };
	}
	/** the store as a page loads it after the boot script: a fresh copy of the module each time */
	const load = async (tag: string) => {
		const path: string = `../store?${tag}`;
		return (await import(path)) as typeof import("../store");
	};
	const old = (family: string) =>
		JSON.stringify({ state: { v: 1, family, accent: "#ff375f", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10 }, css: `html.dark[data-gz-theme="${family}"]{--background:#000080}`, modes: ["dark"], material: "strict", skin: true, ev: 3 });

	/** 1.0.74's own record: real glass CSS, engine version 4 */
	const v4 = () => JSON.stringify({ ...makeRecord({ v: 1, family: "glass", accent: "#ff375f", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10 }), ev: 4 });

	for (const [family, cls, stored] of [
		["retro95", ["light"], old("retro95")],
		["terminal", ["dark"], old("terminal")],
		["minimal", ["dark"], old("minimal")],
		["original", ["light"], old("original")],
		["midnight", ["dark"], old("midnight")],
		["glass of 1.0.74", ["dark"], v4()],
		["glass of 1.0.74", ["light"], v4()],
	] as const) {
		test(`${family} · ${cls[0]}`, async () => {
			const p = page(stored, [...cls]);
			// the first frame: Minimal, never the stored CSS
			expect(p.attrs.get("data-gz-theme")).toBe("minimal");
			expect(p.attrs.get("data-gz-material")).toBe("minimal");
			expect(p.css()).toBe(makeRecord(DEFAULT_STATE).css);
			// the page settles
			const { useThemeStore } = await load(`${family}-${cls[0]}`);
			// the store's first state is already the moved one (no glass between the boot script and refresh)
			expect(useThemeStore.getState().state.family).toBe("minimal");
			useThemeStore.getState().refresh();
			const want: ThemeState = { v: 1, family: "minimal", accent: "#ff375f", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10, motion: "system" };
			expect(useThemeStore.getState().state).toEqual(want);
			const record = JSON.parse(p.store.get(STORAGE_KEY) ?? "null");
			expect(record.state).toEqual(want);
			expect(record.ev).toBe(ENGINE_VERSION);
			expect(record.material).toBe("minimal");
			expect("skin" in record).toBe(false);
			expect(record.css).not.toContain('"glass"');
			if (family !== "minimal") expect(record.css).not.toContain(`"${family}"`);
			expect(p.css()).toBe(record.css);
			expect(p.attrs.get("data-gz-theme")).toBe("minimal");
			expect(p.attrs.get("data-gz-material")).toBe("minimal");
			expect(p.attrs.get("data-gz-motion")).toBe("system");
			// the column is told: every token of both variants, the variant on screen
			const look = p.sent.at(-1);
			expect(look?.mode).toBe(cls[0]);
			expect(Object.keys(look?.dark ?? {})).toEqual([...CHAT_TOKENS]);
			expect(Object.keys(look?.light ?? {})).toEqual([...CHAT_TOKENS]);
			expect(look?.dark["--bg-panel"]).toBe("#0e1012");
			// a second start changes nothing more
			const before = p.store.get(STORAGE_KEY);
			useThemeStore.getState().refresh();
			expect(p.store.get(STORAGE_KEY)).toBe(before);
		});
	}
	test("glass picked after the move stays glass for good: a new start keeps it", async () => {
		const p = page(v4(), ["dark"]);
		const first = await load("pick-1");
		first.useThemeStore.getState().refresh();
		expect(first.useThemeStore.getState().state.family).toBe("minimal");
		first.useThemeStore.getState().set({ family: "glass" });
		const stored = JSON.parse(p.store.get(STORAGE_KEY) ?? "null");
		expect(stored.state).toEqual({ v: 1, family: "glass", accent: "#ff375f", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10, motion: "system" });
		expect(stored.ev).toBe(ENGINE_VERSION);
		expect(p.attrs.get("data-gz-material")).toBe("glass");
		expect(p.sent.at(-1)?.dark["--bg-panel"]).not.toBe("#0e1012");
		// the next start: the boot script paints glass from the first frame, the page leaves it as it is
		const again = page(p.store.get(STORAGE_KEY) ?? null, ["dark"]);
		expect(again.attrs.get("data-gz-theme")).toBe("glass");
		expect(again.css()).toBe(stored.css);
		const second = await load("pick-2");
		expect(second.useThemeStore.getState().state.family).toBe("glass");
		second.useThemeStore.getState().refresh();
		expect(again.store.get(STORAGE_KEY)).toBe(JSON.stringify(stored));
		expect(again.attrs.get("data-gz-theme")).toBe("glass");
	});
	test("a record of this version without CSS (how the design tests set a look) is made whole as that look", async () => {
		const p = page(JSON.stringify({ state: { ...DEFAULT_STATE, family: "glass" }, ev: ENGINE_VERSION }), ["dark"]);
		expect(p.attrs.get("data-gz-theme")).toBe("minimal");
		const { useThemeStore } = await load("no-css");
		useThemeStore.getState().refresh();
		expect(p.attrs.get("data-gz-theme")).toBe("glass");
		expect(p.css()).toBe(makeRecord({ ...DEFAULT_STATE, family: "glass" }).css);
	});
	test("ev: 5 profile keeps its chosen family (Minimal or Liquid glass) while regenerating the current CSS", async () => {
		const v5Glass = JSON.stringify({
			...makeRecord({ v: 1, family: "glass", accent: "#ff375f", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10, motion: "system" }),
			ev: 5,
		});
		const p = page(v5Glass, ["dark"]);
		const mod = await load("v5-glass");
		expect(mod.useThemeStore.getState().state.family).toBe("glass");
		mod.useThemeStore.getState().refresh();
		const stored = JSON.parse(p.store.get(STORAGE_KEY) ?? "null");
		expect(stored.ev).toBe(ENGINE_VERSION);
		expect(stored.state.family).toBe("glass");
		expect(stored.state.accent).toBe("#ff375f");
		expect(p.attrs.get("data-gz-theme")).toBe("glass");
		expect(p.attrs.get("data-gz-material")).toBe("glass");
		expect(p.attrs.get("data-gz-motion")).toBe("system");
	});
	test("a fresh profile is Minimal", async () => {
		const p = page(null, ["light"]);
		expect(p.attrs.get("data-gz-theme")).toBe("minimal");
		expect(p.attrs.get("data-gz-motion")).toBe("system");
		const { useThemeStore } = await load("fresh");
		useThemeStore.getState().refresh();
		expect(useThemeStore.getState().state).toEqual(DEFAULT_STATE);
		expect(JSON.parse(p.store.get(STORAGE_KEY) ?? "null").state.family).toBe("minimal");
		expect(p.sent.at(-1)?.mode).toBe("light");
		expect(p.sent.at(-1)?.light["--bg-panel"]).toBe("#efeae4");
	});
	test("a change in Settings is on screen, stored and sent to the column at once", async () => {
		const p = page(null, ["dark"]);
		const { useThemeStore } = await load("set");
		useThemeStore.getState().set({ accent: "#ff9f0a", motion: "reduced" });
		expect(JSON.parse(p.store.get(STORAGE_KEY) ?? "null").state.accent).toBe("#ff9f0a");
		expect(JSON.parse(p.store.get(STORAGE_KEY) ?? "null").state.motion).toBe("reduced");
		expect(p.attrs.get("data-gz-motion")).toBe("reduced");
		expect(p.css()).toBe(makeRecord({ ...DEFAULT_STATE, accent: "#ff9f0a", motion: "reduced" }).css);
		expect(p.sent.at(-1)?.dark["--accent"]).toBe("#ff9f0a");
		useThemeStore.getState().reset();
		expect(p.attrs.get("data-gz-motion")).toBe("system");
		expect(p.css()).toBe(makeRecord(DEFAULT_STATE).css);
		expect(p.sent.at(-1)?.dark["--accent"]).toBe("#ff744a");
	});
});
