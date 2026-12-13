import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { findChromeExecutable, withBrowserFixture, type BrowserSession } from "./_media-menu-browser-120";
import { mediaMenuFixture120 } from "./_media-menu-fixture-120";

const phase = process.env.MEDIA_MENU120_PHASE ?? "after";
const evidence = process.env.MEDIA_MENU120_EVIDENCE;
const before = phase === "before";
const pause = (browser: BrowserSession) => browser.wait(100);
type Counts = { getAssets: number; findCalls: number; findComparisons: number; handOptions: number; handItems: number; canvasChoices: number };
type Checkpoint = { name: string; selected: string[]; metrics: Counts; menu: unknown[]; actions: unknown[] };

test.skipIf(!findChromeExecutable())("Media menu derives only the opened menu and preserves selection/action contracts", async () => {
	const checkpoints: Checkpoint[] = [];
	const notes: Record<string, unknown> = {};
	await withBrowserFixture(mediaMenuFixture120, async (browser) => {
		const mark = async (name: string) => {
			const data = await browser.evaluate<Omit<Checkpoint, "name">>("({selected:window.__qa.selected(),metrics:window.__qa.metrics(),menu:window.__qa.menu(),actions:window.__actions.slice()})");
			const point = { name, ...data };
			checkpoints.push(point);
			return point;
		};
		const reset = async () => browser.evaluate("window.__qa.reset()");
		const close = async () => {
			await browser.pressKey("Escape", "Escape", 27);
			await pause(browser);
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBe(0);
		};
		const open = async (id: string, mouseDown = true) => {
			if (mouseDown) {
				await browser.evaluate("window.__qa.rightDown(" + JSON.stringify(id) + ")");
				await pause(browser);
			}
			await browser.evaluate("window.__qa.context(" + JSON.stringify(id) + ")");
			await pause(browser);
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBe(1);
		};
		try {
			await browser.wait(300);
			expect(await browser.evaluate("document.querySelectorAll('[data-media-tile]').length")).toBe(64);
			const invariant = await browser.evaluate("window.__qa.invariant()");
			await mark("mounted");

			await reset();
			const target = await browser.evaluate<{ x: number; y: number }>("(()=>{const n=document.querySelector('[data-media-tile=\"media-005\"]'),r=n.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
			await browser.clickMouse(target.x, target.y);
			await pause(browser);
			const single = await mark("closed-single-pointer");
			expect(single.selected).toEqual(["media-005"]);
			expect(single.menu).toHaveLength(0);

			await reset();
			await browser.evaluate("window.__qa.selectAll()");
			await pause(browser);
			const all = await mark("closed-all-keyboard-handler");
			expect(all.selected).toHaveLength(64);
			expect(all.menu).toHaveLength(0);
			for (const point of [single, all]) {
				if (before) {
					expect(point.metrics.findCalls).toBeGreaterThanOrEqual(64);
					expect(point.metrics.handOptions).toBeGreaterThanOrEqual(192);
					expect(point.metrics.canvasChoices).toBeGreaterThanOrEqual(64);
				} else {
					expect(point.metrics.findCalls).toBe(0);
					expect(point.metrics.handOptions).toBe(0);
					expect(point.metrics.canvasChoices).toBe(0);
				}
			}

			// The menu must use display order, not selection order or reversed storage order.
			await browser.evaluate("window.__qa.click('media-001')");
			await pause(browser);
			await browser.evaluate("window.__qa.click('media-000',{metaKey:true})");
			await pause(browser);
			if (!before) {
				// Cancelling a file drag must not silently broaden the draft to every file.
				const drag = (type: string) => browser.evaluate(`(() => {
					const dataTransfer = new DataTransfer();
					dataTransfer.items.add(new File(["video"], "take.mp4", {type: "video/mp4"}));
					document.querySelector("[data-panel-scroll]").dispatchEvent(new DragEvent("${type}", { bubbles: true, dataTransfer }));
				})()`);
				await drag("dragenter");
				await pause(browser);
				expect(await browser.evaluate("Boolean(document.querySelector('[data-media-empty]'))")).toBe(true);
				await drag("dragleave");
				await pause(browser);
				expect(await browser.evaluate("window.__qa.selected()")).toEqual(["media-000", "media-001"]);
				const draft = await browser.evaluate(`(() => {
					let ids;
					window.addEventListener("gz:cut-director", event => { ids = event.detail.ids }, { once: true });
					document.querySelector("[data-media-selection] button").click();
					return ids;
				})()`);
				expect(draft).toEqual(["media-000", "media-001"]);
			}
			await reset();
			await open("media-001");
			const pair = await mark("open-selected-pair");
			expect(pair.selected).toEqual(["media-000", "media-001"]);
			expect(await browser.evaluate("Boolean(document.querySelector('[data-hand=frames]'))")).toBe(true);
			if (!before) expect(pair.metrics.handOptions).toBeGreaterThan(0);
			if (!before) {
				expect(pair.metrics.handOptions).toBeLessThanOrEqual(3);
				expect(pair.metrics.canvasChoices).toBeLessThanOrEqual(3);
				expect(pair.metrics.findCalls).toBeLessThanOrEqual(6);
			}
			// Full-motion exit keeps the menu's payload and width until Radix Presence removes it.
			await browser.evaluate("document.documentElement.dataset.gzMotion='full'");
			await browser.wait(200);
			const beforeExit = await browser.evaluate<{ width: number; labels: string[] }>("(()=>{const n=document.querySelector('[role=menu]');return {width:n.offsetWidth,labels:[...n.querySelectorAll('[role=menuitem]')].map(x=>x.textContent)}})()");
			await browser.pressKey("Escape", "Escape", 27, 0);
			const exit = await browser.evaluate<{ width: number; labels: string[]; animation: string; reduced: boolean } | null>("new Promise(resolve=>requestAnimationFrame(()=>{const n=document.querySelector('[role=menu][data-state=closed]');resolve(n?{width:n.offsetWidth,labels:[...n.querySelectorAll('[role=menuitem]')].map(x=>x.textContent),animation:getComputedStyle(n).animationName,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches}:null)}))");
			notes.fullMotionExit = exit;
			expect(exit).not.toBeNull();
			expect(exit && { width: exit.width, labels: exit.labels }).toEqual(beforeExit);
			expect(exit?.animation).toBe("gz-popover-out");
			await browser.wait(200);
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBe(0);
			await browser.evaluate("document.documentElement.dataset.gzMotion='reduced'");
			await open("media-001");
			await browser.evaluate("document.querySelector('[data-hand=frames]').focus()");
			await browser.pressKey("Enter", "Enter", 13);
			await pause(browser);
			expect(await browser.evaluate("window.__actions")).toEqual([{ kind: "handover", action: "frames", ids: ["media-000", "media-001"] }]);
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBe(0);
			await mark("pair-enter-dispatched");

			// Shift selection remains handled by the real SelectableSurface.
			await browser.evaluate("window.__qa.click('media-003')");
			await pause(browser);
			await browser.evaluate("window.__qa.click('media-006',{shiftKey:true})");
			await pause(browser);
			expect(await browser.evaluate("window.__qa.selected()")).toEqual(["media-003", "media-004", "media-005", "media-006"]);
			await open("media-004");
			expect(await browser.evaluate("document.querySelector('[role=menu]').textContent.includes('Delete 4 items')")).toBe(true);
			await close();

			// Right-clicking an unselected item replaces the group before menu content renders.
			await reset();
			await open("media-007");
			const unselected = await mark("open-unselected-right-click");
			expect(unselected.selected).toEqual(["media-007"]);
			expect(await browser.evaluate("Boolean(document.querySelector('[data-hand=extend]'))")).toBe(true);
			expect(await browser.evaluate("Boolean(document.querySelector('[data-add-selection]'))")).toBe(false);
			await close();

			// Native keyboard context-menu event when this Chromium platform implements it.
			await browser.evaluate("document.querySelector('[data-media-tile=\"media-007\"]').focus()");
			await browser.pressKey("ContextMenu", "ContextMenu", 93);
			await pause(browser);
			notes.nativeKeyboardContextMenu = await browser.evaluate("document.querySelectorAll('[role=menu]').length===1");
			if (!notes.nativeKeyboardContextMenu) await open("media-007", false);
			await browser.pressKey("ArrowDown", "ArrowDown", 40);
			expect(await browser.evaluate("document.activeElement?.getAttribute('role')")).toBe("menuitem");
			await browser.pressKey("End", "End", 35);
			expect(await browser.evaluate("document.activeElement?.textContent")).toBe("Delete");
			await browser.pressKey("Home", "Home", 36);
			expect(await browser.evaluate("document.activeElement?.textContent")).toBe("Open in the source preview");
			await mark("keyboard-navigation");
			await close();

			// Touch/pen trigger is Radix's real 700 ms long-press path; no selection is manufactured.
			await reset();
			await browser.evaluate("window.__qa.touchDown('media-008')");
			await browser.wait(760);
			await browser.evaluate("window.__qa.touchUp('media-008')");
			await pause(browser);
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBeGreaterThan(0);
			const touch = await mark("touch-unselected-long-press");
			expect(touch.selected).toEqual(["media-007"]);
			notes.touchMenus = touch.menu;
			if (await browser.evaluate("Boolean(document.querySelector('[data-hand=extend]'))")) {
				await browser.evaluate("document.querySelector('[data-hand=extend]').click()");
				await pause(browser);
				expect(await browser.evaluate("window.__actions")).toEqual([{ kind: "handover", action: "extend", ids: ["media-008"] }]);
			}
			for (let i = 0; i < 3 && await browser.evaluate("document.querySelectorAll('[role=menu]').length"); i++) {
				await browser.pressKey("Escape", "Escape", 27);
				await pause(browser);
			}
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBe(0);

			// Opening a local tool must survive the context menu closing.
			await open("media-003");
			expect(await browser.evaluate("Boolean(document.querySelector('[data-hand=sound-voiceEnhance]'))")).toBe(true);
			expect(await browser.evaluate("document.querySelector('[data-hand=sound-voiceEnhance]').hasAttribute('data-disabled')")).toBe(true);
			await browser.evaluate("document.querySelector('[data-hand=lipsync]').click()");
			await pause(browser);
			expect(await browser.evaluate("document.querySelector('[data-media-tool-dialog]')?.getAttribute('data-asset-id')")).toBe("media-003");
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBe(0);
			await browser.evaluate("document.querySelector('[data-media-tool-dialog] button').click()");
			await open("media-002");
			await browser.evaluate("document.querySelector('[data-hand=clone-voice]').click()");
			await pause(browser);
			expect(await browser.evaluate("document.querySelector('[data-voice-dialog]')?.getAttribute('data-voice-dialog')")).toBe("take-2.wav");
			expect(await browser.evaluate("document.querySelectorAll('[role=menu]').length")).toBe(0);
			await browser.evaluate("document.querySelector('[data-voice-dialog] button').click()");
			await mark("local-dialogs-after-close");

			await reset();
			await browser.evaluate("window.__qa.click('media-010')");
			await pause(browser);
			const afterClose = await mark("closed-after-all-menus");
			if (!before) {
				expect(afterClose.metrics.findCalls).toBe(0);
				expect(afterClose.metrics.handOptions).toBe(0);
				expect(afterClose.metrics.canvasChoices).toBe(0);
			}
			if (!before && evidence && fs.existsSync(path.join(evidence, "before-media-menu.json"))) {
				const prior = JSON.parse(fs.readFileSync(path.join(evidence, "before-media-menu.json"), "utf8"));
				expect(notes.nativeKeyboardContextMenu).toEqual(prior.notes.nativeKeyboardContextMenu);
				expect(notes.touchMenus).toEqual(prior.notes.touchMenus);
			}
			expect(await browser.evaluate("window.__qa.invariant()")).toEqual(invariant);
			expect(await browser.evaluate("window.__requests")).toEqual([]);
			expect(await browser.evaluate("window.__errors")).toEqual([]);
			if (evidence) {
				fs.mkdirSync(evidence, { recursive: true });
				fs.writeFileSync(path.join(evidence, phase + "-media-grid.png"), Buffer.from(await browser.captureScreenshot(), "base64"));
			}
		} finally {
			if (evidence) {
				fs.mkdirSync(evidence, { recursive: true });
				fs.writeFileSync(path.join(evidence, phase + "-media-menu.json"), JSON.stringify({ phase, source: "assets.tsx actual component", fixtureAssets: 64, notes, checkpoints, errors: await browser.evaluate("window.__errors"), requests: await browser.evaluate("window.__requests") }, null, 2) + "\n");
			}
			await browser.evaluate("window.__qa?.unmount()");
		}
	});
	console.log(JSON.stringify({ phase, checkpoints: checkpoints.map(p => ({ name: p.name, ...p.metrics })), notes }));
}, 55_000);
