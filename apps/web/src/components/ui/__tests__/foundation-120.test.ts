import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
	type BrowserSession,
	findChromeExecutable,
	withBrowserFixture,
} from "./_browser-harness";
import { foundationFixture120 } from "./_foundation-fixture-120";
import { contrast } from "@/themes/color";

const before = process.env.FOUNDATION120_PHASE === "before";
const osReduced = process.env.FOUNDATION120_OS_REDUCED === "1";
const browserTest = test.skipIf(!findChromeExecutable() || osReduced);
const osTest = test.skipIf(!findChromeExecutable() || !osReduced);

type Bounds = {
	x: number;
	y: number;
	width: number;
	height: number;
	right: number;
	bottom: number;
};
type Paint = {
	rect: Bounds;
	background: string;
	image: string;
	shadow: string;
	color: string;
	outline: string;
	outlineWidth: string;
	outlineStyle: string;
	transform: string;
	filter: string;
	transition: string;
	duration: string;
	animation: string;
	animationDuration: string;
	focus: boolean;
	primaryTop: string;
	primaryBottom: string;
	ring: string;
};
type Shot = {
	window: Paint | null;
	header: Paint | null;
	buttons: Record<string, Paint>;
	idle: Array<{ name: string; iterations: number; duration: number | string }>;
	errors: string[];
	width: number;
	height: number;
	scrollWidth: number;
};

const snapshot = `(() => {
 const read=(el)=>{
  if(!el)return null;const r=el.getBoundingClientRect(),s=getComputedStyle(el);
  return {rect:{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom},background:s.backgroundColor,image:s.backgroundImage,shadow:s.boxShadow,color:s.color,outline:s.outlineColor,outlineWidth:s.outlineWidth,outlineStyle:s.outlineStyle,transform:s.transform,filter:s.filter,transition:s.transitionProperty,duration:s.transitionDuration,animation:s.animationName,animationDuration:s.animationDuration,focus:el.matches(":focus-visible"),primaryTop:s.getPropertyValue("--gz-accent-top").trim(),primaryBottom:s.getPropertyValue("--gz-accent-bottom").trim(),ring:s.getPropertyValue("--ring").trim()};
 };
 const win=document.querySelector('[data-testid="foundation-dialog"]')||document.querySelector('[data-gz-surface="window"]');
 const header=win?.querySelector("[data-dialog-header],[data-tool-window-title],[data-workspace-header]");
 // Floating-window resize handles intentionally sit outside the root; measure its clipped content frame.
 const frame=win?.matches('[data-gz-surface="window"]')?win.firstElementChild:win;
 const ids=["primary-static","primary-wrap","secondary","outline","disabled","destructive","custom-primary","button-link","disabled-link","legacy-primary","timeline-control","tool-primary","tool-cancel","dialog-primary","dialog-cancel"];
 return {window:read(win),header:read(header),buttons:Object.fromEntries(ids.map(id=>[id,read(document.getElementById(id))]).filter(([,v])=>v)),idle:document.getAnimations().filter(a=>a.playState==="running").map(a=>({name:a.animationName??a.transitionProperty??"",iterations:a.effect.getTiming().iterations,duration:a.effect.getTiming().duration})),errors:window.__errors,width:innerWidth,height:innerHeight,scrollWidth:frame?.scrollWidth??document.documentElement.scrollWidth};
})()`;

async function record({
	page,
	name,
	data,
}: {
	page: BrowserSession;
	name: string;
	data: unknown;
}) {
	const folder = process.env.FOUNDATION120_EVIDENCE;
	if (!folder) return;
	fs.mkdirSync(folder, { recursive: true });
	const stem = (before ? "before-" : "after-") + name;
	fs.writeFileSync(
		path.join(folder, stem + ".json"),
		JSON.stringify(data, null, 2),
	);
	fs.writeFileSync(
		path.join(folder, stem + ".png"),
		Buffer.from(await page.captureScreenshot(), "base64"),
	);
}

