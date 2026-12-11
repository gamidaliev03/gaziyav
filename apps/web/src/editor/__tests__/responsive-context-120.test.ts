import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import {
	type BrowserSession,
	findChromeExecutable,
	withBrowserFixture,
} from "@/components/ui/__tests__/_browser-harness";
import { responsiveContextFixture120 } from "./_responsive-context-fixture-120";

const before = process.env.RESPONSIVE120_PHASE === "before";
const phase =
	process.env.RESPONSIVE120_LABEL ?? (before ? "before119" : "after120");
const browserTest = test.skipIf(!findChromeExecutable());
const afterTest = test.skipIf(!findChromeExecutable() || before);

async function click({
	page,
	selector,
}: {
	page: BrowserSession;
	selector: string;
}) {
	const point = await page.evaluate<{ x: number; y: number; hit: boolean }>(
		`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error("Missing target: "+${JSON.stringify(selector)});el.scrollIntoView({block:"nearest",inline:"nearest"});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:el.contains(document.elementFromPoint(x,y))};})()`,
	);
	expect(point.hit).toBe(true);
	await page.clickMouse(point.x, point.y);
	await page.wait(90);
}
async function resize({
	page,
	width,
	height = 720,
}: {
	page: BrowserSession;
	width: number;
	height?: number;
}) {
	await page.resize(width, height);
	await page.wait(160);
	expect(await page.evaluate("window.__errors")).toEqual([]);
	expect(
		await page.evaluate(
			'document.querySelector("[data-layout-class]")?.dataset.layoutClass',
		),
	).toBe(width < 940 ? "compact" : "regular");
}
async function model(page: BrowserSession) {
	return page.evaluate(
		"(() => {const {selection,tracks,history,time}=window.__qa.snapshot();return {selection,tracks,history,time}})()",
	);
}
async function shot({ page, name }: { page: BrowserSession; name: string }) {
	const state = await page.evaluate(
		`(() => {const ui=window.__qa.snapshot();const details=window.__hosts.details;const media=window.__hosts.media;return {...ui,layout:document.querySelector("[data-layout-class]")?.dataset.layoutClass,shown:document.querySelector("[data-compact-side]")?.dataset.compactSide??null,detailsConnected:details.isConnected,mediaConnected:media.isConnected,selectedInspectorTab:details.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-inspector-tab-button"),visibleInspector:!!document.querySelector("[data-inspector]"),sameHosts:window.__qa.sameHosts(),errors:window.__errors}})()`,
	);
	const out = process.env.RESPONSIVE120_EVIDENCE;
	if (out) {
		fs.mkdirSync(out, { recursive: true });
		fs.writeFileSync(
			path.join(out, `${phase}-${name}.json`),
			JSON.stringify(state, null, 2),
		);
		fs.writeFileSync(
			path.join(out, `${phase}-${name}.png`),
			Buffer.from(await page.captureScreenshot(), "base64"),
		);
	}
	return state;
}
async function ready(page: BrowserSession) {
	await page.wait(250);
	await page.evaluate("document.fonts.ready");
	expect(await page.evaluate("window.__errors")).toEqual([]);
	expect(
		await page.evaluate(
			'!!document.querySelector("[data-inspector-tab-button=effects]")',
		),
	).toBe(true);
	await page.evaluate("window.__qa.captureHosts()");
}

browserTest(
	"N119-UX-01: actual shell preserves the last side context through wide/compact resize",
	async () => {
		await withBrowserFixture(responsiveContextFixture120, async (page) => {
			await ready(page);
			const original = await model(page);
			for (const spec of [
				{ lang: "en", light: false, font: 16 },
				{ lang: "ru", light: true, font: 20 },
			]) {
				await resize({ page, width: 1440 });
				await page.evaluate(
					`window.__qa.setLanguage(${JSON.stringify(spec.lang)});window.__qa.theme(${spec.light},${spec.font});window.__qa.setSide("media",true)`,
				);
				await page.wait(80);
				await click({
					page,
					selector: '[data-inspector-tab-button="effects"]',
				});
				expect(await page.evaluate("window.__qa.snapshot().inspectorTab")).toBe(
					"effects",
				);
				await shot({ page, name: `${spec.lang}-wide-inspector` });
				await resize({ page, width: 720 });
				expect(
					await page.evaluate(
						'document.querySelector("[data-compact-side]").dataset.compactSide',
					),
				).toBe(before ? "media" : "details");
				expect(await page.evaluate("window.__hosts.details.isConnected")).toBe(
					!before,
				);
				expect(await page.evaluate("window.__qa.snapshot().inspectorTab")).toBe(
					"effects",
				);
				expect(await page.evaluate("window.__qa.sameHosts()")).toBe(true);
				expect(await model(page)).toEqual(original);
				await shot({ page, name: `${spec.lang}-compact-inspector` });

				// Symmetric stale-context counterexample: a remembered Inspector must yield
				// when the user works in Media in the wide layout.
				await click({ page, selector: '[data-compact-tab="details"]' });
				await resize({ page, width: 1440 });
				await click({ page, selector: '[data-tab-group="text"]' });
				expect(await page.evaluate("window.__qa.snapshot().assetTab")).toBe(
					"text",
				);
				await resize({ page, width: 720 });
				expect(
					await page.evaluate(
						'document.querySelector("[data-compact-side]").dataset.compactSide',
					),
				).toBe(before ? "details" : "media");
				expect(await page.evaluate("window.__qa.sameHosts()")).toBe(true);
				expect(await model(page)).toEqual(original);
				await shot({ page, name: `${spec.lang}-compact-media` });
			}
		});
	},
	30000,
);

