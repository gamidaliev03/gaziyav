const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
const timeout = 5000;

// Test the visible inspector button; direct editor access seeds/reads the fixture, not the edit.
export async function runMixedReset({ evalJs, cdp, openView, shot }) {
	await openView("inspector", { lang: "ru", width: 850, height: 540, inspectorWidth: 420 });
	await evalJs("window.__PLAYER_INSPECTOR_QA__.selectMixedOpacity()");
	const get = () => evalJs(
		"window.__PLAYER_INSPECTOR_QA__.snapshot().clips.map(c => c.params.opacity ?? 1)",
	);
	const expectValues = async (expected) => {
		const start = Date.now();
		let actual;
		do {
			actual = await get();
			if (JSON.stringify(actual) === JSON.stringify(expected)) return actual;
			await pause();
		} while (Date.now() - start < timeout);
		throw new Error("Unexpected selected clips' opacity: " + JSON.stringify(actual));
	};
	const initial = await expectValues([1, 0.25]);
	// A single clip's opacity row can also reset. Wait for the multi-selection view before choosing the button.
	const selector = '[data-inspector-row="opacity"] button[aria-label="Сбросить по умолчанию"]';
	const start = Date.now();
	let point;
	do {
		point = await evalJs(`(() => {
			const row = document.querySelector('[data-inspector-row="opacity"]');
			const n = document.querySelector(${JSON.stringify(selector)});
			if (!n || !/^(Mixed|Разные)$/.test(row?.querySelector("input")?.value ?? "")) return null;
			n.scrollIntoView({block:"nearest"});
			const r = n.getBoundingClientRect();
			return r.width > 0 && r.height > 0 ? {x:r.x+r.width/2, y:r.y+r.height/2} : null;
		})()`);
		if (!point) await pause();
	} while (!point && Date.now() - start < timeout);
	if (!point) throw new Error("No visible reset for clips with different opacity");
	const before = await shot("mixed-opacity-before-reset.png");
	for (const type of ["mousePressed", "mouseReleased"]) {
		await cdp("Input.dispatchMouseEvent", { type, ...point, button:"left", clickCount:1 });
	}
	const reset = await expectValues([1, 1]);
	const after = await shot("mixed-opacity-after-reset.png");
	await evalJs("window.__PLAYER_INSPECTOR_QA__.undo()");
	const undone = await expectValues(initial);
	return { initial, reset, undone, before, after };
}

// Standalone GAZIYAV_TEST_CASES entry (run.mjs also runs the standard suite).
export async function runCases(tools) {
	const details = await runMixedReset(tools);
	return [{ name: "mixed opacity can be reset and undone for both clips", status: "PASS", details }];
}
