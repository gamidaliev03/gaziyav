import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	withBrowserFixture,
	findChromeExecutable,
	type BrowserSession,
} from "@/components/ui/__tests__/_browser-harness";
import { toolbarFixture119 } from "./_toolbar-fixture-119";

const evidence = process.env.TIMELINE_119_EVIDENCE;
const phase = process.env.TIMELINE_119_PHASE ?? "after";
if (evidence) mkdirSync(evidence, { recursive: true });

interface Control {
	name: string;
	disabled: boolean;
	visible: boolean;
	inside: boolean;
	hittable: boolean;
	width: number;
	height: number;
	left: number;
	right: number;
	top: number;
	bottom: number;
}

interface Layout {
	errors: string[];
	width: number;
	height: number;
	scrollWidth: number;
	clientWidth: number;
	scrollLeft: number;
	zoom: number;
	controls: Control[];
}

const readLayout = `(() => {
	const toolbar = document.querySelector('[data-timeline-toolbar]');
	const host = document.querySelector('[data-test-timeline]');
	const frame = host.getBoundingClientRect();
	const controls = [...toolbar.querySelectorAll('button,[role="slider"]')].map(el => {
		const r = el.getBoundingClientRect();
		const visible = r.width > 0 && r.height > 0;
		const hit = visible ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
		return {
			name: el.getAttribute('aria-label'), disabled: !!el.disabled, visible,
			left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
			inside: !visible || (r.left >= frame.left && r.right <= frame.right && r.top >= frame.top && r.bottom <= frame.bottom),
			hittable: !visible || el.contains(hit)
		};
	});
	const scroll = toolbar.parentElement;
	return {
		width: frame.width, height: frame.height,
		scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth, scrollLeft: scroll.scrollLeft,
		zoom: window.__zoom, errors: window.__errors, controls
	};
})()`;

function saveJson(name: string, value: unknown) {
	if (evidence)
		writeFileSync(
			join(evidence, `${phase}-${name}.json`),
			JSON.stringify(value, null, 2),
		);
}

async function clickControl(session: BrowserSession, name: string) {
	const layout = await session.evaluate<Layout>(readLayout);
	const control = layout.controls.find((c) => c.name === name)!;
	await session.clickMouse(
		(control.left + control.right) / 2,
		(control.top + control.bottom) / 2,
	);
	await session.wait(60);
	return {
		hittable: control.hittable,
		inside: control.inside,
		zoom: await session.evaluate<number>("window.__zoom"),
	};
}

