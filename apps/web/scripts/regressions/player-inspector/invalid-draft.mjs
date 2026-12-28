// Real opacity input and EditorCore. Only the fixture and the exact assertions use the bridge.
const input = '[data-inspector-row="opacity"] input';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function runCases({ evalJs, cdp, openView, shot }) {
	await openView("inspector", { lang: "en", width: 900, height: 700, inspectorWidth: 440, motion: "reduced" });
	const state = () => evalJs("window.__PLAYER_INSPECTOR_QA__.draftState()");
	const field = () => evalJs(`document.querySelector(${JSON.stringify(input)})?.value`);
	const point = selector => evalJs(`(() => {
		const n = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.getBoundingClientRect().width > 0);
		if (!n) return null;
		n.scrollIntoView({block:"nearest"});
		const r = n.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2};
	})()`);
	const click = async selector => {
		const coords = await point(selector);
		if (!coords) throw Error("Missing control: "+selector);
		for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { ...coords, type, button:"left", clickCount:1 });
	};
	const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
		for (const type of ["keyDown","keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
	};
	const until = async (fn, label) => {
		const end = Date.now()+5000;
		do { if (await fn()) return; await sleep(25); } while (Date.now()<end);
		throw Error("Timeout: "+label);
	};
	const fold = '[data-inspector-section="opacity@basic"] [data-inspector-group="opacity"] button[aria-expanded="false"]';
	if (await point(fold)) await click(fold);
	await until(async () => await field()==="100", "original field");
	const results = [];
	for (const [exit, code, suffix, name] of [["Enter",13,"+","invalid-enter"], ["Tab",9,"+","invalid-tab"], ["Enter",13,"+2","valid-expression"]]) {
		const before = await state();
		await click(input);
		await cdp("Input.dispatchKeyEvent", { type:"rawKeyDown", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:4, commands:["selectAll"] });
		await cdp("Input.dispatchKeyEvent", { type:"keyUp", key:"a", code:"KeyA", windowsVirtualKeyCode:65, modifiers:4 });
		await cdp("Input.insertText", { text:"40" });
		await until(async () => (await state()).previewActive && await field()==="40", "valid 40 preview");
		await cdp("Input.insertText", { text:suffix });
		await until(async () => await field()==="40"+suffix, "final input");
		await key(exit,exit,code);
		await until(async () => !(await state()).previewActive, "close preview");
		const final = await state();
		const shown = await field();
		const valid = suffix==="+2";
		const expected = valid ? 0.42 : before.committed[0];
		const screenshot = await shot(name+".png");
		if (final.committed[0]!==expected || final.history!==before.history+(valid?1:0) || shown!==String(Math.round(expected*100))) {
			throw Error(name+": "+JSON.stringify({before, final, shown, expected, screenshot}));
		}
		results.push({ name, status:"PASS", details:{before, final, shown, screenshot} });
	}
	return results;
}