async function point({
	page,
	selector,
	click = true,
}: {
	page: BrowserSession;
	selector: string;
	click?: boolean;
}) {
	const target = await page.evaluate<{
		x: number;
		y: number;
		hit: boolean;
	}>(`(() => {
 const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error("Missing target");
 el.scrollIntoView({block:"nearest",inline:"nearest"});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
 return {x,y,hit:el.contains(document.elementFromPoint(x,y))};
})()`);
	expect(target.hit).toBe(true);
	if (click) await page.clickMouse(target.x, target.y);
	else await page.moveMouse(target.x, target.y);
	await page.wait(120);
}
async function tabTo({
	page,
	selector,
}: {
	page: BrowserSession;
	selector: string;
}) {
	for (let i = 0; i < 30; i++) {
		if (
			await page.evaluate(
				`document.activeElement===document.querySelector(${JSON.stringify(selector)})`,
			)
		)
			return;
		await page.pressKey("Tab", "Tab", 9, 8);
	}
	throw new Error("Keyboard could not reach " + selector);
}
function rgbHex(color: string) {
	if (color.startsWith("#")) return color;
	const values = color.match(/[\d.]+/g);
	if (!values || values.length < 3)
		throw new Error("Unsupported CSS color: " + color);
	return (
		"#" +
		values
			.slice(0, 3)
			.map((v) => Math.round(Number(v)).toString(16).padStart(2, "0"))
			.join("")
	);
}
function focusVisible(paint: Paint) {
	return (
		paint.focus &&
		Number.parseFloat(paint.outlineWidth) >= 2 &&
		paint.outlineStyle !== "none" &&
		paint.outline !== "rgba(0, 0, 0, 0)"
	);
}
function contained(shot: Shot) {
	expect(shot.errors).toEqual([]);
	expect(shot.window).not.toBeNull();
	expect(shot.window!.rect.x).toBeGreaterThanOrEqual(-1);
	expect(shot.window!.rect.y).toBeGreaterThanOrEqual(-1);
	expect(shot.window!.rect.right).toBeLessThanOrEqual(shot.width + 1);
	expect(shot.window!.rect.bottom).toBeLessThanOrEqual(shot.height + 1);
	expect(shot.scrollWidth).toBeLessThanOrEqual(shot.window!.rect.width + 1);
	expect(shot.idle).toEqual([]);
}

