// Independent counterexamples: real global actions, changed element tab sets,
// deep reveal, and a scrolled body during rapid rail resizing.
const pause = (ms = 140) => new Promise((resolve) => setTimeout(resolve, ms));
const geometry = `(() => {
 const rail = document.querySelector("[data-inspector-tabs]");
 const selected = rail?.querySelector('[aria-selected="true"]');
 const body = rail?.closest("[data-inspector-tab]")?.querySelector("[data-inspector-body]");
 const box = n => { const r=n?.getBoundingClientRect(); return r ? {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height} : null; };
 const r=box(rail),t=box(selected),b=box(body);
 const panel=selected && document.getElementById(selected.getAttribute("aria-controls"));
 return {
  tabs:[...(rail?.querySelectorAll('[role="tab"]')??[])].map(t=>t.dataset.inspectorTabButton),
  selected:selected?.dataset.inspectorTabButton,
  focus:document.activeElement?.getAttribute("data-inspector-tab-button") ?? (document.activeElement?.hasAttribute("data-peer-outside") ? "outside" : document.activeElement?.tagName),
  focusedInBody:!!document.activeElement?.closest("[data-inspector-body]"),
  tabStops:[...(rail?.querySelectorAll('[role="tab"]')??[])].filter(t=>t.tabIndex===0).length,
  associated:panel?.getAttribute("role")==="tabpanel" && panel?.getAttribute("aria-labelledby")===selected?.id,
  visible:!!r&&!!t&&t.left>=r.left-1&&t.right<=r.right+1,
  scrollLeft:rail?.scrollLeft, bodyScroll:body?.scrollTop, bodyMax:(body?.scrollHeight??0)-(body?.clientHeight??0),
  bodyElements:[...new Set([...(body?.querySelectorAll("[data-inspector-element]")??[])].map(n=>n.dataset.inspectorElement))],
  rail:r,tab:t,body:b,pageX:window.scrollX,pageY:window.scrollY
 };
})()`;
export async function runCases({ evalJs, cdp, openView, shot }) {
	const results = [];
	const check = (condition, details) => {
		if (!condition) throw new Error(JSON.stringify(details));
	};
	const record = async (name, run) => {
		try {
			results.push({ name, status: "PASS", details: await run() });
		} catch (error) {
			results.push({
				name,
				status: "FAIL",
				error: String(error.message ?? error),
			});
		}
	};
	const key = async (key, code, vk, modifiers = 0) => {
		for (const type of ["keyDown", "keyUp"])
			await cdp("Input.dispatchKeyEvent", {
				type,
				key,
				code,
				windowsVirtualKeyCode: vk,
				modifiers,
			});
		await pause();
	};
	const open = async (options = {}) => {
		await openView("inspector", {
			width: 760,
			height: 560,
			inspectorWidth: 240,
			playerWidth: 360,
			lang: "ru",
			...options,
		});
		check(
			await evalJs("window.__INSPECTOR_PEER__?.actionsReady"),
			"Production action handlers not mounted",
		);
	};
	const snapshot = () => evalJs("window.__INSPECTOR_PEER__.snapshot()");
	const sameModel = (a, b) =>
		JSON.stringify(a.tracks) === JSON.stringify(b.tracks) &&
		JSON.stringify(a.canvas) === JSON.stringify(b.canvas);
	const focus = async (tab) =>
		evalJs(
			`document.querySelector('[data-inspector-tab-button="${tab}"]').focus({preventScroll:true})`,
		);
	const select = async (kind) => {
		await evalJs(`window.__INSPECTOR_PEER__.select(${JSON.stringify(kind)})`);
		await pause(190);
	};
	const valid = (g) =>
		check(
			g.visible &&
				g.tabStops === 1 &&
				g.associated &&
				g.body.top >= g.rail.bottom - 1,
			g,
		);

	await record(
		"Production keyboard handlers: positive seek control, tab navigation, Tab traversal and real Undo/Redo",
		async () => {
			await open();
			await evalJs(
				'window.__INSPECTOR_PEER__.seek(2);document.querySelector("[data-peer-outside]").focus()',
			);
			const before = await snapshot();
			await key("ArrowRight", "ArrowRight", 39);
			const stepped = await snapshot();
			check(
				stepped.currentTime > before.currentTime &&
					sameModel(before, stepped) &&
					stepped.history.depth === 0,
				{ before, stepped },
			);
			await focus("main");
			const steps = [];
			for (const [name, code, vk, mods, wanted] of [
				["End", "End", 35, 0, "effects"],
				["ArrowLeft", "ArrowLeft", 37, 0, "color"],
				["Home", "Home", 36, 0, "main"],
				["ArrowRight", "ArrowRight", 39, 8, "main"],
			]) {
				await key(name, code, vk, mods);
				const g = await evalJs(geometry);
				valid(g);
				check(g.focus === wanted && g.selected === wanted, g);
				steps.push(g);
			}
			await key("Tab", "Tab", 9);
			const bodyFocus = await evalJs(geometry);
			check(bodyFocus.focusedInBody, bodyFocus);
			await key("Tab", "Tab", 9, 8);
			const returned = await evalJs(geometry);
			check(returned.focus === "main", returned);
			const after = await snapshot();
			check(
				after.currentTime === stepped.currentTime &&
					sameModel(stepped, after) &&
					after.history.depth === 0,
				{ stepped, after },
			);
			await evalJs("window.__INSPECTOR_PEER__.editOpacity()");
			const edited = await snapshot();
			check(edited.history.depth === 1 && !sameModel(after, edited), edited);
			await key("End", "End", 35);
			await evalJs("window.__PLAYER_INSPECTOR_QA__.setInspectorWidth(220)");
			await pause();
			const primary = await evalJs('navigator.platform.includes("Mac")?4:2');
			await key("z", "KeyZ", 90, primary);
			const undone = await snapshot();
			check(
				sameModel(after, undone) &&
					undone.history.depth === 0 &&
					undone.history.canRedo,
				{ after, undone },
			);
			await key("z", "KeyZ", 90, primary | 8);
			const redone = await snapshot();
			check(sameModel(edited, redone) && redone.history.depth === 1, {
				edited,
				redone,
			});
			return {
				positiveControlTicks: stepped.currentTime - before.currentTime,
				steps,
				bodyFocus,
				returned,
				history: {
					before: after.history,
					edited: edited.history,
					undone: undone.history,
					redone: redone.history,
				},
				screenshot: await shot("peer-119-keyboard-undo.png"),
			};
		},
	);

	await record(
		"Real selection replacement: common Effects retains focused DOM; absent Audio falls back across image/text/adjustment",
		async () => {
			await open({ height: 460, inspectorWidth: 220 });
			const before = await snapshot();
			await focus("main");
			await key("End", "End", 35);
			await evalJs("window.__peerTab=document.activeElement;true");
			const common = [];
			for (const kind of ["image", "text", "video"]) {
				await select(kind);
				const g = await evalJs(geometry);
				valid(g);
				const sameNode = await evalJs(
					"document.activeElement===window.__peerTab",
				);
				const ref = await evalJs(
					`window.__INSPECTOR_PEER__.refs[${JSON.stringify(kind)}].elementId`,
				);
				check(
					g.selected === "effects" &&
						g.focus === "effects" &&
						sameNode &&
						g.bodyElements.length === 1 &&
						g.bodyElements[0] === ref,
					{ kind, sameNode, g },
				);
				common.push({ kind, sameNode, ...g });
			}
			await evalJs(
				'document.querySelector("[data-peer-outside]").focus();window.__PLAYER_INSPECTOR_QA__.setTab("audio")',
			);
			await pause();
			const fallbacks = [];
			for (const [kind, wanted] of [
				["image", "main"],
				["text", "main"],
				["adjustment", "color"],
				["video", "audio"],
			]) {
				await select(kind);
				const g = await evalJs(geometry);
				valid(g);
				const ref = await evalJs(
					`window.__INSPECTOR_PEER__.refs[${JSON.stringify(kind)}].elementId`,
				);
				check(
					g.selected === wanted &&
						g.focus === "outside" &&
						g.bodyElements.length === 1 &&
						g.bodyElements[0] === ref,
					{ kind, wanted, g },
				);
				fallbacks.push({ kind, ...g });
			}
			const after = await snapshot();
			check(sameModel(before, after) && after.history.depth === 0, {
				before,
				after,
			});
			return {
				common,
				fallbacks,
				screenshot: await shot("peer-119-selection.png"),
			};
		},
	);

	await record(
		"Deep section reveal stays below external rail and follows the requested clip through deferred selection",
		async () => {
			await open({ height: 360, inspectorWidth: 240, motion: "reduced" });
			const before = await snapshot();
			await focus("main");
			await key("End", "End", 35);
			await evalJs('document.querySelector("[data-peer-outside]").focus()');
			const revelations = [];
			for (const [kind, section, wanted] of [
				["video", "canvas", "main"],
				["text", "transform@basic", "main"],
				["adjustment", "layer.color", "color"],
			]) {
				const accepted = await evalJs(
					`window.__INSPECTOR_PEER__.reveal(${JSON.stringify(section)},${JSON.stringify(kind)})`,
				);
				check(accepted, { kind, section, accepted });
				await pause(350);
				const g = await evalJs(geometry);
				valid(g);
				const details = await evalJs(`(() => {
    const ref=window.__INSPECTOR_PEER__.refs[${JSON.stringify(kind)}];
    const n=document.querySelector('[data-inspector-section="'+${JSON.stringify(section)}+'"][data-inspector-element="'+ref.elementId+'"]');
    const r=n?.getBoundingClientRect();return {target:ref.elementId,found:!!n,revealed:n?.hasAttribute("data-revealed"),top:r?.top,bottom:r?.bottom};
   })()`);
				check(
					g.selected === wanted &&
						g.focus === "outside" &&
						g.pageX === 0 &&
						g.pageY === 0 &&
						details.revealed &&
						details.top >= g.body.top - 1 &&
						details.top < g.body.bottom,
					{ kind, section, g, details },
				);
				revelations.push({ kind, section, ...g, ...details });
			}
			const after = await snapshot();
			check(sameModel(before, after) && after.history.depth === 0, {
				before,
				after,
			});
			return {
				revelations,
				screenshot: await shot("peer-119-reveal-adjustment.png"),
			};
		},
	);

	await record(
		"Rapid width/language changes preserve focused rail and scrolled real body without page movement",
		async () => {
			await open({
				height: 360,
				width: 1040,
				inspectorWidth: 440,
				motion: "reduced",
			});
			const before = await snapshot();
			await evalJs('window.__INSPECTOR_PEER__.reveal("canvas","video")');
			await pause(300);
			await focus("main");
			const initial = await evalJs(geometry);
			check(initial.bodyMax > 0 && initial.bodyScroll > 0, initial);
			await evalJs(
				'window.__peerBody=document.querySelector("[data-inspector-tabs]").closest("[data-inspector-tab]").querySelector("[data-inspector-body]");window.__peerTab=document.activeElement;true',
			);
			const sizes = [];
			for (const width of [220, 360, 200, 310, 240]) {
				await evalJs(
					`window.__PLAYER_INSPECTOR_QA__.setInspectorWidth(${width})`,
				);
				await pause(60);
				const g = await evalJs(geometry);
				valid(g);
				const identity = await evalJs(
					'({body:window.__peerBody===document.querySelector("[data-inspector-tabs]").closest("[data-inspector-tab]").querySelector("[data-inspector-body]"),tab:window.__peerTab===document.activeElement})',
				);
				check(
					identity.body &&
						identity.tab &&
						g.focus === "main" &&
						g.bodyScroll > 0 &&
						g.pageX === 0 &&
						g.pageY === 0,
					{ width, identity, g },
				);
				sizes.push({ width, identity, ...g });
			}
			await key("End", "End", 35);
			await evalJs("window.__peerTab=document.activeElement;true");
			const languages = [];
			for (const lang of ["en", "ru"]) {
				await evalJs(
					`window.__PLAYER_INSPECTOR_QA__.setLanguage(${JSON.stringify(lang)})`,
				);
				await pause();
				const g = await evalJs(geometry);
				valid(g);
				check(
					g.focus === "effects" &&
						g.selected === "effects" &&
						(await evalJs("window.__peerTab===document.activeElement")),
					g,
				);
				languages.push({ lang, ...g });
			}
			const after = await snapshot();
			check(sameModel(before, after) && after.history.depth === 0, {
				before,
				after,
			});
			return {
				initial,
				sizes,
				languages,
				screenshot: await shot("peer-119-resize.png"),
			};
		},
	);

	await record(
		"Clear/reselect while external control owns focus keeps one coherent visible panel and no edit history",
		async () => {
			await open({
				lang: "en",
				theme: "light",
				scale: 125,
				height: 460,
				inspectorWidth: 280,
			});
			const before = await snapshot();
			await evalJs(
				'window.__PLAYER_INSPECTOR_QA__.setTab("color");document.querySelector("[data-peer-outside]").focus()',
			);
			await pause();
			await evalJs("window.__PLAYER_INSPECTOR_QA__.clearSelection()");
			await pause(190);
			await select("image");
			const g = await evalJs(geometry);
			valid(g);
			check(g.focus === "outside" && g.selected === "color", g);
			const after = await snapshot();
			check(sameModel(before, after) && after.history.depth === 0, {
				before,
				after,
			});
			return { geometry: g, screenshot: await shot("peer-119-light-125.png") };
		},
	);
	return results;
}
