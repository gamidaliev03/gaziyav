// STUDIO_APP_BUNDLE=… STUDIO_TEST_DIR=… STUDIO_DEBUG_PORT=… STUDIO_PORT=… node test/node-model-price.mjs
import assert from "node:assert/strict";
import path from "node:path";
import http from "node:http";

let jobs = 0;
const fake = http.createServer((req, res) => {
	const route = new URL(req.url, "http://127.0.0.1").pathname;
	const catalog = ["h3-image-quick", "qwen3-tts", "tbdub-teacher"].map(id => ({ id }));
	const replies = {
		"/api/health": { ok: true, version: "model-selector-fixture" },
		"/api/connection": { ok: true, version: "model-selector-fixture" },
		"/api/catalog": { models: catalog },
		"/api/voice-presets": { items: [], total: 0 },
		"/api/stats": { today_usd: 0, daily_cap_usd: 1 },
		"/api/spend-summary": { today_usd: 0, daily_cap_usd: 1 },
	};
	if (route === "/api/jobs" && req.method === "POST") jobs++;
	res.writeHead(route in replies ? 200 : 404, { "Content-Type": "application/json" });
	res.end(JSON.stringify(replies[route] ?? { detail: "Not available in the model selector fixture" }));
});
await new Promise(resolve => fake.listen(0, "127.0.0.1", resolve));
const local = `http://127.0.0.1:${fake.address().port}`;
process.env.STUDIO_FAKE_NET = local;
process.env.MODAL_TEST_URL = local;
process.env.MODAL_TEST_KEY = "local-model-selector-fixture";

const L = await import("./editor4-lib.mjs");
const name = "MiniMax H3 Image quick";
const otherName = "A much longer image model name for narrow canvas cards";
const models = [
	{ id: "modal/h3-image-quick", kind: "image", api: "modal", title: name, maker: "MiniMax", usd: 0.0489, default: true },
	{ id: "modal/another-qa-image", kind: "image", api: "modal", title: otherName, maker: "Fixture", usd: 0.125 },
];
const store = "window.__gzNodes.store.getState()";
const find = (selector) => `document.querySelector(${JSON.stringify(selector)})`;
let p;
const click = async (selector) => {
	await p.waitFor(`!!${find(selector)}`, { label: selector });
	const point = await L.boxOf(p, selector);
	assert.ok(point, selector);
	await p.mouse(point.x, point.y);
};

function bounds(element) {
	const { left, right, top, bottom } = element.getBoundingClientRect();
	return { left, right, top, bottom };
}