afterTest(
	"N119-UX-01: keyboard, same-tab clicks and outside controls keep the intended side",
	async () => {
		await withBrowserFixture(responsiveContextFixture120, async (page) => {
			await ready(page);
			const original = await model(page);
			await click({ page, selector: '[data-inspector-tab-button="effects"]' });
			await click({ page, selector: '[data-tab-group="text"]' });
			// The Inspector tab is already active, so a store-tab-change-only fix misses this.
			await click({ page, selector: '[data-inspector-tab-button="effects"]' });
			await click({ page, selector: "#player-outside" });
			await click({ page, selector: "#timeline-outside" });
			await resize({ page, width: 720 });
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe(
				"details",
			);
			await resize({ page, width: 1440 });
			await click({ page, selector: '[data-tab-group="text"]' });
			// Native focusin plus real roving-tab keys keep keyboard work in the Inspector.
			await page.evaluate(
				'document.querySelector("[data-inspector-tab-button=effects]").focus()',
			);
			await page.pressKey("Home", "Home", 36, 80);
			await page.pressKey("End", "End", 35, 80);
			expect(
				await page.evaluate(
					'document.activeElement.getAttribute("data-inspector-tab-button")',
				),
			).toBe("effects");
			await resize({ page, width: 720 });
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe(
				"details",
			);
			await resize({ page, width: 1440 });
			await page.evaluate(
				'document.querySelector("[data-tab-group=avatar]").focus()',
			);
			await page.pressKey("Tab", "Tab", 9, 80);
			expect(await page.evaluate("document.activeElement.id")).toBe(
				"asset-search",
			);
			await resize({ page, width: 720 });
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("media");
			expect(await model(page)).toEqual(original);
			expect(await page.evaluate("window.__qa.sameHosts()")).toBe(true);
			await shot({ page, name: "keyboard-media-context" });
		});
	},
	20000,
);

afterTest(
	"N119-UX-01: fold intent survives wide work and compact reveal commands still open the requested panel",
	async () => {
		await withBrowserFixture(responsiveContextFixture120, async (page) => {
			await ready(page);
			const original = await model(page);
			await click({ page, selector: '[data-inspector-tab-button="effects"]' });
			await resize({ page, width: 720 });
			await click({ page, selector: "[data-compact-fold]" });
			expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(true);
			await resize({ page, width: 1440 });
			await click({ page, selector: '[data-tab-group="text"]' });
			await resize({ page, width: 720 });
			expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(true);
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("media");
			expect(
				await page.evaluate('!!document.querySelector("[data-compact-rail]")'),
			).toBe(true);
			await click({ page, selector: '[data-compact-tab="details"]' });
			expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(false);
			expect(await page.evaluate("window.__qa.snapshot().inspectorTab")).toBe(
				"effects",
			);
			await click({ page, selector: "[data-compact-fold]" });
			await page.evaluate('window.__qa.openAssets("sounds")');
			await page.wait(80);
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe("media");
			expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(false);
			await click({ page, selector: "[data-compact-fold]" });
			await page.evaluate("window.__qa.reveal()");
			await page.wait(80);
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe(
				"details",
			);
			expect(await page.evaluate("window.__qa.snapshot().folded")).toBe(false);
			await resize({ page, width: 1440 });
			await click({ page, selector: '[data-tab-group="text"]' });
			await page.evaluate("window.__qa.reveal()");
			await resize({ page, width: 720 });
			expect(await page.evaluate("window.__qa.snapshot().side")).toBe(
				"details",
			);
			expect(await model(page)).toEqual(original);
			expect(await page.evaluate("window.__qa.sameHosts()")).toBe(true);
			await shot({ page, name: "fold-and-reveal" });
		});
	},
	20000,
);
