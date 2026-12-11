import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { contrast, labL } from "../color";
import { DEFAULT_STATE, ENGINE_VERSION, makeRecord, MODES, normalizeState, resolve, stateOfRecord, themeCss, type ThemeState } from "../engine";
import { ACCENT_SWATCHES, DEFAULT_FAMILY, FAMILIES, familyById } from "../families";
import { STORAGE_KEY, themeBootScript } from "../boot";

/** every look the window ever had and no longer has (27.11): the other plain looks, «As it was», the ten themed skins
 * (Minimal came back on 28.11, WISHES 127) */
const REMOVED = ["frost", "strict", "midnight", "sand", "contrast", "original", "retro95", "terminal", "pixel", "neon", "comic", "sakura", "rose", "arena", "film", "analog"];

// Both variants × accent (the swatches and the hardest colours) × tint × the glass sliders' ends: each text pair the
// engine draws reaches WCAG AA (4.5:1 text, 3:1 shapes and the focus ring), over the worst backdrop the glass can have.
describe("contrast (WCAG AA) of both looks", () => {
	const accents: Array<string | null> = [null, ...ACCENT_SWATCHES.map((s) => s.hex), "#000000", "#ffffff", "#808080", "#ffff00", "#0000ff", "#00ff00", "#7f00ff"];
	const tints: Array<string | null> = [null, "#ff0000", "#0a84ff", "#30d158"];
	for (const family of FAMILIES) {
		for (const mode of MODES) {
			test(`${family.id} · ${mode}`, () => {
				const failures: string[] = [];
				let n = 0;
				for (const accent of accents)
					for (const tint of tints)
						for (const clarity of [0, 50, 100])
							for (const blur of [0, 100]) {
								const state: ThemeState = { ...DEFAULT_STATE, family: family.id, accent, tint, tintAmount: 100, clarity, blur };
								const r = resolve(family, mode, state);
								for (const c of r.checks) {
									n++;
									const k = contrast(c.fg, c.bg);
									if (k + 1e-9 < c.min && failures.length < 5) failures.push(`${c.what}: ${c.fg} on ${c.bg} = ${k.toFixed(2)} (accent ${accent}, tint ${tint}, clarity ${clarity})`);
								}
							}
				expect(n).toBeGreaterThan(1000);
				expect(failures).toEqual([]);
				// ~1 000 states resolved per test: on a Mac busy with builds this takes longer than bun's 5 s
			}, 120_000);
		}
	}
});

const minimal = familyById("minimal")!;
const glass = familyById("glass")!;

