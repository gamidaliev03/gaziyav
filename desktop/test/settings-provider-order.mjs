// Run on a test bundle with STUDIO_APP_BUNDLE, STUDIO_TEST_DIR and STUDIO_TEST_OUT.
import assert from "node:assert/strict";
import path from "node:path";
import { start, OUT } from "./editor4-lib.mjs";

const page = await start();
try {
	await page.send("Emulation.setDeviceMetricsOverride", { width: 720, height: 600, deviceScaleFactor: 1, mobile: false });
	await page.click('header button:is([aria-label="Settings"],[aria-label="Настройки"])');
	await page.click("[data-settings-section=ai]");
	const selected = (id) => `document.querySelector('[data-generation-backend]')?.dataset.generationBackend === '${id}' && !document.querySelector('[data-generation-provider=${id}]').disabled`;
	const input = (selector) => `document.querySelector('${selector}')`;
	const fields = ["[data-modal-token-id]", "[data-modal-token-secret]", "[data-wavespeed-key]"];
	await page.waitFor(selected("modal"));
	for (const selector of fields) {
		await page.eval(`${input(selector)}.focus()`);
		await page.send("Input.insertText", { text: "qa-unsaved-draft" });
	}
	await page.eval(`document.querySelector('[data-settings-body]').scrollTop = 0`);
	await page.eval(`void (window.__qaDraftNodes = [...document.querySelectorAll('${fields.join(",")}')])`);
	for (const [step, active] of ["modal", "wavespeed", "modal"].entries()) {
		if (step) await page.click(`[data-generation-provider=${active}]`);
		await page.waitFor(selected(active));
		const order = await page.eval(`(() => {
			const host = document.querySelector('[data-settings-ai]');
			const groups = [...host.querySelectorAll('[data-settings-group]')];
			const first = groups[1].getBoundingClientRect();
			const body = host.closest('[data-settings-body]').getBoundingClientRect();
			return {
				groups: groups.map(el=>el.dataset.settingsGroup),
				jumps: [...host.querySelectorAll('[data-service-jump]')].map(el=>el.dataset.serviceJump),
				firstCardVisible: first.top >= body.top && first.top + 50 <= body.bottom,
				drafts: window.__qaDraftNodes.every(el=>el.isConnected && el.value === "qa-unsaved-draft"),
			};
		})()`);
		console.log(active, JSON.stringify(order));
		await page.screenshot(path.join(OUT, `services-${step}-${active}.png`));
		const providers = active === "modal" ? ["modal", "wavespeed"] : ["wavespeed", "modal"];
		assert.deepEqual(order.groups.slice(0, 3), ["generation-backend", ...providers]);
		assert.deepEqual(order.jumps.slice(0, 3), order.groups.slice(0, 3));
		assert.equal(order.firstCardVisible, true);
		assert.equal(order.drafts, true);
		for (const id of [providers[1], "generation-backend"]) {
			await page.click(`[data-service-jump=${id}]`);
			assert.equal(await page.eval("document.activeElement.dataset.settingsGroup"), id);
		}
	}
	console.log("PASS both providers, anchored focus, draft fields, and first visible connection");
} finally {
	await page.close();
}
