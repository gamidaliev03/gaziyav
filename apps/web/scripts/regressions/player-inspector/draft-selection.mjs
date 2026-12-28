const wait = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
const input = '[data-inspector-row="opacity"] input';

export async function runDraftSelection({ evalJs, cdp, openView, shot, baseline = false }) {
	await openView("inspector", { lang: "ru", width: 900, height: 700, inspectorWidth: 440, motion:"reduced" });
	await evalJs("window.__PLAYER_INSPECTOR_QA__.selectMixedOpacity(); window.__PLAYER_INSPECTOR_QA__.selectClipAt(0)");
	const state = () => evalJs("window.__PLAYER_INSPECTOR_QA__.draftState()");
	const fieldState = () => evalJs(`(() => {
		const node = [...document.querySelectorAll(${JSON.stringify(input)})].find(n => n.getBoundingClientRect().width > 0);
		return node ? { value: node.value, focused: document.activeElement===node } : null;
	})()`);
	const poll = async (predicate, label) => {
		const start = Date.now();
		do {
			if (await predicate()) return;
			await wait();
		} while (Date.now()-start < 5000);
		throw new Error("Timeout: "+label);
	};
	const mouse = async (coords) => {
		for (const type of ["mousePressed","mouseReleased"])
			await cdp("Input.dispatchMouseEvent",{type,...coords,button:"left",clickCount:1});
	};
	// The single-clip Opacity section normally starts collapsed. Open it with the real header button.
	await poll(async()=>await evalJs(`Boolean([...document.querySelectorAll('[data-inspector-section="opacity@basic"] [data-inspector-group="opacity"] button[aria-expanded]')].find(n=>n.getBoundingClientRect().width>0))`),"single clip opacity section");
	const fold = await evalJs(`(() => {
		const n=[...document.querySelectorAll('[data-inspector-section="opacity@basic"] [data-inspector-group="opacity"] button[aria-expanded="false"]')].find(n=>n.getBoundingClientRect().width>0);
		if (!n) return null;
		n.scrollIntoView({block:"nearest"});const r=n.getBoundingClientRect();
		return {x:r.x+r.width/2,y:r.y+r.height/2};
	})()`);
	if (fold) await mouse(fold);
	await poll(async () => (await fieldState())?.value === "100", "first clip's opacity field");
	const before = await state();
	if (JSON.stringify(before.committed) !== "[1,0.25]") throw new Error("Invalid fixture");
	const point = await evalJs(`(() => {
		const n = [...document.querySelectorAll(${JSON.stringify(input)})].find(n=>n.getBoundingClientRect().width>0);
		n.scrollIntoView({block:"nearest"}); const r=n.getBoundingClientRect();
		return { x:r.x+r.width/2,y:r.y+r.height/2 };
	})()`);
	const key = async (key, code, windowsVirtualKeyCode) => {
		for (const type of ["keyDown","keyUp"]) await cdp("Input.dispatchKeyEvent",{type,key,code,windowsVirtualKeyCode});
	};
	await mouse(point);
	await evalJs("document.activeElement.select()");
	await cdp("Input.insertText", { text:"30" });
	await poll(async () => (await state()).previewActive && (await fieldState())?.focused && (await fieldState())?.value==="30", "typed live draft");
	const started = await shot("draft-before-selection.png");

	// Programmatic selection represents commands/Undo changing the selection, without a mouse-induced blur.
	const oldId = before.active[0];
	await evalJs("window.__PLAYER_INSPECTOR_QA__.selectClipAt(1)");
	await poll(async () => {
		const active = (await state()).active[0];
		return active!==oldId && await evalJs(`Boolean([...document.querySelectorAll('[data-inspector-element]')].find(n=>n.getAttribute('data-inspector-element')===${JSON.stringify(active)} && n.getBoundingClientRect().width>0))`);
	}, "show new selected clip");
	const afterSelection = await state();
	const afterField = await fieldState();
	const switched = await shot("draft-during-selection-before-enter.png");
	await key("Enter","Enter",13);
	await wait(120);
	const after = await state();
	const shown = await shot("draft-after-selection.png");
	if (baseline) {
		if (afterSelection.previewActive !== true || afterField?.focused !== true || afterField?.value !== "30" ||
			after.committed[0] !== 0.3 || after.history !== before.history+1) {
			throw new Error("Baseline defect not reproduced: "+JSON.stringify({before,afterSelection,afterField,after}));
		}
	} else if (afterSelection.previewActive || afterField?.focused || afterField?.value !== "25" ||
		JSON.stringify(after.committed) !== "[1,0.25]" || after.history!==before.history) {
		throw new Error("Old draft remained or mutated history: "+JSON.stringify({before, afterSelection, afterField,after}));
	}
	return {before, afterSelection, afterField, after, started, switched, shown};
}
export async function runCases(tools) {
	const details = await runDraftSelection(tools);
	return [{ name:"Selection during a focused opacity draft", status:"PASS", details }];
}