browserTest(
	"120 foundation: real Button variants keep theme identity, visible keyboard focus and precise timeline controls",
	async () => {
		await withBrowserFixture(foundationFixture120, async (page) => {
			await page.wait(180);
			expect(await page.evaluate("window.__errors")).toEqual([]);
			for (const spec of [
				{ look: "minimal", dark: true, lang: "en" },
				{ look: "minimal", dark: false, lang: "ru" },
				{ look: "glass", dark: true, lang: "ru" },
				{ look: "glass", dark: false, lang: "en" },
				{ look: "gold", dark: true, lang: "en" },
			]) {
				await page.evaluate(
					`window.__setTheme(${JSON.stringify(spec.look)},${spec.dark});window.__language(${JSON.stringify(spec.lang)});window.__calls=[];`,
				);
				await page.moveMouse(950, 710);
				await page.wait(180);
				const idle = await page.evaluate<Shot>(snapshot);
				await page.evaluate('document.querySelector("#focus-start").focus()');
				await page.pressKey("Tab", "Tab", 9, 25);
				const focused = await page.evaluate<Shot>(snapshot);
				expect(await page.evaluate("document.activeElement.id")).toBe(
					"primary-static",
				);
				expect(focused.buttons["primary-static"].focus).toBe(true);
				expect(focused.buttons["primary-static"].rect).toEqual(
					idle.buttons["primary-static"].rect,
				);
				if (before) {
					expect(focused.buttons["primary-wrap"].image).toBe("none");
					expect(focusVisible(focused.buttons["primary-static"])).toBe(false);
					expect(focused.buttons["primary-static"].shadow).toBe(
						idle.buttons["primary-static"].shadow,
					);
				} else {
					expect(focusVisible(focused.buttons["primary-static"])).toBe(true);
					expect(focused.buttons["primary-wrap"].image).toContain(
						"linear-gradient",
					);
					expect(focused.buttons["primary-wrap"].image).toBe(
						focused.buttons["primary-static"].image,
					);
					expect(focused.buttons["custom-primary"].image).toBe("none");
					expect(focused.buttons["disabled-link"].image).toBe("none");
					expect(
						contrast(
							rgbHex(focused.buttons.destructive.color),
							rgbHex(focused.buttons.destructive.background),
						),
					).toBeGreaterThanOrEqual(4.5);
					for (const id of [
						"primary-static",
						"primary-wrap",
						"legacy-primary",
						"button-link",
					]) {
						const p = focused.buttons[id];
						expect(
							contrast(rgbHex(p.color), p.primaryTop),
						).toBeGreaterThanOrEqual(4.5);
						expect(
							contrast(rgbHex(p.color), p.primaryBottom),
						).toBeGreaterThanOrEqual(4.5);
						expect(p.transition).not.toMatch(/filter|shadow/);
					}
				}
				expect(focused.buttons.disabled.image).toBe("none");
				expect(focused.buttons.disabled.shadow).toBe("none");
				expect(focused.buttons["legacy-primary"].image).toContain(
					"linear-gradient",
				);
				await record({
					page,
					name: "buttons-" + spec.look + "-" + (spec.dark ? "dark" : "light"),
					data: { spec, idle, focused },
				});
				await page.pressKey("Enter", "Enter", 13, 50);
				expect(await page.evaluate("window.__calls")).toEqual([
					"primary-static",
				]);
				await point({ page, selector: "#primary-wrap" });
				const hovered = await page.evaluate<Shot>(snapshot);
				if (!before) {
					expect(hovered.buttons["primary-wrap"].filter).toBe("none");
					expect(hovered.buttons["primary-wrap"].image).not.toBe(
						focused.buttons["primary-wrap"].image,
					);
				}
				await point({ page, selector: "#timeline-control" });
				const pointer = await page.evaluate<{
					active: boolean;
					transform: string;
					transition: string;
				}>('window.__pointer.findLast(p=>p.id==="timeline-control")');
				expect(pointer.active).toBe(true);
				expect(pointer.transform).toBe("none");
				if (!before) {
					expect(pointer.transition).toBe("none");
					await tabTo({ page, selector: "#secondary" });
					expect(
						focusVisible(
							(await page.evaluate<Shot>(snapshot)).buttons.secondary,
						),
					).toBe(true);
				}
				expect(await page.evaluate("window.__linkRef()")).toBe("A");
				await page.evaluate('document.querySelector("#button-link").focus()');
				await page.pressKey("Enter", "Enter", 13, 50);
				expect(
					await page.evaluate(
						'document.querySelector("#button-link").getAttribute("href")',
					),
				).toBe("#local-result");
				expect(await page.evaluate("window.__calls")).toEqual([
					"primary-static",
					"primary-wrap",
					"timeline",
					"link",
				]);
				expect(await page.evaluate("window.__errors")).toEqual([]);
			}
		});
	},
	30000,
);