describe("two looks: Minimal (the default) and Liquid glass, each dark and light", () => {
	test("the two looks, Minimal first and the default", () => {
		expect(FAMILIES.map((f) => f.id)).toEqual(["minimal", "glass"]);
		expect(FAMILIES.map((f) => f.material)).toEqual(["minimal", "glass"]);
		expect(DEFAULT_FAMILY).toBe("minimal");
		expect(DEFAULT_STATE.family).toBe("minimal");
		expect(DEFAULT_STATE.motion).toBe("system");
		expect(ENGINE_VERSION).toBe(6);
		for (const family of FAMILIES) {
			const record = makeRecord({ ...DEFAULT_STATE, family: family.id });
			expect(record.modes).toEqual(["dark", "light"]);
			expect(record.material).toBe(family.material);
			expect(record.ev).toBe(ENGINE_VERSION);
			expect(record.css).toContain(`html.dark[data-gz-theme="${family.id}"]{`);
			expect(record.css).toContain(`html:not(.dark)[data-gz-theme="${family.id}"]{`);
			expect("skin" in record).toBe(false);
		}
		expect(makeRecord(DEFAULT_STATE).material).toBe("minimal");
	});
	test("the accent changes the variables; the same state gives the same CSS", () => {
		for (const family of ["minimal", "glass"]) {
			const st = { ...DEFAULT_STATE, family };
			const a = themeCss({ ...st, accent: "#ff375f" });
			expect(a).not.toBe(themeCss(st));
			expect(a).toBe(themeCss({ ...st, accent: "#ff375f" }));
		}
	});
	test("Minimal uses D1 Studio Obsidian / Alabaster opaque surfaces, recessed wells, structural edge, primary & AI accents", () => {
		const d = resolve(minimal, "dark", DEFAULT_STATE).vars;
		const l = resolve(minimal, "light", DEFAULT_STATE).vars;
		expect([d["--gz-room"], d["--card"], d["--gz-stage"], d["--secondary"], d["--input"], d["--gz-key"], d["--border"]]).toEqual(["#0d0f14", "#161922", "#08090c", "#212633", "#0e1118", "#2b3142", "#2a3040"]);
		expect([l["--gz-room"], l["--card"], l["--gz-stage"], l["--gz-timeline"], l["--secondary"], l["--border"]]).toEqual(["#e6eaf2", "#ffffff", "#eef1f6", "#f7f9fc", "#ebeff7", "#d3dae6"]);
		expect(d["--foreground"]).toBe("#f4f6fb");
		expect(l["--foreground"]).toBe("#141821");
		// Recessed input well is genuinely darker than elevated panel in dark mode and distinct from raised cards
		expect(labL(d["--input"])).toBeLessThan(labL(d["--card"]));
		expect(d["--input"]).not.toBe(d["--secondary"]);
		for (const v of [d, l]) {
			// Opaque panels, calm neutral room (no room glows), crisp structural edge, subtle shadow, dedicated AI tokens
			expect(v["--gz-panel-fill"]).toBe(v["--gz-panel-matte"]);
			expect(v["--gz-panel-fill"]).toMatch(/^#[0-9a-f]{6}$/);
			expect(v["--gz-room-image"]).toBe("none");
			expect(v["--gz-panel-edge"]).not.toBe("transparent");
			expect(v["--gz-panel-shadow"]).not.toBe("none");
			expect(v["--gz-accent-glow"]).not.toBe("none");
			expect(v["--gz-key-shadow"]).not.toBe("none");
			expect(v["--gz-ai"]).toMatch(/^#[0-9a-f]{6}$/);
			expect(v["--gz-ai"]).not.toBe(v["--primary"]);
			expect(v["--gz-ai"]).not.toBe(v["--destructive"]);
			expect([v["--gz-r-panel"], v["--gz-r-dialog"], v["--gz-r-menu"]]).toEqual(["12px", "14px", "10px"]);
		}
		expect(d["--gz-float"]).toBe("rgb(26 30 41 / 0.96)");
		expect(l["--gz-float"]).toBe("rgb(255 255 255 / 0.97)");
	});
	test("Minimal's sliders and tint belong to the glass: they change nothing in Minimal (and are kept for glass)", () => {
		const base = themeCss(DEFAULT_STATE);
		expect(themeCss({ ...DEFAULT_STATE, tint: "#ff375f", tintAmount: 100, clarity: 0, blur: 100 })).toBe(base);
		expect(themeCss({ ...DEFAULT_STATE, family: "glass", tint: "#ff375f", tintAmount: 100 })).not.toBe(themeCss({ ...DEFAULT_STATE, family: "glass" }));
		expect(normalizeState({ ...DEFAULT_STATE, tint: "#ff375f", clarity: 20 })).toMatchObject({ family: "minimal", tint: "#ff375f", clarity: 20 });
	});
	test("the glass's dark variant is darker than it was (27.11): the panels sit where the chat's pane sat, the player as before", () => {
		const r = resolve(glass, "dark", { ...DEFAULT_STATE, family: "glass" });
		// before: room L* 3.7, timeline 9.4, a shelf over the plain room 11.4 and 15.2 on average, a menu 13.3
		expect(labL(r.vars["--gz-room"])).toBeLessThan(3);
		expect(labL(r.vars["--gz-timeline"])).toBeLessThan(8);
		expect(labL(r.surfaces.s1[0])).toBeLessThan(8);
		expect(labL(r.vars["--gz-panel-matte"])).toBeLessThan(12);
		expect(labL(r.vars["--gz-float-matte"])).toBeLessThan(10);
		// the brightest a shelf gets, over a glow's strongest point (was 19.3)
		expect(Math.max(...r.surfaces.s1.map(labL))).toBeLessThan(15);
		expect(r.vars["--gz-stage"]).toBe("#07080b");
		// and a shelf still stands off the room (S1 on the pixels: test/design-surfaces.mjs), with room to spare
		expect(labL(r.surfaces.s1[0]) - labL(r.vars["--gz-room"])).toBeGreaterThanOrEqual(5);
		expect(labL(r.vars["--gz-timeline"]) - labL(r.vars["--gz-room"])).toBeGreaterThanOrEqual(4.5);
		expect(r.vars["--gz-r-panel"]).toBe("16px");
	});
	test("the glass's light variant keeps its colours", () => {
		const r = resolve(glass, "light", { ...DEFAULT_STATE, family: "glass" });
		expect(r.vars["--gz-room"]).toBe("#e9edf6");
		expect(r.vars["--gz-timeline"]).toBe("#f8fafe");
		expect(r.vars["--gz-panel-matte"]).toBe("#f3f3fc");
		expect(r.vars["--foreground"]).toBe("#161a22");
	});
});

describe("a stored state is made safe", () => {
	test("junk becomes the default", () => {
		expect(normalizeState(null)).toEqual(DEFAULT_STATE);
		expect(normalizeState("x")).toEqual(DEFAULT_STATE);
		expect(normalizeState({ family: "nope", accent: "red", tint: 5, clarity: 900, blur: -4 })).toEqual({ ...DEFAULT_STATE, clarity: 100, blur: 0 });
	});
	test("a good state is kept", () => {
		for (const family of ["minimal", "glass"]) {
			const s = { v: 1 as const, family, accent: "#5e5ce6", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10, motion: "reduced" as const };
			expect(normalizeState(s)).toEqual(s);
		}
	});
	test("a look that is gone becomes Minimal (not glass); the accent, the tint and the sliders are kept", () => {
		for (const family of REMOVED) {
			const s = normalizeState({ v: 1, family, accent: "#FF375F", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10 });
			expect(s).toEqual({ v: 1, family: "minimal", accent: "#ff375f", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10, motion: "system" });
			const record = makeRecord({ ...DEFAULT_STATE, family });
			expect(record.state.family).toBe("minimal");
			expect(record.material).toBe("minimal");
			expect(record.css).toBe(makeRecord(DEFAULT_STATE).css);
		}
	});
	test("the one-time move: legacy records (ev <= 4) open as Minimal; ev 5 & 6 preserve explicit family choice", () => {
		const kept = { accent: "#ff375f", tint: "#30d158", tintAmount: 20, clarity: 80, blur: 10, motion: "system" as const };
		// 1.0.74 (version 4) stored «glass» for everyone; versions 2–3 any look, Minimal and glass among them
		for (const ev of [undefined, 1, 2, 3, 4])
			for (const family of ["glass", "minimal", ...REMOVED])
				expect(stateOfRecord({ state: { v: 1, family, ...kept }, ev })).toEqual({ v: 1, family: "minimal", ...kept });
		// ev 5 & 6 hold the person's own explicit choice between Minimal and Liquid glass
		for (const ev of [5, ENGINE_VERSION]) {
			expect(stateOfRecord({ state: { v: 1, family: "glass", ...kept }, ev })).toEqual({ v: 1, family: "glass", ...kept });
			expect(stateOfRecord({ state: { v: 1, family: "minimal", ...kept }, ev })).toEqual({ v: 1, family: "minimal", ...kept });
		}
		expect(stateOfRecord(makeRecord({ ...DEFAULT_STATE, family: "glass" })).family).toBe("glass");
		// a removed id in a record of this version (never written by the engine) is still Minimal; nothing → the default
		expect(stateOfRecord({ state: { v: 1, family: "retro95" }, ev: ENGINE_VERSION }).family).toBe("minimal");
		for (const junk of [null, undefined, {}, { ev: ENGINE_VERSION }, { state: "x", ev: ENGINE_VERSION }]) expect(stateOfRecord(junk as never)).toEqual(DEFAULT_STATE);
	});
});

// The boot script, run as the page runs it: before the first paint it puts the look on <html>. A record of an older
// engine (a look that is gone, or 1.0.74's forced glass) is never painted: the default Minimal is, in the profile's variant.
describe("the boot script", () => {
	// the fakes are put back after each test (redfix, 14.11): a `window = {}` left behind made 41–51 tests of other folders
	// fail in the same bun process («window.setTimeout is not a function»: code that checks `typeof window` first)
	const FAKED = ["window", "document", "localStorage", "MutationObserver"] as const;
	const g0 = globalThis as unknown as Record<string, unknown>;
	const had = Object.fromEntries(FAKED.map((k) => [k, Object.getOwnPropertyDescriptor(g0, k)]));
	afterEach(() => {
		for (const k of FAKED) {
			const d = had[k];
			if (d) Object.defineProperty(g0, k, d);
			else delete g0[k];
		}
	});
	function page(stored: string | null, cls: string[] = []) {
		const attrs = new Map<string, string>();
		const classes = new Set(cls);
		const styles: Array<{ id: string; textContent: string }> = [];
		const html = {
			classList: { contains: (c: string) => classes.has(c) },
			getAttribute: (k: string) => attrs.get(k) ?? null,
			hasAttribute: (k: string) => attrs.has(k),
			setAttribute: (k: string, v: string) => attrs.set(k, v),
			removeAttribute: (k: string) => attrs.delete(k),
		};
		const store = new Map<string, string>(stored === null ? [] : [[STORAGE_KEY, stored]]);
		const g = globalThis as unknown as Record<string, unknown>;
		const win: Record<string, unknown> = {};
		g.window = win;
		g.document = {
			documentElement: html,
			head: { appendChild: (el: { id: string; textContent: string }) => styles.push(el) },
			getElementById: (id: string) => styles.find((s) => s.id === id) ?? null,
			createElement: () => ({ id: "", textContent: "" }),
		};
		g.localStorage = { getItem: (k: string) => store.get(k) ?? null };
		// the fakes stay for the test's later calls (apply); afterEach puts the real globals back
		new Function(themeBootScript())();
		return {
			attrs,
			css: () => styles.find((s) => s.id === "gz-theme")?.textContent ?? null,
			api: win.__gzTheme as { apply: (r: unknown) => void; record: { state: ThemeState } },
		};
	}
	/** a record as the engine before 27.11 stored it for one of its looks */
	const old = (family: string, extra: Record<string, unknown> = {}) =>
		JSON.stringify({ state: { ...DEFAULT_STATE, family, ...extra }, css: `html:not(.dark)[data-gz-theme="${family}"]{--background:#c0c0c0}html.dark[data-gz-theme="${family}"]{--background:#000080}`, modes: ["dark", "light"], material: "strict", skin: true, ev: 3 });

	test("nothing stored: Minimal in either variant", () => {
		for (const cls of [["dark"], ["light"], []]) {
			const p = page(null, cls);
			expect(p.attrs.get("data-gz-theme")).toBe("minimal");
			expect(p.attrs.get("data-gz-material")).toBe("minimal");
			expect(p.css()).toBe(makeRecord(DEFAULT_STATE).css);
		}
	});
	test("a stored look of this version comes back before the first paint, Minimal or Liquid glass, with its accent", () => {
		for (const family of ["minimal", "glass"]) {
			const record = makeRecord({ ...DEFAULT_STATE, family, accent: "#ff375f", tint: "#30d158", clarity: 80 });
			const p = page(JSON.stringify(record), ["dark"]);
			expect(p.attrs.get("data-gz-theme")).toBe(family);
			expect(p.attrs.get("data-gz-material")).toBe(family);
			expect(p.css()).toBe(record.css);
			expect(p.css()).not.toBe(makeRecord(DEFAULT_STATE).css);
		}
	});
	test("a stored look that is gone is never painted: the first frame is Minimal, dark as dark and light as light", () => {
		for (const family of REMOVED)
			for (const cls of [["dark"], ["light"]]) {
				const p = page(old(family, { accent: "#ff375f" }), cls);
				expect(p.attrs.get("data-gz-theme")).toBe("minimal");
				expect(p.attrs.get("data-gz-material")).toBe("minimal");
				expect(p.attrs.has("data-gz-skin")).toBe(false);
				expect(p.css()).toBe(makeRecord(DEFAULT_STATE).css);
				expect(p.css()).not.toContain(family === "original" ? "#c0c0c0" : `"${family}"`);
			}
	});
	test("1.0.74's glass record (version 4, the real CSS) is not painted: the first frame is Minimal, no flash of glass", () => {
		for (const cls of [["dark"], ["light"]]) {
			const v4 = { ...makeRecord({ ...DEFAULT_STATE, family: "glass", accent: "#ff375f" }), ev: 4 };
			const p = page(JSON.stringify(v4), cls);
			expect(p.attrs.get("data-gz-theme")).toBe("minimal");
			expect(p.attrs.get("data-gz-material")).toBe("minimal");
			expect(p.css()).toBe(makeRecord(DEFAULT_STATE).css);
			expect(p.css()).not.toContain('"glass"');
		}
		// and the glass of versions 2–3
		expect(page(old("glass"), ["dark"]).css()).toBe(makeRecord(DEFAULT_STATE).css);
	});
	test("a record of this version that names a removed look, or no material, falls back to Minimal", () => {
		const fake = { ...makeRecord(DEFAULT_STATE), state: { ...DEFAULT_STATE, family: "retro95" }, css: 'html.dark[data-gz-theme="retro95"]{--background:#000080}' };
		expect(page(JSON.stringify(fake), ["dark"]).css()).toBe(makeRecord(DEFAULT_STATE).css);
		const noMaterial = { ...makeRecord({ ...DEFAULT_STATE, family: "glass" }), material: "strict" };
		expect(page(JSON.stringify(noMaterial), ["dark"]).attrs.get("data-gz-material")).toBe("minimal");
	});
	test("«As it was» stored (no CSS at all) and a broken store fall back to Minimal", () => {
		for (const stored of [JSON.stringify({ state: { ...DEFAULT_STATE, family: "original" }, css: "", modes: [], material: "", ev: 3 }), "{not json", "null", "[]"]) {
			const p = page(stored, ["dark"]);
			expect(p.attrs.get("data-gz-theme")).toBe("minimal");
			expect(p.css()).toBe(makeRecord(DEFAULT_STATE).css);
		}
	});
	test("the page changes the look at once through apply()", () => {
		const p = page(null, ["dark"]);
		const next = makeRecord({ ...DEFAULT_STATE, family: "glass", accent: "#30d158" });
		p.api.apply(next);
		expect(p.css()).toBe(next.css);
		expect(p.attrs.get("data-gz-theme")).toBe("glass");
		expect(p.attrs.get("data-gz-material")).toBe("glass");
		expect(p.api.record.state.accent).toBe("#30d158");
		p.api.apply(makeRecord(DEFAULT_STATE));
		expect(p.attrs.get("data-gz-theme")).toBe("minimal");
		expect(p.attrs.get("data-gz-material")).toBe("minimal");
	});
});

// Nothing of a removed look is left in the sources of the look: no file, no selector, no id, no string.
describe("no trace of a removed look", () => {
	const dir = join(import.meta.dir, "..");
	const read = (f: string) => readFileSync(join(dir, f), "utf8");
	test("the files of the pack and of the skin contract are gone", () => {
		const files = readdirSync(dir);
		for (const f of ["looks.ts", "looks2.ts", "looks3.ts", "skin.ts"]) expect(files).not.toContain(f);
	});
	test("themes.css knows the two looks only, and Minimal's own rules are back", () => {
		const css = read("themes.css");
		const ok = (m: string) => m === "glass" || m === "minimal";
		expect(css).not.toContain("data-gz-skin");
		expect(css).not.toContain("data-theme-tile");
		expect([...css.matchAll(/data-gz-material="([a-z0-9]+)"/g)].map((m) => m[1]).filter((m) => !ok(m))).toEqual([]);
		expect([...css.matchAll(/data-gz-theme="([a-z0-9]+)"/g)].map((m) => m[1]).filter((m) => !ok(m))).toEqual([]);
		expect(css).toContain('html[data-gz-material="minimal"] .pc-header button:is(.bg-secondary');
		for (const id of REMOVED.filter((x) => !["contrast", "strict", "film", "original"].includes(x))) expect(css).not.toMatch(new RegExp(`\\b${id}\\b`));
	});
	test("the engine's CSS and the Settings section name no other look", () => {
		for (const family of ["minimal", "glass"]) {
			const css = makeRecord({ ...DEFAULT_STATE, family, accent: "#ff9f0a", tint: "#bf5af2" }).css;
			expect([...css.matchAll(/data-gz-theme="([a-z0-9]+)"/g)].map((m) => m[1]).filter((m) => m !== family)).toEqual([]);
			expect(css).not.toContain("--gz-clip-");
			expect(css).not.toContain("--gz-font-head");
		}
		const section = read("appearance-section.tsx");
		expect(section).not.toContain("data-theme-tile");
		expect(section).not.toContain("data-theme-more");
		for (const id of REMOVED) expect(section).not.toContain(`"${id}"`);
		for (const f of ["engine.ts", "families.ts", "store.ts", "boot.ts", "theme-host.tsx", "appearance-section.tsx", "chat-look.ts"]) expect(read(f)).not.toMatch(/from "\.\/(skin|looks\d?)"/);
	});
});