describe("119 timeline toolbar access", () => {
	test.skipIf(!findChromeExecutable())(
		"keeps all editing and zoom controls within narrow panels, including recording and keyframe controls",
		async () => {
			const rows = await withBrowserFixture(
				toolbarFixture119,
				async (session) => {
					const rows: Layout[] = [];
					for (const width of [1440, 1024, 720, 640, 560, 480, 420, 400, 360]) {
						await session.evaluate(`window.__setWidth(${width})`);
						await session.wait(70);
						rows.push(await session.evaluate<Layout>(readLayout));
						if (evidence && [1440, 720, 480, 360].includes(width)) {
							writeFileSync(
								join(evidence, `${phase}-${width}.png`),
								Buffer.from(await session.captureScreenshot(), "base64"),
							);
						}
					}
					return rows;
				},
			);
			saveJson("layout", rows);
			for (const row of rows) {
				expect({
					width: row.width,
					clipped: row.controls
						.filter((c) => c.visible && !c.inside)
						.map((c) => c.name),
				}).toEqual({ width: row.width, clipped: [] });
				expect({
					width: row.width,
					blocked: row.controls
						.filter((c) => c.visible && !c.disabled && !c.hittable)
						.map((c) => c.name),
				}).toEqual({ width: row.width, blocked: [] });
			}
			for (const row of rows) {
				expect(row.errors).toEqual([]);
				expect(
					row.controls.filter((c) => c.name === "Zoom" && c.visible),
				).toHaveLength(1);
				expect(row.scrollWidth).toBe(row.clientWidth);
				expect(row.height).toBeLessThanOrEqual(row.width >= 720 ? 32 : 64);
			}
		},
		30_000,
	);

	test.skipIf(!findChromeExecutable())(
		"supports real pointer zoom and Tab navigation without hidden horizontal scrolling",
		async () => {
			const result = await withBrowserFixture(
				toolbarFixture119,
				async (session) => {
					await session.evaluate("window.__setWidth(480)");
					await session.wait(70);
					const zoomIn = await clickControl(session, "Zoom in");
					const zoomOut = await clickControl(session, "Zoom out");
					const zoomFit = await clickControl(session, "Zoom to fit");
					await session.evaluate(
						"window.__setWidth(360); document.body.tabIndex=-1; document.body.focus()",
					);
					await session.wait(70);
					const tabbed: Array<{
						name: string;
						inside: boolean;
						scrollLeft: number;
					}> = [];
					for (let i = 0; i < 20; i++) {
						await session.pressKey("Tab", "Tab", 9, 25);
						const focus = await session.evaluate<{
							name: string;
							inside: boolean;
							scrollLeft: number;
						}>(`(() => {
					const el = document.activeElement;
					const r = el.getBoundingClientRect();
					const host = document.querySelector('[data-test-timeline]').getBoundingClientRect();
					const toolbar = document.querySelector('[data-timeline-toolbar]');
					return {
						name: el.getAttribute('aria-label'),
						inside: r.width > 0 && r.left >= host.left && r.right <= host.right && r.top >= host.top && r.bottom <= host.bottom,
						scrollLeft: toolbar.parentElement.scrollLeft
					};
				})()`);
						if (!focus.name || tabbed.some((f) => f.name === focus.name)) break;
						tabbed.push(focus);
					}
					return {
						zoomIn,
						zoomOut,
						zoomFit,
						tabbed,
						errors: await session.evaluate<string[]>("window.__errors"),
						actions: await session.evaluate<string[]>("window.__actions ?? []"),
					};
				},
			);
			saveJson("input", result);
			expect(result.errors).toEqual([]);
			expect(result.zoomIn.hittable).toBe(true);
			expect(result.zoomIn.inside).toBe(true);
			expect(result.zoomIn.zoom).toBeGreaterThan(1);
			expect(result.zoomOut.zoom).toBeCloseTo(1);
			expect(result.actions).toContain("timeline-zoom-fit");
			for (const name of [
				"Select tool",
				"Undo",
				"More",
				"Stop recording",
				"Main track magnet",
				"Auto snapping",
				"Linkage",
				"Mixer",
				"Zoom to fit",
				"Zoom out",
				"Zoom",
				"Zoom in",
			]) {
				expect(result.tabbed.find((f) => f.name === name)).toEqual({
					name,
					inside: true,
					scrollLeft: 0,
				});
			}
		},
		30_000,
	);

	test.skipIf(!findChromeExecutable())(
		"retains keyboard zoom and focus through width changes and keeps More usable in a short window",
		async () => {
			const result = await withBrowserFixture(
				toolbarFixture119,
				async (session) => {
					await session.evaluate("window.__setWidth(360)");
					await session.wait(70);
					await session.evaluate(
						"document.querySelector('[role=slider][aria-label=Zoom]').focus()",
					);
					await session.pressKey("ArrowRight", "ArrowRight", 39, 50);
					const keyboardZoom = await session.evaluate<number>("window.__zoom");
					const resized = [];
					for (const width of [720, 1440, 360]) {
						await session.evaluate(`window.__setWidth(${width})`);
						await session.wait(60);
						resized.push(
							await session.evaluate(`(() => {
					const active = document.activeElement;
					const r = active.getBoundingClientRect();
					return { name: active.getAttribute('aria-label'), visible: r.width > 0 && r.height > 0, zoom: window.__zoom };
				})()`),
						);
					}
					await session.resize(512, 240);
					await session.evaluate(
						"window.__setWidth(480); document.documentElement.dataset.gzMotion='reduced'",
					);
					await session.wait(70);
					const more = await clickControl(session, "More");
					await session.wait(120);
					const menu = await session.evaluate<{
						height: number;
						top: number;
						bottom: number;
						left: number;
						right: number;
						scrollHeight: number;
						clientHeight: number;
					}>(`(() => {
				const el = document.querySelector('[data-toolbar-more-menu]');
				if (!el) throw new Error("Timeline More menu did not open");
				const r = el.getBoundingClientRect();
				return { height: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
			})()`);
					if (evidence)
						writeFileSync(
							join(evidence, `${phase}-short-more.png`),
							Buffer.from(await session.captureScreenshot(), "base64"),
						);
					await session.pressKey("Escape", "Escape", 27, 50);
					const closed = await session.evaluate(
						"({open:!!document.querySelector('[data-toolbar-more-menu]'),focus:document.activeElement.getAttribute('aria-label')})",
					);
					return {
						keyboardZoom,
						resized,
						more,
						menu,
						closed,
						errors: await session.evaluate<string[]>("window.__errors"),
					};
				},
			);
			saveJson("resize", result);
			expect(result.errors).toEqual([]);
			expect(result.keyboardZoom).toBeGreaterThan(1);
			expect(result.resized).toEqual(
				Array(3).fill({
					name: "Zoom",
					visible: true,
					zoom: result.keyboardZoom,
				}),
			);
			expect(result.more.hittable).toBe(true);
			expect(result.menu.height).toBeGreaterThan(0);
			expect(result.menu.top).toBeGreaterThanOrEqual(8);
			expect(result.menu.bottom).toBeLessThanOrEqual(233);
			expect(result.menu.left).toBeGreaterThanOrEqual(8);
			expect(result.menu.right).toBeLessThanOrEqual(504);
			expect(result.menu.scrollHeight).toBeGreaterThan(
				result.menu.clientHeight,
			);
			expect(result.closed).toEqual({ open: false, focus: "More" });
		},
		30_000,
	);
});