try {
	p = await L.start();
	await L.newProject(p);
	await p.eval(`(() => {
		const original = window.fetch.bind(window);
		window.fetch = (input, init) => {
			const url = String(input instanceof Request ? input.url : input);
			if (url.includes('/api/cloud/models/image')) return Promise.resolve(Response.json({ models: ${JSON.stringify(models)} }));
			if (url.includes('/api/cloud/models/video')) return Promise.resolve(Response.json({ models: [{ id: 'modal/qa-video', title: 'Fixture video model', kind: 'video', mode: 'text', api: 'modal', usd: 0.125, unit: 'second', default: true }] }));
			if (url.endsWith('/api/cloud/estimate')) return Promise.resolve(Response.json({ cost: 0.0489, exact: false }));
			if (url.endsWith('/api/cloud/generate')) throw new Error('This selector test cannot submit a generation.');
			return original(input, init);
		};
	})()`);
	await L.openPlace(p, "avatar", "-");
	if (await p.eval(`!!${find("[data-hub-back]")}`)) await click("[data-hub-back]");
	await click("[data-hub-canvas]");
	await p.waitFor(`!!window.__gzNodes && ${store}.open`, { label: "canvas open" });
	const id = await p.eval(`(() => {
		const state = ${store};
		state.showBoard(state.addBoard('Model price QA'));
		return state.addNode('picture', { x: 60, y: 80 }, { mode: 'generate' });
	})()`);
	const card = `[data-node-card=${JSON.stringify(id)}]`;
	const trigger = `${card} [data-node-model]`;
	await p.waitFor(`${find(trigger)}?.getAttribute('data-node-models') === '2'`, { label: "picture model catalog" });

	for (const { cardWidth, width, height } of [{ cardWidth: 288, width: 1440, height: 900 }, { cardWidth: 208, width: 900, height: 700 }]) {
		await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
		await p.eval(`${store}.resizeNode(${JSON.stringify(id)}, { w: ${cardWidth}, h: 480 })`);
		await p.waitFor(`Math.round(${find(card)}?.getBoundingClientRect().width) === ${cardWidth}`, { label: `${cardWidth}px card width` });
		await click("[data-canvas-fit]");
		const result = await p.eval(`(() => {
			const button = ${find(trigger)};
			const name = button.querySelector('[data-node-model-name]');
			const price = button.querySelector('[data-node-model-price]');
			const range = document.createRange();
			const legacy = [...button.querySelectorAll('span')].find(element => element.firstChild?.nodeType === Node.TEXT_NODE && element.firstChild.data.endsWith('$0.0489'));
			if (legacy) {
				const text = legacy.firstChild;
				range.setStart(text, text.length - '$0.0489'.length);
				range.setEnd(text, text.length);
			}
			const bounds = ${bounds.toString()};
			return { dpr: devicePixelRatio, name: name?.textContent, price: price?.textContent,
				label: button.getAttribute('aria-label'), title: button.title, box: bounds(button),
				priceBox: price && bounds(price), nameBox: name && bounds(name),
				priceOverflow: price && (price.scrollWidth - price.clientWidth),
				legacyPriceRight: legacy && range.getBoundingClientRect().right,
				legacyClipRight: legacy && bounds(legacy.parentElement).right };
		})()`);
		assert.equal(result.dpr, 2);
		await p.screenshot(path.join(L.OUT, `node-model-price-${cardWidth}-${process.env.EXPECT_BEFORE ? "before" : "after"}.png`));
		if (process.env.EXPECT_BEFORE) {
			assert.ok(result.legacyPriceRight > result.legacyClipRight, `Legacy price should be clipped at ${cardWidth}px: ${JSON.stringify(result)}`);
			console.log(`Observed clipped legacy price at ${cardWidth}px and 2× DPR: ${JSON.stringify(result)}`);
			continue;
		}
		assert.equal(result.name, name);
		assert.equal(result.price, "$0.0489");
		assert.ok(result.label.includes(name) && result.label.includes("$0.0489"));
		assert.ok(result.title.includes(name));
		assert.ok(result.priceBox.top >= result.nameBox.bottom - 1);
		assert.ok(result.priceBox.right <= result.box.right && result.priceBox.bottom <= result.box.bottom && result.priceOverflow <= 1);
		console.log(`Full price visible on its own row at ${cardWidth}px and 2× DPR`);
	}

	if (!process.env.EXPECT_BEFORE) {
		await click(trigger);
		const row = `[data-node-model-row=${JSON.stringify(models[1].id)}]`;
		await p.waitFor(`!!${find(row)}`, { label: "alternative model in open list" });
		assert.equal(await p.eval(`${find(row)}.querySelector('[data-node-model-option-price]').textContent`), "$0.125");
		assert.ok((await p.eval(`${find(row)}.getAttribute('aria-label')`)).includes(otherName));
		await p.screenshot(path.join(L.OUT, "node-model-price-menu.png"));
		await p.key("ArrowDown");
		await p.key("Enter");
		await p.waitFor(`${find(trigger)}?.getAttribute('aria-label')?.includes(${JSON.stringify(otherName)})`, { label: "keyboard selects the alternate model" });
		assert.equal(await p.eval(`${find(trigger)}.querySelector('[data-node-model-price]').textContent`), "$0.125");
		const unsupported = "modal/removed-model-from-an-older-project";
		await p.eval(`${store}.setParams(${JSON.stringify(id)}, { model: ${JSON.stringify(unsupported)} })`);
		await p.waitFor(`${find(trigger)}?.getAttribute('aria-label')?.includes(${JSON.stringify(unsupported)})`, { label: "unsupported saved model remains identifiable" });
		assert.equal(await p.eval(`!!${find(trigger)}.querySelector('[data-node-model-price]')`), false);
		console.log("Open menu, keyboard selection, accessible long name, and missing catalog model passed");

		for (const kind of ["video", "voice", "lipsync", "dub"]) {
			const id = await p.eval(`(() => {
				const state = ${store};
				state.showBoard(state.addBoard(${JSON.stringify(kind)}));
				const node = state.addNode(${JSON.stringify(kind)}, { x: 60, y: 80 }${kind === "video" ? ", { mode: 'generate' }" : ""});
				state.resizeNode(node, { w: 208, h: 480 });
				return node;
			})()`);
			const price = `[data-node-card=${JSON.stringify(id)}] [data-node-model-price]`;
			await p.waitFor(`!!${find(price)}`, { label: `${kind} price in its own row` });
			const text = await p.eval(`${find(price)}.textContent`);
			assert.match(text, kind === "video" ? /^\$0\.125\/s$/ : /\$\d/);
			assert.ok(await p.eval(`${find(price)}.scrollWidth - ${find(price)}.clientWidth <= 1`));
		}
		console.log("Video, Voice, Lipsync, and Dub show their unit prices at 208px");
	}
	assert.equal(jobs, 0);
} finally {
	await p?.close().catch(() => {});
	L.endApps();
	fake.closeAllConnections();
	await new Promise(resolve => fake.close(resolve));
}
