import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { setLanguage, t } from "@/i18n";
import { RU } from "@/i18n/ru";

const SRC = path.resolve(import.meta.dir, "../..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

/** Extract all `@keyframes <name> { ... }` blocks from CSS or inline CSS string. */
function extractKeyframes(css: string): Array<{ name: string; body: string }> {
	const results: Array<{ name: string; body: string }> = [];
	const re = /@keyframes\s+([\w-]+)\s*\{/g;
	let match: RegExpExecArray | null;
	while ((match = re.exec(css)) !== null) {
		const name = match[1];
		let depth = 1;
		let i = re.lastIndex;
		while (i < css.length && depth > 0) {
			if (css[i] === "{") depth++;
			else if (css[i] === "}") depth--;
			i++;
		}
		results.push({ name, body: css.slice(re.lastIndex, i - 1) });
		re.lastIndex = i;
	}
	return results;
}

/** Extract all `@media (prefers-reduced-motion: reduce) { ... }` blocks from CSS. */
function extractReducedMotionBlocks(css: string): string {
	const chunks: string[] = [];
	const re = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g;
	let match: RegExpExecArray | null;
	while ((match = re.exec(css)) !== null) {
		let depth = 1;
		let i = re.lastIndex;
		while (i < css.length && depth > 0) {
			if (css[i] === "{") depth++;
			else if (css[i] === "}") depth--;
			i++;
		}
		chunks.push(css.slice(re.lastIndex, i - 1));
		re.lastIndex = i;
	}
	return chunks.join("\n");
}

afterEach(() => {
	setLanguage("en");
});

describe("MOT-01: single source of truth motion tokens", () => {
	const globals = read("app/globals.css");
	const skin = read("app/skin.css");
	const themes = read("themes/themes.css");

	test("globals.css defines canonical duration and easing tokens in :root and aliases legacy --gz-t1/--gz-t2/--gz-ease", () => {
		expect(globals).toMatch(/--gz-dur-micro:\s*100ms;/);
		expect(globals).toMatch(/--gz-dur-fast:\s*140ms;/);
		expect(globals).toMatch(/--gz-dur-base:\s*180ms;/);
		expect(globals).toMatch(/--gz-ease-out:\s*cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\);/);
		expect(globals).toMatch(/--gz-ease-in:\s*cubic-bezier\(0\.4,\s*0,\s*1,\s*1\);/);
		expect(globals).toMatch(/--gz-t1:\s*var\(--gz-dur-fast\);/);
		expect(globals).toMatch(/--gz-t2:\s*var\(--gz-dur-base\);/);
		expect(globals).toMatch(/--gz-ease:\s*var\(--gz-ease-out\);/);
	});

	test("skin.css and themes.css do not declare conflicting --gz-ease overrides and theme engine matches --gz-ease-out", () => {
		const engine = read("themes/engine.ts");
		expect(skin).not.toMatch(/--gz-ease\s*:/);
		expect(themes).not.toMatch(/--gz-ease\s*:/);
		expect(engine).toContain('"--gz-ease": "cubic-bezier(0.22, 1, 0.36, 1)"');
	});
});

describe("MOT-02: semantic data-gz-surface & data-gz-scrim enter/exit GPU animations", () => {
	const globals = read("app/globals.css");
	const skin = read("app/skin.css");
	const themes = read("themes/themes.css");
	const dialog = read("components/ui/dialog.tsx");
	const alertDialog = read("components/ui/alert-dialog.tsx");
	const popover = read("components/ui/popover.tsx");
	const dropdown = read("components/ui/dropdown-menu.tsx");
	const select = read("components/ui/select.tsx");
	const contextMenu = read("components/ui/context-menu.tsx");
	const tooltip = read("components/ui/tooltip.tsx");
	const toolWindow = read("components/ui/tool-window.tsx");
	const workspaceWindow = read("components/ui/workspace-window.tsx");

	test("dialog, alert-dialog, and workspace veil carry semantic data-gz-scrim and broken z-250 backdrop selector is eliminated", () => {
		expect(dialog).toContain('data-gz-scrim=""');
		expect(alertDialog).toContain('data-gz-scrim=""');
		expect(workspaceWindow).toContain('data-gz-scrim=""');
		expect(skin).not.toContain(".fixed.inset-0.z-250.backdrop-blur-sm");
		expect(themes).not.toContain(".fixed.inset-0.z-250.backdrop-blur-sm");
		expect(skin).toContain(".dark [data-gz-scrim]");
		expect(themes).toContain("html[data-gz-theme] [data-gz-scrim]");
		// Reduced transparency must disable backdrop-filter on semantic scrims
		const reducedTransparency = themes.slice(themes.indexOf("prefers-reduced-transparency: reduce"));
		expect(reducedTransparency).toContain("[data-gz-scrim]");
	});

	test("DialogContent and AlertDialogContent unify on data-gz-surface=\"dialog\" + bg-popover without shadcn slide-in centering bugs", () => {
		expect(dialog).toContain('data-gz-surface="dialog"');
		expect(alertDialog).toContain('data-gz-surface="dialog"');
		expect(alertDialog).toContain("bg-popover");
		expect(alertDialog).not.toContain("slide-in-from-left-1/2");
		expect(alertDialog).not.toContain("slide-in-from-top-[48%]");
		expect(alertDialog).not.toContain("slide-out-to-left-1/2");
		expect(alertDialog).not.toContain("slide-out-to-top-[48%]");
		// AlertDialog uses role="alertdialog" and must receive L4 dialog styling in themes.css/skin.css/globals.css
		expect(globals).toContain('[role="alertdialog"]');
		expect(skin).toContain('[role="alertdialog"]');
		expect(themes).toContain('[role="alertdialog"]');
	});

	test("popover, dropdown-menu, select, and context-menu carry data-gz-surface=\"popover\"", () => {
		expect(popover).toContain('data-gz-surface="popover"');
		expect(dropdown).toContain('data-gz-surface="popover"');
		expect(select).toContain('data-gz-surface="popover"');
		expect(contextMenu).toContain('data-gz-surface="popover"');
	});

	test("tooltip carries data-gz-surface=\"tooltip\" and removes dead Gmail variants & text-redb-900 typo", () => {
		expect(tooltip).toContain('data-gz-surface="tooltip"');
		expect(tooltip).not.toContain("text-redb-900");
		for (const dead of ["important:", "promotions:", "personal:", "updates:", "forums:", "sidebar:"]) {
			expect(tooltip).not.toContain(dead);
		}
	});

	test("ToolWindow and WorkspaceWindow animate mount-only via one-way data-gz-entering (never replaying on drag/resize release)", () => {
		for (const [name, src] of [
			["tool-window.tsx", toolWindow],
			["workspace-window.tsx", workspaceWindow],
		] as const) {
			expect({ name, hasSurface: src.includes('data-gz-surface="window"') }).toEqual({ name, hasSurface: true });
			expect({ name, hasEnteringAttr: src.includes("data-gz-entering={entering ?") }).toEqual({ name, hasEnteringAttr: true });
			expect({ name, clearsOnAnimEnd: src.includes('animationName === "gz-window-in"') }).toEqual({ name, clearsOnAnimEnd: true });
			expect({ name, clearsOnDragStart: /const startDrag[\s\S]*?setEntering\(false\)/.test(src) }).toEqual({
				name,
				clearsOnDragStart: true,
			});
			expect({ name, hasFallbackTimer: /setTimeout\(\(\) => setEntering\(false\),\s*250\)/.test(src) }).toEqual({
				name,
				hasFallbackTimer: true,
			});
			// Strictly one-way: entering must never be reset back to true after mount
			expect({ name, resetsToTrue: src.includes("setEntering(true)") }).toEqual({ name, resetsToTrue: false });
		}
		// CSS must animate ONLY [data-gz-surface="window"][data-gz-entering], never bare [data-gz-surface="window"] + reversible [data-dragging] toggle
		expect(globals).toMatch(/\[data-gz-surface="window"\]\[data-gz-entering\]\s*\{[^}]*animation:\s*gz-window-in/);
		expect(globals).not.toMatch(/\[data-gz-surface="window"\]\s*\{[^}]*animation:/);
		expect(globals).not.toMatch(/\[data-gz-surface="window"\]\[data-dragging\]/);
	});

	test("globals.css defines GPU enter & exit animations for dialog (individual scale), directional popovers, tooltips, scrims, and mount-only windows", () => {
		const kfs = new Map(extractKeyframes(globals).map((k) => [k.name, k.body]));
		// Dialog uses individual `scale` + `opacity` (never `transform` or `translate`) so centering is untouched
		const dialogIn = kfs.get("gz-dialog-in") ?? "";
		const dialogOut = kfs.get("gz-dialog-out") ?? "";
		expect(dialogIn).toContain("scale: 0.975");
		expect(dialogIn).toContain("opacity: 0");
		expect(dialogIn).not.toContain("transform:");
		expect(dialogIn).not.toContain("translate:");
		expect(dialogOut).toContain("scale: 0.975");
		expect(dialogOut).toContain("opacity: 0");
		expect(globals).toMatch(/\[data-gz-surface="dialog"\]\[data-state="open"\]/);
		expect(globals).toMatch(/\[data-gz-surface="dialog"\]\[data-state="closed"\]/);

		// Popover directional custom properties + enter/exit
		expect(globals).toContain('[data-gz-surface="popover"][data-side="top"]');
		expect(globals).toContain('[data-gz-surface="popover"][data-side="bottom"]');
		expect(globals).toContain('[data-gz-surface="popover"][data-side="left"]');
		expect(globals).toContain('[data-gz-surface="popover"][data-side="right"]');
		const popIn = kfs.get("gz-popover-in") ?? "";
		const popOut = kfs.get("gz-popover-out") ?? "";
		expect(popIn).toContain("scale: 0.97");
		expect(popIn).toContain("--gz-pop-y");
		expect(popOut).toContain("scale: 0.97");
		expect(globals).toMatch(/\[data-gz-surface="popover"\]\[data-state="open"\]/);
		expect(globals).toMatch(/\[data-gz-surface="popover"\]\[data-state="closed"\]/);

		// Tooltip Radix states (delayed-open, instant-open, closed)
		expect(globals).toContain('[data-gz-surface="tooltip"][data-state="delayed-open"]');
		expect(globals).toContain('[data-gz-surface="tooltip"][data-state="instant-open"]');
		expect(globals).toContain('[data-gz-surface="tooltip"][data-state="closed"]');
		expect(globals).toMatch(/gz-tooltip-in\s+110ms\s+var\(--gz-ease-out\)/);
		expect(globals).toMatch(/gz-tooltip-out\s+80ms\s+var\(--gz-ease-in\)/);

		// Scrim enter/exit
		expect(globals).toContain('[data-gz-scrim][data-state="open"]');
		expect(globals).toContain('[data-gz-scrim][data-state="closed"]');

		// Legacy skin/themes sheet/pop overrides must not shadow unified surface animations
		expect(skin).not.toContain("gz-sheet");
		expect(skin).not.toContain("gz-pop");
		expect(themes).not.toContain("gz-sheet");
		expect(themes).not.toContain("gz-pop");
	});
});

describe("MOT-03: tactile controls and zero CPU-paint / layout-thrash animations", () => {
	const globals = read("app/globals.css");
	const skin = read("app/skin.css");
	const themes = read("themes/themes.css");
	const button = read("components/ui/button.tsx");
	const tabs = read("components/ui/tabs.tsx");
	const segmented = read("components/ui/segmented.tsx");
	const board = read("nodes/components/board.tsx");
	const agentView = read("agentview/components/agent-view.tsx");

	test("button, tabs, and segmented controls use crisp tactile GPU/color transitions", () => {
		expect(button).toContain("transition-[transform,background-color,border-color,color,opacity] duration-100 ease-out");
		expect(tabs).toContain("transition-[background-color,color,box-shadow] duration-140 ease-out");
		expect(tabs).toContain('data-gz-tab-panel=""');
		expect(segmented).toContain("transition-[background-color,color,box-shadow] duration-140 ease-out");
	});

	test("zero @keyframes across globals.css, skin.css, themes.css, and board.tsx animate CPU-repainting box-shadow", () => {
		for (const [file, css] of [
			["globals.css", globals],
			["skin.css", skin],
			["themes.css", themes],
			["board.tsx", board],
		] as const) {
			for (const kf of extractKeyframes(css)) {
				expect({ file, name: kf.name, hasBoxShadow: /box-shadow\s*:/.test(kf.body) }).toEqual({
					file,
					name: kf.name,
					hasBoxShadow: false,
				});
			}
		}
	});

	test("board.tsx uses GPU ::after pulse on .gz-node-running with prefers-reduced-motion guard", () => {
		expect(board).toContain(".gz-node-running::after");
		expect(board).toMatch(/@keyframes gz-node-running-pulse[\s\S]*?opacity[\s\S]*?transform:\s*scale/);
		expect(board).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[^}]*\.gz-node-running::after/);
	});

	test("globals.css replaces bouncy pa-pop overshoot with var(--gz-ease-out) and GPU-composited pa-ring", () => {
		expect(globals).not.toContain("cubic-bezier(0.2, 0.9, 0.3, 1.1)");
		expect(globals).toMatch(/\.pa-pop\s*\{[^}]*var\(--gz-ease-out\)/);
		expect(globals).toContain(".pa-ring::after");
	});

	test("agent-view.tsx removes inline <style> keyframes and 1000ms setInterval polling in favor of globals.css + ResizeObserver", () => {
		expect(agentView).not.toContain("<style>");
		expect(agentView).not.toContain("setInterval(measure");
		expect(agentView).toContain("new ResizeObserver");
		expect(globals).toContain("@keyframes agentview-breathe");
		expect(globals).toContain(".agentview-breathe");
	});
});

