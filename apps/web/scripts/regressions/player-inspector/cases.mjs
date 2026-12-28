import { runMixedReset } from "./mixed-reset.mjs";
import { runDraftSelection } from "./draft-selection.mjs";
const pause = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
const measure = `(() => {
 const rail = document.querySelector("[data-inspector-tabs]");
 const tab = rail?.querySelector('[aria-selected="true"]');
 const r = rail?.getBoundingClientRect(), t = tab?.getBoundingClientRect();
 return {
  selected: tab?.getAttribute("data-inspector-tab-button"),
  active: document.activeElement?.getAttribute("data-inspector-tab-button") ?? document.activeElement?.tagName,
  scrollLeft: rail?.scrollLeft, railWidth: rail?.clientWidth, scrollWidth: rail?.scrollWidth,
  rail: r ? {left:r.left,right:r.right,top:r.top,bottom:r.bottom} : null,
  tab: t ? {left:t.left,right:t.right,top:t.top,bottom:t.bottom} : null,
  fullyVisible: !!r && !!t && t.left >= r.left - 1 && t.right <= r.right + 1,
  tabStops: [...(rail?.querySelectorAll('[role="tab"]') ?? [])].filter(t=>t.tabIndex===0).length,
 };
})()`;
export async function runCases({ evalJs, cdp, openView, shot, baseline }) {
	const results = [];
	const record = async (name, run) => {
		try {
			const details = await run();
			results.push({ name, status: "PASS", details });
		} catch (error) {
			results.push({
				name,
				status: "FAIL",
				error: String(error.message ?? error),
			});
		}
	};
	const click = async (selector) => {
		const { x, y } = await evalJs(
			`(() => { const n=document.querySelector(${JSON.stringify(selector)}); n.scrollIntoView({block:"nearest",inline:"nearest"});const r=n.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`,
		);
		await cdp("Input.dispatchMouseEvent", {
			type: "mousePressed",
			x,
			y,
			button: "left",
			clickCount: 1,
		});
		await cdp("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			x,
			y,
			button: "left",
			clickCount: 1,
		});
		await pause();
	};
	const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
		await cdp("Input.dispatchKeyEvent", {
			type: "keyDown",
			key,
			code,
			windowsVirtualKeyCode,
			modifiers,
		});
		await cdp("Input.dispatchKeyEvent", {
			type: "keyUp",
			key,
			code,
			windowsVirtualKeyCode,
			modifiers,
		});
		await pause();
	};
	await openView("inspector", {
		width: 720,
		height: 600,
		inspectorWidth: 240,
		playerWidth: 360,
		lang: "ru",
	});
	await record(
		"narrow RU pointer keeps selected Effects visible and focused",
		async () => {
			await click('[data-inspector-tab-button="effects"]');
			const info = await evalJs(measure);
			info.screenshot = await shot(
				`${baseline ? "before" : "after"}-720x600-ru-effects.png`,
			);
			if (!info.fullyVisible || info.active !== "effects")
				throw new Error(JSON.stringify(info));
			return info;
		},
	);
	await openView("inspector", {
		width: 720,
		height: 600,
		inspectorWidth: 240,
		playerWidth: 360,
		lang: "ru",
	});
	await record(
		"keyboard ArrowRight selects Audio and preserves focus",
		async () => {
			await evalJs(
				"document.querySelector('[data-inspector-tab-button=\"main\"]').focus()",
			);
			await key("ArrowRight", "ArrowRight", 39);
			const info = await evalJs(measure);
			if (info.selected !== "audio" || info.active !== "audio")
				throw new Error(JSON.stringify(info));
			return info;
		},
	);
	await openView("inspector", {
		width: 1280,
		height: 720,
		inspectorWidth: 400,
		playerWidth: 500,
		lang: "ru",
	});
	await record(
		"active Effects remains visible after Inspector resize",
		async () => {
			await click('[data-inspector-tab-button="effects"]');
			await evalJs("window.__PLAYER_INSPECTOR_QA__.setInspectorWidth(220)");
			await pause();
			const info = await evalJs(measure);
			info.screenshot = await shot(
				`${baseline ? "before" : "after"}-1280x720-ru-resize.png`,
			);
			if (!info.fullyVisible) throw new Error(JSON.stringify(info));
			return info;
		},
	);
	if (baseline) return results;
	await record(
		"keyboard Home/End/wrap, single Tab stop and tab-panel association",
		async () => {
			await openView("inspector", {
				width: 720,
				height: 600,
				inspectorWidth: 220,
				playerWidth: 360,
				lang: "ru",
			});
			const before = await evalJs("window.__PLAYER_INSPECTOR_QA__.snapshot()");
			await evalJs(
				"document.querySelector('[data-inspector-tab-button=\"main\"]').focus()",
			);
			for (const [name, code, vk, wanted] of [
				["End", "End", 35, "effects"],
				["ArrowRight", "ArrowRight", 39, "main"],
				["ArrowLeft", "ArrowLeft", 37, "effects"],
				["Home", "Home", 36, "main"],
			]) {
				await key(name, code, vk);
				const info = await evalJs(measure);
				if (
					info.selected !== wanted ||
					info.active !== wanted ||
					!info.fullyVisible ||
					info.tabStops !== 1
				)
					throw new Error(JSON.stringify(info));
			}
			const semantics = await evalJs(
				`(() => { const t=document.activeElement,p=document.getElementById(t.getAttribute("aria-controls"));return {role:p?.getAttribute("role"),label:p?.getAttribute("aria-labelledby")===t.id,focusVisible:t.matches(":focus-visible"),shadow:getComputedStyle(t).boxShadow}; })()`,
			);
			if (
				semantics.role !== "tabpanel" ||
				!semantics.label ||
				!semantics.focusVisible ||
				semantics.shadow === "none"
			)
				throw new Error(JSON.stringify(semantics));
			await key("Tab", "Tab", 9);
			const inBody = await evalJs(
				'!!document.activeElement?.closest("[data-inspector-body]")',
			);
			if (!inBody) throw new Error("Tab did not enter Inspector content");
			await key("Tab", "Tab", 9, 8);
			const returned = await evalJs(measure);
			const after = await evalJs("window.__PLAYER_INSPECTOR_QA__.snapshot()");
			if (
				returned.active !== "main" ||
				before.currentTime !== after.currentTime ||
				JSON.stringify(before.clips) !== JSON.stringify(after.clips)
			)
				throw new Error(
					"Keyboard navigation changed clip/playhead or failed to return",
				);
			return { semantics, returned, currentTime: after.currentTime };
		},
	);
	await record(
		"external tab reveal preserves outside focus and selection reuse",
		async () => {
			await openView("inspector", {
				width: 720,
				height: 600,
				inspectorWidth: 220,
				playerWidth: 360,
				lang: "en",
			});
			await evalJs(
				'document.querySelector("[data-zoom-select]").focus();window.__PLAYER_INSPECTOR_QA__.setTab("effects")',
			);
			await pause();
			const info = await evalJs(measure);
			const outsideFocus = await evalJs(
				'document.activeElement?.hasAttribute("data-zoom-select")',
			);
			if (!info.fullyVisible || !outsideFocus)
				throw new Error(JSON.stringify({ info, outsideFocus }));
			await evalJs("window.__PLAYER_INSPECTOR_QA__.clearSelection()");
			await pause();
			const hidden = await evalJs(
				'document.querySelector("[data-inspector-tabs]")?.getBoundingClientRect().width===0',
			);
			await evalJs("window.__PLAYER_INSPECTOR_QA__.selectClip()");
			await pause();
			const reused = await evalJs(measure);
			if (!hidden || reused.selected !== "effects" || !reused.fullyVisible)
				throw new Error(JSON.stringify({ hidden, reused }));
			return { info, reused };
		},
	);
	await record(
		"long labels and live RU/EN keep the active tab visible",
		async () => {
			await openView("inspector", {
				width: 720,
				height: 600,
				inspectorWidth: 240,
				playerWidth: 360,
				lang: "en",
			});
			await click('[data-inspector-tab-button="effects"]');
			await evalJs(
				`document.querySelector('[data-inspector-tab-button="effects"]').firstChild.textContent = "Effects and additional tools"`,
			);
			await pause();
			const long = await evalJs(measure);
			if (!long.fullyVisible) throw new Error(JSON.stringify(long));
			for (const lang of ["ru", "en"]) {
				await evalJs(`window.__PLAYER_INSPECTOR_QA__.setLanguage("${lang}")`);
				await pause();
				const info = await evalJs(measure);
				if (!info.fullyVisible) throw new Error(JSON.stringify(info));
			}
			return { long, final: await evalJs(measure) };
		},
	);
	await record(
		"tab rail remains reachable while content scrolls; changing tabs resets only content",
		async () => {
			await openView("inspector", {
				width: 720,
				height: 600,
				inspectorWidth: 240,
				playerWidth: 360,
				lang: "ru",
			});
			await click('[data-inspector-tab-button="effects"]');
			await evalJs(
				'document.querySelector("[data-inspector-list] [data-inspector-body]").scrollTop=9999',
			);
			await pause();
			const info = await evalJs(measure);
			const before = await evalJs(
				'document.querySelector("[data-inspector-list] [data-inspector-body]").scrollTop',
			);
			await click('[data-inspector-tab-button="main"]');
			const after = await evalJs(
				'document.querySelector("[data-inspector-list] [data-inspector-body]").scrollTop',
			);
			if (before <= 0 || after !== 0 || info.rail.top < 0 || !info.fullyVisible)
				throw new Error(JSON.stringify({ before, after, info }));
			return { before, after, info };
		},
	);
	for (const motion of ["os", "app"])
		await record(
			`reduced motion (${motion}) keeps immediate navigation`,
			async () => {
				await cdp("Emulation.setEmulatedMedia", {
					features: [
						{
							name: "prefers-reduced-motion",
							value: motion === "os" ? "reduce" : "no-preference",
						},
					],
				});
				await openView("inspector", {
					width: 720,
					height: 600,
					inspectorWidth: 220,
					playerWidth: 360,
					lang: "ru",
					motion: motion === "app" ? "reduced" : "full",
				});
				await evalJs(
					"document.querySelector('[data-inspector-tab-button=\"main\"]').focus()",
				);
				await key("End", "End", 35);
				const info = await evalJs(measure);
				const css = await evalJs(
					"({transition:getComputedStyle(document.activeElement).transitionDuration,transitionProperty:getComputedStyle(document.activeElement).transitionProperty,animation:getComputedStyle(document.activeElement).animationDuration,animationName:getComputedStyle(document.activeElement).animationName})",
				);
				if (
					!info.fullyVisible ||
					info.active !== "effects" ||
					(css.transitionProperty !== "none" &&
						css.transition.split(",").some((s) => parseFloat(s) > 0)) ||
					css.animationName !== "none"
				)
					throw new Error(JSON.stringify({ info, css }));
				return { info, css };
			},
		);
	await cdp("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
	});
	await record(
		"Player format 1:1 and 9:16 keep short-edge sizing and Undo",
		async () => {
			await openView("inspector", {
				width: 1280,
				height: 720,
				inspectorWidth: 280,
				playerWidth: 440,
				lang: "ru",
			});
			const before = await evalJs("window.__PLAYER_INSPECTOR_QA__.snapshot()");
			const changes = [];
			for (const [format, size] of [
				["1:1", { width: 1080, height: 1080 }],
				["9:16", { width: 1080, height: 1920 }],
			]) {
				await click("[data-format-select]");
				await pause();
				await evalJs(
					`(() => {const option=[...document.querySelectorAll('[role="option"]')].find(n=>n.textContent.trim().startsWith(${JSON.stringify(format)}));if(!option)throw new Error("Format option not found");option.setAttribute("data-qa-format","");})()`,
				);
				await click("[data-qa-format]");
				const changed = await evalJs(
					"window.__PLAYER_INSPECTOR_QA__.snapshot()",
				);
				if (JSON.stringify(changed.canvasSize) !== JSON.stringify(size))
					throw new Error(JSON.stringify(changed.canvasSize));
				await evalJs("window.__PLAYER_INSPECTOR_QA__.undo()");
				await pause();
				const restored = await evalJs(
					"window.__PLAYER_INSPECTOR_QA__.snapshot()",
				);
				if (
					JSON.stringify(restored.canvasSize) !==
						JSON.stringify(before.canvasSize) ||
					JSON.stringify(restored.clips) !== JSON.stringify(before.clips)
				)
					throw new Error("Format Undo failed");
				changes.push({
					format,
					canvasSize: changed.canvasSize,
					restored: restored.canvasSize,
				});
			}
			return changes;
		},
	);
	const sizes = [
		{ width: 720, height: 600, inspectorWidth: 240, playerWidth: 360 },
		{ width: 1280, height: 720, inspectorWidth: 280, playerWidth: 440 },
		{ width: 1440, height: 900, inspectorWidth: 320, playerWidth: 600 },
		{ width: 1920, height: 1080, inspectorWidth: 360, playerWidth: 800 },
	];
	const playerMeasure = `(() => {
  const bar=document.querySelector("[data-player-bar]"),bounds=bar.getBoundingClientRect();
  const nodes=[...bar.querySelectorAll("button,input")].filter(n=>{const r=n.getBoundingClientRect();return r.width>0&&r.height>0;});
  const outside=nodes.filter(n=>{const r=n.getBoundingClientRect();return r.left<bounds.left-1 || r.right>bounds.right+1;}).map(n=>n.getAttribute("aria-label")||n.title||n.outerHTML.slice(0,80));
  const time=bar.querySelector("[data-player-timecode]").getBoundingClientRect(),play=bar.querySelector("[data-play-toggle]").getBoundingClientRect();
  return {width:bounds.width,outside,timecodeOverlapsPlay:time.right>play.left+1,controls:nodes.length,fullscreenVisible:bar.querySelector("[data-fullscreen-toggle]").getBoundingClientRect().right<=bounds.right+1};
 })()`;
	for (const size of sizes)
		for (const lang of ["en", "ru"])
			for (const theme of ["light", "dark"])
				await record(
					`layout ${size.width}x${size.height} ${lang} ${theme}`,
					async () => {
						await openView("inspector", { ...size, lang, theme });
						await click('[data-inspector-tab-button="effects"]');
						const tabs = await evalJs(measure),
							player = await evalJs(playerMeasure);
						const body = await evalJs(
							`(() => {const b=document.querySelector("[data-inspector-list] [data-inspector-body]"),r=b.getBoundingClientRect();return {clientWidth:b.clientWidth,scrollWidth:b.scrollWidth,bottom:r.bottom,viewport:innerHeight};})()`,
						);
						if (
							!tabs.fullyVisible ||
							tabs.active !== "effects" ||
							player.outside.length ||
							player.timecodeOverlapsPlay ||
							!player.fullscreenVisible ||
							body.scrollWidth > body.clientWidth + 1 ||
							body.bottom > size.height + 1
						)
							throw new Error(JSON.stringify({ tabs, player, body }));
						const details = { size, lang, theme, tabs, player, body };
						if (
							(lang === "ru" && theme === "dark") ||
							(size.width === 1440 && lang === "en" && theme === "light")
						)
							details.screenshot = await shot(
								`after-${size.width}x${size.height}-${lang}-${theme}.png`,
							);
						return details;
					},
				);
	for (const scale of [125, 150])
		await record(`narrow 720x600 RU ${scale}% UI`, async () => {
			await openView("inspector", {
				...sizes[0],
				lang: "ru",
				theme: "light",
				scale,
			});
			await click('[data-inspector-tab-button="effects"]');
			const tabs = await evalJs(measure),
				player = await evalJs(playerMeasure);
			if (
				!tabs.fullyVisible ||
				player.outside.length ||
				player.timecodeOverlapsPlay
			)
				throw new Error(JSON.stringify({ tabs, player }));
			const screenshot = await shot(`after-720x600-ru-light-${scale}.png`);
			return { tabs, player, screenshot };
		});

	await record("mixed opacity can be reset and undone for both clips", () =>
		runMixedReset({ evalJs, cdp, openView, shot }),
	);
	await record("selection changes during a focused opacity draft", () =>
		runDraftSelection({ evalJs, cdp, openView, shot }),
	);
	return results;
}