browserTest(
	"120 foundation: actual windows retain geometry, actions and focus across compact RU and both materials",
	async () => {
		await withBrowserFixture(foundationFixture120, async (page) => {
			const specs = [
				{
					kind: "tool",
					look: "minimal",
					dark: true,
					lang: "en",
					width: 720,
					height: 540,
					font: 16,
				},
				{
					kind: "tool",
					look: "minimal",
					dark: true,
					lang: "ru",
					width: 320,
					height: 320,
					font: 20,
				},
				{
					kind: "tool",
					look: "minimal",
					dark: false,
					lang: "ru",
					width: 360,
					height: 320,
					font: 24,
				},
				{
					kind: "tool",
					look: "glass",
					dark: true,
					lang: "en",
					width: 720,
					height: 540,
					font: 16,
				},
				{
					kind: "tool",
					look: "glass",
					dark: false,
					lang: "ru",
					width: 720,
					height: 540,
					font: 16,
				},
				{
					kind: "dialog",
					look: "minimal",
					dark: true,
					lang: "en",
					width: 720,
					height: 540,
					font: 16,
				},
				{
					kind: "dialog",
					look: "minimal",
					dark: false,
					lang: "ru",
					width: 360,
					height: 360,
					font: 20,
				},
				{
					kind: "dialog",
					look: "glass",
					dark: true,
					lang: "ru",
					width: 720,
					height: 540,
					font: 16,
				},
				{
					kind: "workspace",
					look: "minimal",
					dark: false,
					lang: "ru",
					width: 720,
					height: 540,
					font: 16,
				},
			];
			for (const spec of specs) {
				await page.resize(spec.width, spec.height);
				await page.evaluate(
					`window.__setTheme(${JSON.stringify(spec.look)},${spec.dark},"system",${spec.font});window.__language(${JSON.stringify(spec.lang)});window.__calls=[];`,
				);
				const opener = "#open-" + spec.kind;
				await page.evaluate(
					`document.querySelector(${JSON.stringify(opener)}).focus()`,
				);
				await page.pressKey("Enter", "Enter", 13, 360);
				const initial = await page.evaluate<Shot>(snapshot);
				contained(initial);
				if (!before) expect(initial.header!.image).toContain("linear-gradient");
				const action =
					spec.kind === "dialog" ? "#dialog-primary" : "#tool-primary";
				await tabTo({ page, selector: action });
				const focused = await page.evaluate<Shot>(snapshot);
				if (!before)
					expect(focusVisible(focused.buttons[action.slice(1)])).toBe(true);
				const button = focused.buttons[action.slice(1)].rect;
				expect(button.x).toBeGreaterThanOrEqual(focused.window!.rect.x - 1);
				expect(button.right).toBeLessThanOrEqual(
					focused.window!.rect.right + 1,
				);
				expect(button.y).toBeGreaterThanOrEqual(focused.window!.rect.y - 1);
				expect(button.bottom).toBeLessThanOrEqual(
					focused.window!.rect.bottom + 1,
				);
				await record({
					page,
					name:
						spec.kind +
						"-" +
						spec.look +
						"-" +
						(spec.dark ? "dark" : "light") +
						"-" +
						spec.width +
						"-" +
						spec.font,
					data: { spec, initial, focused },
				});
				await point({ page, selector: action });
				expect(await page.evaluate("window.__calls")).toEqual([
					spec.kind === "dialog" ? "dialog-create" : "create",
				]);
				if (spec.kind === "tool" && spec.width === 720) {
					if (!before) {
						await page.evaluate("window.__active(false)");
						await page.wait(30);
						const inactive = await page.evaluate<Shot>(snapshot);
						expect(inactive.window!.rect).toEqual(initial.window!.rect);
						expect(inactive.header!.image).not.toBe(initial.header!.image);
						await point({ page, selector: "#tool-primary" });
						expect(
							await page.evaluate(
								'document.querySelector("[data-tool-window]").getAttribute("data-tool-window-active")',
							),
						).toBe("true");
						expect(await page.evaluate("window.__calls")).toEqual([
							"create",
							"create",
						]);
					}
					await point({ page, selector: "[data-tool-window-max]" });
					await point({ page, selector: "[data-tool-window-max]" });
					const restored = await page.evaluate<Shot>(snapshot);
					expect(restored.window!.rect).toEqual(initial.window!.rect);
					expect(restored.idle).toEqual([]);
					expect(
						await page.evaluate(
							'document.querySelector("[data-tool-window]").hasAttribute("data-gz-entering")',
						),
					).toBe(false);
				}
				await page.pressKey("Escape", "Escape", 27, 260);
				expect(await page.evaluate("document.activeElement.id")).toBe(
					opener.slice(1),
				);
				expect(
					await page.evaluate(
						'document.querySelectorAll("[data-gz-surface=window], [data-testid=foundation-dialog]").length',
					),
				).toBe(0);
			}
		});
	},
	30000,
);

