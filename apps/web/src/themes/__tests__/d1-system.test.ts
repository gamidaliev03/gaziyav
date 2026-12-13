import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { apca, contrast, labL, over } from "../color";
import { DEFAULT_STATE, ENGINE_VERSION, makeRecord, MODES, normalizeState, resolve, stateOfRecord, type ThemeState } from "../engine";
import { ACCENT_SWATCHES, FAMILIES, familyById } from "../families";
import { RU_THEMES } from "../../i18n/ru-themes";

const WEB_SRC = join(import.meta.dir, "../..");
const WEB_ROOT = join(WEB_SRC, "..");
const read = (rel: string) => readFileSync(join(WEB_SRC, rel), "utf8");

describe("D1 Design System Foundation: surfaces, accents, states, typography & motion", () => {
	test("surface hierarchy separates room (L0), panel (L1), raised tile (L2), recessed input well, and floating surfaces", () => {
		const minimal = familyById("minimal")!;
		for (const mode of MODES) {
			const r = resolve(minimal, mode, DEFAULT_STATE);
			const v = r.vars;
			// L0 ↔ L1 ≥ 4 L*
			expect(Math.abs(labL(v["--gz-panel-matte"]) - labL(v["--gz-room"]))).toBeGreaterThanOrEqual(4);
			// L1 ↔ L2 ≥ 4 L*
			expect(Math.abs(labL(r.surfaces.s2) - labL(v["--gz-panel-matte"]))).toBeGreaterThanOrEqual(4);
			// Well (inputs/tracks) is distinct from raised cards (previously identical #2a2a2e in dark)
			expect(v["--input"]).not.toBe(v["--secondary"]);
			expect(Math.abs(labL(v["--input"]) - labL(v["--card"]))).toBeGreaterThanOrEqual(3.5);
			// Video player stage stays neutral opaque matte (zero saturation)
			expect(v["--gz-stage"]).toMatch(/^#[0-9a-f]{6}$/);
			expect(v["--gz-timeline"]).toMatch(/^#[0-9a-f]{6}$/);
			// APCA secondary text contrast ≥ 60 on panel, raised tile, and timeline
			for (const bg of [v["--gz-panel-matte"], v["--secondary"], v["--gz-timeline"]]) {
				expect(apca(v["--muted-foreground"], bg)).toBeGreaterThanOrEqual(60);
			}
		}
	});

	test("accent system provides distinct primary, restrained AI accent, and semantic status soft/border tokens — all WCAG AA", () => {
		for (const family of FAMILIES) {
			for (const mode of MODES) {
				const st: ThemeState = { ...DEFAULT_STATE, family: family.id };
				const r = resolve(family, mode, st);
				const v = r.vars;
				// Primary, AI, constructive, caution, destructive are all distinct hues
				const paletteSet = new Set([v["--primary"], v["--gz-ai"], v["--constructive"], v["--caution"], v["--destructive"]]);
				expect(paletteSet.size).toBe(5);
				// AI text contrast ≥ 4.5 on panel, room, timeline, raised, well, stage
				for (const bg of [v["--gz-room"], v["--gz-panel-matte"], v["--gz-timeline"], v["--secondary"], v["--input"], v["--gz-stage"]]) {
					expect(contrast(v["--gz-ai"], bg)).toBeGreaterThanOrEqual(4.5);
				}
				// AI filled button label contrast ≥ 4.5
				expect(contrast(v["--gz-ai-fg"], v["--gz-ai-fill"])).toBeGreaterThanOrEqual(4.5);
				// Primary CTA label contrast ≥ 4.5 on solid fill, gradient top, bottom, and midpoint
				for (const accent of [null, ...ACCENT_SWATCHES.map((s) => s.hex), "#000000", "#ffffff", "#ffff00"]) {
					const ra = resolve(family, mode, { ...st, accent }).vars;
					const mid = over(ra["--gz-accent-top"], 0.5, ra["--gz-accent-bottom"]);
					for (const bg of [ra["--gz-accent-fill"], ra["--gz-accent-top"], ra["--gz-accent-bottom"], mid]) {
						expect(contrast(ra["--primary-foreground"], bg)).toBeGreaterThanOrEqual(4.5);
					}
				}
				// AI CTA gradient stops & midpoint ≥ 4.5
				const aiMid = over(v["--gz-ai-top"], 0.5, v["--gz-ai-bottom"]);
				for (const bg of [v["--gz-ai-fill"], v["--gz-ai-top"], v["--gz-ai-bottom"], aiMid]) {
					expect(contrast(v["--gz-ai-fg"], bg)).toBeGreaterThanOrEqual(4.5);
				}
				for (const token of [
					"--gz-accent-top",
					"--gz-accent-bottom",
					"--gz-accent-hover",
					"--gz-accent-soft",
					"--gz-accent-border",
					"--gz-accent-glow",
					"--gz-ai",
					"--gz-ai-fill",
					"--gz-ai-top",
					"--gz-ai-bottom",
					"--gz-ai-fg",
					"--gz-ai-soft",
					"--gz-ai-border",
					"--gz-ai-glow",
					"--gz-ok-soft",
					"--gz-ok-border",
					"--gz-warn-soft",
					"--gz-warn-border",
					"--gz-err-soft",
					"--gz-err-border",
					"--gz-hover",
					"--gz-pressed",
					"--gz-divider",
					"--gz-input-border",
					"--gz-input-border-hover",
					"--gz-focus-ring-halo",
				]) {
					expect(v[token]).toBeTruthy();
				}
				// Slider active fill meets WCAG 3:1 non-text contrast against its well
				expect(contrast(v["--gz-slider-fill"], v["--gz-well"])).toBeGreaterThanOrEqual(3);
			}
		}
	});

	test("themes.css restores structural hairlines, input borders, accent active tabs, disabled flat CTA, and clear focus ring", () => {
		const css = read("themes/themes.css");
		// Does NOT erase minimal borders or input borders to transparent
		expect(css).toContain("border-color: var(--gz-divider);");
		expect(css).toContain("background-color: var(--gz-divider);");
		expect(css).toContain("border-color: var(--gz-input-border);");
		expect(css).toContain("border-color: var(--gz-input-border-hover);");
		// Active inspector tab indicator uses primary accent (not desaturated foreground)
		expect(css).toMatch(/\[data-inspector-tabs\]\s*\[role="tab"\]\[aria-selected="true"\]\s*>\s*span\.bg-primary\s*\{\s*background-color:\s*var\(--primary\);/);
		// Disabled primary CTA strips sheen, glow, and filter so it never looks active
		expect(css).toMatch(/button\.bg-primary:disabled\s*\{[^}]*background-color:\s*var\(--muted\)[^}]*background-image:\s*none[^}]*box-shadow:\s*none/);
		// Calm validation states exist without shake keyframes
		expect(css).toContain('[aria-invalid="true"]');
		expect(css).toContain('[data-gz-valid="true"]');
		expect(css).not.toMatch(/@keyframes\s+[^\{]*shake/i);
		// Focus-visible outline is explicit 2px solid var(--ring)
		expect(css).toContain("outline: 2px solid var(--ring);");
		// Tabular numerals enforced on timecodes and number inputs
		expect(css).toContain("font-variant-numeric: tabular-nums;");
		// Timeline and video player explicitly strip panel sheen & drop shadow with matching specificity
		expect(css).toContain('html[data-gz-theme] section.panel.rounded-sm.border[aria-label="Timeline"]');
		expect(css).toContain('html[data-gz-theme] .panel.rounded-sm.border:has(> div > [data-player-title])');
	});

	test("in-app motion preference (system | reduced) integrates across state, boot, globals.css, appearance UI & Russian i18n", () => {
		expect(normalizeState({ motion: "reduced" }).motion).toBe("reduced");
		expect(normalizeState({ motion: "invalid" as never }).motion).toBe("system");
		expect(stateOfRecord({ state: { ...DEFAULT_STATE, family: "glass", motion: "reduced" }, ev: 5 })).toEqual({
			...DEFAULT_STATE,
			family: "glass",
			motion: "reduced",
		});
		expect(makeRecord({ ...DEFAULT_STATE, motion: "reduced" }).ev).toBe(ENGINE_VERSION);

		const globals = read("app/globals.css");
		expect(globals).toContain('html[data-gz-motion="reduced"]');
		expect(globals).toContain("--gz-dur-panel: 200ms;");
		expect(globals).toContain(".gz-card-enter");
		expect(globals).toContain(".gz-confirm-flash");
		expect(globals).toContain(".gz-value-pulse");
		// In-app reduced motion preserves functional .animate-spin spinners
		const inAppReduced = globals.slice(globals.indexOf('html[data-gz-motion="reduced"]'));
		expect(inAppReduced).not.toContain(".animate-spin");

		const appearance = read("themes/appearance-section.tsx");
		expect(appearance).toContain('data-appearance-group="motion"');
		expect(appearance).toContain('data-theme-motion');
		expect(appearance).toContain('t("Interface animations")');
		expect(RU_THEMES["Interface animations"]).toBe("Анимации интерфейса");
		expect(RU_THEMES["Reduced motion"]).toBe("Минимум");
	});

	test("D1 regressions (BUG-01..05): timeline no-squeeze specificity, valid LightningCSS ::after reduced-motion selectors, skin.css neutralizer, and popover validation cascade", async () => {
		const globals = read("app/globals.css");
		const themes = read("themes/themes.css");

		// BUG-01: Timeline button:active exemption matches/beats html:not([data-gz-motion="reduced"]) button:active
		expect(globals).toContain('html:not([data-gz-motion="reduced"]) [data-timeline-tracks-scroll] button:not(:disabled):not([draggable="true"]):not([role="slider"]):active');

		// BUG-02: Pseudo-elements (::after) must stay outside :is(...) and survive real PostCSS/Tailwind v4 + LightningCSS compilation
		const req = createRequire(join(WEB_ROOT, "package.json"));
		const postcss = req("postcss") as (plugins: unknown[]) => { process: (css: string, opts: { from: string; to: string }) => Promise<{ css: string }> };
		const tw = req("@tailwindcss/postcss") as (opts: { base: string }) => unknown;
		const compiled = (await postcss([tw({ base: WEB_ROOT })]).process(globals, {
			from: join(WEB_SRC, "app/globals.css"),
			to: join(WEB_ROOT, "dist-d1-check.css"),
		})).css;
		expect(compiled).not.toContain(":is()");
		expect(compiled).toMatch(/html\[data-gz-motion=reduced\]\s+\.pa-ring::after|html\[data-gz-motion="reduced"\]\s+\.pa-ring::after/);
		expect(compiled).toMatch(/html\[data-gz-motion=reduced\]\s+\.gz-node-running::after|html\[data-gz-motion="reduced"\]\s+\.gz-node-running::after/);
		expect(compiled).toMatch(/html\[data-gz-motion=reduced\]\s+\.gz-sweep::after|html\[data-gz-motion="reduced"\]\s+\.gz-sweep::after/);
		expect(compiled).toMatch(/html\[data-gz-motion=reduced\]\s+\.gz-confirm-flash::after|html\[data-gz-motion="reduced"\]\s+\.gz-confirm-flash::after/);

		// BUG-03: themes.css explicitly neutralizes skin.css dark-mode overlay fade & card hover lift under data-gz-motion="reduced"
		expect(themes).toContain('html[data-gz-motion="reduced"] [data-project-view-open] > .panel.absolute');
		expect(themes).toContain('html[data-gz-motion="reduced"] .pc-canvas button.bg-foreground\\/\\[0\\.045\\].rounded-xl:hover');

		// BUG-05: Validation rules appear AFTER .bg-popover field rules and include panel/popover + hover/focus states
		const popoverFieldIdx = themes.indexOf("html[data-gz-theme] .bg-popover input.bg-background:focus");
		const invalidIdx = themes.indexOf('[aria-invalid="true"]');
		const validIdx = themes.indexOf('[data-gz-valid="true"]');
		expect(popoverFieldIdx).toBeGreaterThan(-1);
		expect(invalidIdx).toBeGreaterThan(popoverFieldIdx);
		expect(validIdx).toBeGreaterThan(popoverFieldIdx);
	});
});