describe("MOT-04: universal prefers-reduced-motion and timeline/preview zero-overhead contract", () => {
	const globals = read("app/globals.css");
	const reduced = extractReducedMotionBlocks(globals);

	test("prefers-reduced-motion: reduce covers all surfaces, scrims, tab panels, empty states, utility anims, pa-*, pc-*, gz-sweep, and button:active", () => {
		for (const selector of [
			"[data-gz-surface]",
			"[data-gz-scrim]",
			"[data-gz-tab-panel]",
			"[data-gz-empty]",
			".animate-in",
			".animate-out",
			".animate-pulse",
			".animate-accordion-down",
			".animate-accordion-up",
			".pa-blink",
			".pa-eyes-busy",
			".pa-pop",
			".pa-ring",
			".pc-rise",
			".pc-appear",
			".agentview-breathe",
			".gz-sweep::after",
		]) {
			expect(reduced).toContain(selector);
		}
		expect(reduced).toMatch(/button:active\s*\{[^}]*transform:\s*none\s*!important/);
	});

	test("counterexample: prefers-reduced-motion preserves functional .animate-spin loading spinners", () => {
		expect(reduced).not.toContain(".animate-spin");
	});

	test("timeline tracks scroll area strips button press scale and transitions; zero blur/animation added to timeline tracks or preview frame", () => {
		expect(globals).toMatch(/\[data-timeline-tracks-scroll\]\s+button[^{]*:active\s*\{\s*transform:\s*none;/);
		expect(globals).toMatch(/\[data-timeline-tracks-scroll\]\s+button\s*\{\s*transition:\s*none;/);
		expect(globals).not.toMatch(/\[data-timeline-tracks-scroll\][^{]*\{[^}]*(backdrop-filter|box-shadow|animation\s*:)/);
		expect(globals).not.toMatch(/\[data-preview-frame\][^{]*\{[^}]*(backdrop-filter|transition\s*:|animation\s*:)/);
	});
});

describe("I18N-01: global Russian mistranslation & brand consistency sweep", () => {
	test("fixes confirmed live Russian mistranslations and category collisions", () => {
		setLanguage("ru");

		// Settings → General Notifications section (plural, not singular)
		expect(t("Notification")).toBe("Уведомления");
		expect(t("Notifications")).toBe("Уведомления");

		// Settings → Projects → Cache auto-delete ("Автоудаление кэша старше 30 дней", never "дней назад")
		expect(t("Auto delete cache from")).toBe("Автоудаление кэша старше");
		expect(t("days")).toBe("дней");
		expect(t("days ago")).toBe("дней");

		// Timeline Preview axis (editorial Russian, not literal "Ось предпросмотра")
		expect(t("Preview axis")).toBe("Направляющие предпросмотра");
		expect(t("Preview axis")).not.toContain("Ось");
		expect(t("Preview axis settings")).toBe("Настройки направляющих предпросмотра");
		expect(t("Preview axis on")).toBe("Направляющие предпросмотра включены");
		expect(t("Preview axis off")).toBe("Направляющие предпросмотра выключены");

		// Transitions categories disambiguated ("Основные" vs "Базовые", never "Основные" + "Основное")
		expect(t("Essentials")).toBe("Основные");
		expect(t("Basic")).toBe("Базовые");
		expect(t("Essentials")).not.toBe(t("Basic"));

		// Custom aspect ratio keys
		expect(t("Custom ratio")).toBe("Своё");
		expect(t("{label} · custom", { label: "16:9" })).toBe("16:9 · свой");
	});

	test("normalizes Cyrillic brand transliteration «Газияв» to «Gaziyav» across the resolved RU dictionary", () => {
		setLanguage("ru");
		expect(t("The project backup could not be updated. Gaziyav will try again.")).toBe(
			"Не удалось обновить резервную копию проекта. Gaziyav попробует ещё раз.",
		);
		const cyrillicBrandEntries = Object.entries(RU).filter(([, value]) => /газияв/i.test(value));
		expect(cyrillicBrandEntries).toEqual([]);
	});

	test("counterexamples: relative timestamp strings, feminine Custom curve label, and EN mode remain intact", () => {
		setLanguage("ru");
		expect(t("Edited {n} days ago", { n: 3 })).toBe("Изменён 3\u00a0дн. назад");
		expect(t("Custom")).toBe("Своя");

		setLanguage("en");
		expect(t("Notification")).toBe("Notification");
		expect(t("Essentials")).toBe("Essentials");
		expect(t("Basic")).toBe("Basic");
		expect(t("Preview axis")).toBe("Preview axis");
	});
});