browserTest(
	"120 foundation: entrance is bounded, idle settles, and app reduced motion preserves visible controls",
	async () => {
		await withBrowserFixture(foundationFixture120, async (page) => {
			await page.wait(100);
			await page.evaluate('document.querySelector("#open-dialog").focus()');
			await page.pressKey("Enter", "Enter", 13, 0);
			const entering = await page.evaluate<Shot>(snapshot);
			expect(entering.window!.animation).toBe("gz-dialog-in");
			expect(
				Number.parseFloat(entering.window!.animationDuration),
			).toBeLessThanOrEqual(before ? 0.2 : 0.18);
			await page.wait(320);
			expect((await page.evaluate<Shot>(snapshot)).idle).toEqual([]);
			await page.pressKey("Escape", "Escape", 27, 200);
			await page.evaluate(
				'window.__setTheme("minimal",true,"reduced");document.querySelector("#open-tool").focus()',
			);
			await page.pressKey("Enter", "Enter", 13, 40);
			const reduced = await page.evaluate<Shot>(snapshot);
			expect(reduced.window!.animation).toBe("none");
			await tabTo({ page, selector: "#tool-primary" });
			await point({ page, selector: "#tool-primary" });
			expect(
				await page.evaluate(
					'window.__pointer.findLast(p=>p.id==="tool-primary").transform',
				),
			).toBe("none");
			await page.evaluate("window.__progress(64)");
			await page.wait(20);
			const progress = await page.evaluate<{
				value: string;
				transition: string;
				duration: string;
			}>(
				`(() => {const bar=document.querySelector("#fixture-progress"),s=getComputedStyle(bar.firstElementChild);return {value:bar.getAttribute("aria-valuenow"),transition:s.transitionProperty,duration:s.transitionDuration}})()`,
			);
			expect(progress.value).toBe("64");
			if (!before)
				expect(Number.parseFloat(progress.duration)).toBeLessThanOrEqual(0.001);
			await page.wait(300);
			await record({
				page,
				name: "reduced-motion",
				data: {
					entering,
					reduced,
					progress,
					settled: await page.evaluate<Shot>(snapshot),
				},
			});
			expect((await page.evaluate<Shot>(snapshot)).idle).toEqual([]);
		});
	},
	20000,
);

osTest(
	"120 foundation: OS reduced motion suppresses entry and press effects without hiding progress",
	async () => {
		await withBrowserFixture(foundationFixture120, async (page) => {
			expect(
				await page.evaluate(
					'matchMedia("(prefers-reduced-motion: reduce)").matches',
				),
			).toBe(true);
			await page.wait(100);
			await page.evaluate('document.querySelector("#open-tool").focus()');
			await page.pressKey("Enter", "Enter", 13, 40);
			const state = await page.evaluate<Shot>(snapshot);
			expect(state.window!.animation).toBe("none");
			await point({ page, selector: "#tool-primary" });
			expect(
				await page.evaluate(
					'window.__pointer.findLast(p=>p.id==="tool-primary").transform',
				),
			).toBe("none");
			await page.evaluate("window.__progress(64)");
			await page.wait(50);
			expect(
				await page.evaluate(
					'document.querySelector("#fixture-progress").getAttribute("aria-valuenow")',
				),
			).toBe("64");
			expect((await page.evaluate<Shot>(snapshot)).idle).toEqual([]);
			await record({ page, name: "os-reduced-motion", data: state });
		});
	},
	15000,
);
