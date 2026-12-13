// Independent 120 layout measurements on the Dept02/04 real component host.
const phase = process.env.GAZIYAV_LAYOUT_PHASE || "after";
const failures = [];
const check = (ok, name, detail) => {
	if (!ok) failures.push({ name, detail });
};
const geom = `(() => {
  const root=document.querySelector("[data-voice-form],[data-video-composer]");
  const rect=n=>{const r=n?.getBoundingClientRect();return r?{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}:null;};
  const hit=n=>{if(!n)return false;const r=n.getBoundingClientRect();const e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.width>0&&r.height>0&&r.bottom<=innerHeight+1&&!!e&&(e===n||n.contains(e));};
  const footer=root?.querySelector("[data-tool-footer]");
  const input=root?.querySelector("[data-tool-input]");
  const controls=root?.querySelector("[data-tool-controls]");
  const cta=root?.querySelector("[data-generate-run],[data-point-generate]");
  const modes=[...(root?.querySelectorAll("[data-video-mode]")??[])].filter(n=>n.getBoundingClientRect().width>0).map(n=>{
   const s=n.querySelector("span");return {id:n.dataset.videoMode,label:n.textContent.trim(),selected:n.getAttribute("aria-selected"),tabIndex:n.tabIndex,rect:rect(n),associated:(()=>{const p=document.getElementById(n.getAttribute("aria-controls"));return !!p&&p.getAttribute("role")==="tabpanel"&&(!n.matches("[aria-selected=true]")||p.getAttribute("aria-labelledby")===n.id)})(),clipped:!!s&&s.scrollWidth>s.clientWidth+1,hit:hit(n)};
  });
  const f=rect(footer),i=rect(input),c=rect(controls),body=root?.querySelector("[data-tool-form]");
  const cancel=root?.querySelector("[data-generate-running] button");
  return {
   viewport:[innerWidth,innerHeight],root:rect(root),form:rect(body),footer:f,input:i,controls:c,cta:rect(cta),ctaHit:hit(cta),ctaVisible:!!cta&&cta.getBoundingClientRect().height>0&&cta.getBoundingClientRect().top>=0&&cta.getBoundingClientRect().bottom<=innerHeight+1&&getComputedStyle(cta).visibility!=="hidden",ctaDisabled:cta?.disabled,ctaText:cta?.textContent,ctaPrice:cta?.getAttribute("data-price"),ctaReason:root?.querySelector("[data-cta-disabled-reason]")?.textContent,
   voiceGap:f&&i&&c?f.top-Math.max(i.bottom,c.bottom):null,
   internalGap:i&&c?Math.max(0,c.top-i.bottom):null,
   inputHeight:root?.querySelector("textarea")?.getBoundingClientRect().height,
   pane:root?.dataset.toolPane,split:root?.dataset.toolSplit,
   results:rect(root?.querySelector("[data-tool-results]")),
   modes,modeRows:[...new Set(modes.map(m=>Math.round(m.rect.top)))].length,
   overflows:[...(root?.querySelectorAll("[data-tool-form],[data-tool-footer]")??[])].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.tagName),
   cancel:rect(cancel),cancelHit:hit(cancel),
   statusCount:root?.querySelectorAll("[data-generate-running][role=status]").length,
   focus:document.activeElement?.getAttribute("data-video-mode")??document.activeElement?.getAttribute("data-generate-prompt")??document.activeElement?.tagName,
   pageX:scrollX,pageY:scrollY
  };
 })()`;
const mount = async (
	view,
	width,
	height,
	lang = "ru",
	theme = "dark",
	suffix = "",
) => {
	await setViewport(width, height);
	await evalJs("document.documentElement.style.fontSize='16px'");
	await evalJs(
		"window.__qa.mount(" +
			JSON.stringify({
				view,
				projectId: "layout120-" + view + "-" + suffix,
				connected: true,
				lang,
				theme,
				motion: theme === "light" ? "reduced" : "normal",
				emptyTimeline: false,
				selectClip: "none",
			}) +
			")",
	);
	if (view === "voice-audio")
		await evalJs(
			'window.__layout.setVoiceText("Короткая озвучка. A concise voice-over draft.")',
		);
	else
		await evalJs(
			'window.__layout.setPrompt("A calm camera move through the synthetic test scene.")',
		);
	await wait(view === "ai-video" ? 750 : 150);
};
const pointer = async (selector) => {
	const p = await evalJs(
		"(()=>{const n=document.querySelector(" +
			JSON.stringify(selector) +
			");const r=n?.getBoundingClientRect();return r?{x:r.left+r.width/2,y:r.top+r.height/2}:null})()",
	);
	assert.ok(p, "No pointer target: " + selector);
	for (const type of ["mousePressed", "mouseReleased"])
		await cdp("Input.dispatchMouseEvent", {
			type,
			...p,
			button: "left",
			clickCount: 1,
		});
	await wait(100);
};
results.branch = "dev/chatgpt-120-ai-layout";
results.phase = phase;
results.matrix = [];
let sequence = 0;
for (const [width, height] of [
	[720, 600],
	[1280, 720],
	[1440, 900],
	[1920, 1080],
]) {
	for (const lang of ["ru", "en"])
		for (const theme of ["dark", "light"]) {
			for (const view of ["voice-audio", "ai-video"]) {
				await mount(view, width, height, lang, theme, String(sequence++));
				const g = await evalJs(geom);
				const row = {
					view,
					width,
					height,
					lang,
					theme,
					motion: theme === "light" ? "reduced" : "normal",
					...g,
				};
				results.matrix.push(row);
				check(g.root && g.root.width > 0, "production surface mounted", row);
				check(g.ctaHit, "CTA remains inside viewport and hittable", row);
				check(
					g.overflows.length === 0 && g.pageX === 0 && g.pageY === 0,
					"No content/page overflow",
					row,
				);
				if (view === "ai-video") {
					check(
						g.modes.length === 8,
						"All eight real catalog modes visible",
						row,
					);
					if (phase === "after")
						check(
							g.modes.every((m) => !m.clipped && m.hit),
							"Every full mode label is visible",
							row,
						);
				} else if (phase === "after") {
					check(
						g.voiceGap >= -1 && g.voiceGap <= 24,
						"Voice action follows its actual form",
						row,
					);
					check(
						g.internalGap <= 24,
						"Preserve compact 118 internal composition",
						row,
					);
					check(
						g.inputHeight <= 290,
						"Do not restore stretched Voice textarea",
						row,
					);
				}
				if (
					(lang === "ru" && theme === "dark") ||
					(lang === "en" &&
						theme === "light" &&
						(width === 720 || width === 1920))
				) {
					row.screenshot = await screenshot(
						phase +
							"-" +
							view +
							"-" +
							width +
							"x" +
							height +
							"-" +
							lang +
							"-" +
							theme +
							".png",
					);
				}
			}
		}
}
if (phase === "after") {
	await mount("ai-video", 720, 600, "ru", "dark", "pricing");
	await evalJs(
		'window.__layout.setPrompt("Changed prompt, waiting for the existing quote debounce.")',
	);
	await wait(80);
	const pendingPrice = await evalJs(geom);
	check(
		pendingPrice.ctaVisible &&
			pendingPrice.ctaDisabled &&
			pendingPrice.ctaPrice === "",
		"Pending price keeps the disabled Generate button visible",
		pendingPrice,
	);
	results.probes.pricingPending = pendingPrice;
	results.screenshots.pricingPending = await screenshot(
		"after-video-pricing-pending-720.png",
	);
	await wait(700);
	const priced = await evalJs(geom);
	check(
		priced.ctaHit && !priced.ctaDisabled && priced.ctaPrice === "0.04",
		"Resolved local quote re-enables the same visible action",
		priced,
	);
	results.probes.pricingReady = priced;
	await mount("ai-video", 720, 600, "ru", "dark", "preservation");
	await evalJs(
		'window.__layout.setMode("image");window.__layout.seedPicture();window.__layout.setOptions({duration:5,aspect:"16:9"})',
	);
	await wait(850);
	await evalJs('window.__layout.videoJob("running")');
	await wait(120);
	await evalJs(
		'document.querySelector("[data-video-mode=image]").focus();window.__layoutFocused=document.activeElement;window.__layoutPrompt=document.querySelector("[data-video-prompt]");true',
	);
	const state = await evalJs("window.__layout.state()");
	const resize = [];
	for (const [w, h] of [
		[1280, 720],
		[1440, 900],
		[1920, 1080],
		[720, 600],
	]) {
		await setViewport(w, h);
		await wait(100);
		const g = await evalJs(geom);
		const next = await evalJs("window.__layout.state()");
		const stableFocus = await evalJs(
			"window.__layoutFocused===document.activeElement",
		);
		check(
			stableFocus && g.focus === "image",
			"Mode focus survives layout resize",
			g,
		);
		check(
			JSON.stringify(state) === JSON.stringify(next),
			"Draft, attachment role, model, price and active job survive resize",
			{ state, next },
		);
		check(
			g.modes.every((m) => !m.clipped),
			"Full mode names survive results split",
			g,
		);
		resize.push(g);
	}
	results.probes.videoResize = resize;
	await evalJs('window.__layout.setMode("text")');
	await wait(120);
	await evalJs('document.querySelector("[data-video-mode=text]").focus()');
	const navigation = [];
	for (const [key, code, vk, wanted] of [
		["End", "End", 35, "extend"],
		["ArrowRight", "ArrowRight", 39, "text"],
		["ArrowLeft", "ArrowLeft", 37, "extend"],
		["Home", "Home", 36, "text"],
	]) {
		await pressKey(key, code, vk);
		const g = await evalJs(geom);
		navigation.push(g);
		check(
			g.focus === wanted &&
				g.modes.find((m) => m.selected === "true")?.id === wanted,
			"Keyboard mode selection " + key,
			g,
		);
		check(
			g.modes.filter((m) => m.tabIndex === 0).length === 1,
			"One tab stop for mode selector",
			g,
		);
	}
	check(
		navigation.every((g) => g.modes.every((m) => m.associated)),
		"All mode tabs retain a valid panel association",
		navigation,
	);
	await pressKey("Enter", "Enter", 13);
	const activated = await evalJs(geom);
	check(
		activated.focus === "text" &&
			activated.modes.find((m) => m.selected === "true")?.id === "text",
		"Enter activates only the focused mode",
		activated,
	);
	await pressKey("Tab", "Tab", 9);
	const entered = await evalJs('(()=>{const n=document.activeElement;const r=n?.getBoundingClientRect();return {inPanel:!!n?.closest("[role=tabpanel]"),tag:n?.tagName,label:n?.getAttribute("aria-label")??n?.textContent,visible:!!r&&r.width>0&&r.height>0&&r.top>=0&&r.bottom<=innerHeight};})()');
	check(entered.inPanel && entered.visible, "Tab enters the first visible composer control from the selected mode", entered);
	for (const type of ["keyDown", "keyUp"])
		await cdp("Input.dispatchKeyEvent", {
			type,
			key: "Tab",
			code: "Tab",
			windowsVirtualKeyCode: 9,
			modifiers: 8,
		});
	await wait(80);
	const returned = await evalJs(geom);
	check(
		returned.focus === "text",
		"Shift+Tab returns to the selected mode",
		returned,
	);
	results.probes.videoKeyboard = { navigation, activated, entered, returned };
	await evalJs('window.__layout.videoJob("failed")');
	await wait(120);
	await pointer('[data-tool-pane-tab="results"]');
	results.probes.videoErrorResults = await evalJs(geom);
	const errorControls = await evalJs(
		'(()=>{const card=document.querySelector("[data-point-result=layout-120-video-job]");const retry=card?.querySelector("[data-point-retry]");retry?.focus({preventScroll:true});const r=retry?.getBoundingClientRect();return {state:card?.getAttribute("data-point-state"),error:card?.textContent.includes("Controlled layout test"),retryVisible:!!r&&r.width>0&&r.top>=0&&r.bottom<=innerHeight,focused:document.activeElement===retry};})()',
	);
	check(
		errorControls.state === "failed" &&
			errorControls.error &&
			errorControls.retryVisible &&
			errorControls.focused,
		"Failed video result keeps its error and keyboard-accessible Retry",
		errorControls,
	);
	results.probes.videoErrorControls = errorControls;
	results.screenshots.videoError = await screenshot(
		"after-video-error-results-720.png",
	);

	await mount("voice-audio", 720, 600, "ru", "dark", "active-results");
	await evalJs(
		'window.__layout.voiceTake();window.__layout.voiceRun("Подготовка голоса — сохраняем доступ к отмене и результатам")',
	);
	await wait(180);
	await pointer('[data-tool-pane-tab="results"]');
	await evalJs(
		'document.querySelector("[data-generate-running] button").focus();window.__layoutCancel=document.activeElement;true',
	);
	const active = [];
	for (const [w, h] of [
		[720, 600],
		[1920, 1080],
		[720, 320],
		[720, 600],
	]) {
		await setViewport(w, h);
		await wait(120);
		const g = await evalJs(geom);
		active.push(g);
		check(
			g.cancelHit && g.statusCount === 1,
			"One reachable Voice status/Cancel across Results and resize",
			g,
		);
		check(
			await evalJs("window.__layoutCancel===document.activeElement"),
			"Cancel focus survives resize",
			g,
		);
		check(g.results.height > 80, "Results retain usable scrolling room", g);
	}
	results.probes.voiceActiveResults = active;
	results.screenshots.voiceActive = await screenshot(
		"after-voice-active-results-720.png",
	);
	await pointer("[data-generate-running] button");
	check(
		await evalJs(
			"window.__layoutCancelCount===1&&!window.__layout.state().voiceRunning",
		),
		"Cancel dispatches exactly once",
		{},
	);
	const idle = await evalJs(geom);
	check(
		idle.pane === "results" && idle.footer.height === 0,
		"Idle Results retain accepted 118 footer behavior",
		idle,
	);
	await pointer('[data-tool-pane-tab="create"]');
	await evalJs(
		'window.__layout.setVoiceText("Очень длинная проверка. ".repeat(260))',
	);
	await setViewport(720, 320);
	await wait(120);
	const invalid = await evalJs(geom);
	check(
		invalid.ctaVisible && invalid.ctaDisabled,
		"Long validation keeps disabled CTA visible within the viewport",
		invalid,
	);
	check(
		await evalJs(
			'document.querySelector("[data-generate-prompt=voice]").getAttribute("aria-invalid")==="true"',
		),
		"Long Voice draft remains visibly invalid",
		{},
	);
	results.probes.voiceValidation = invalid;
	results.screenshots.voiceError = await screenshot(
		"after-voice-validation-720x320.png",
	);
}
results.probes.runtimeErrors = await evalJs("window.__qa.getErrors()");
check(
	results.probes.runtimeErrors.consoleErrors.length === 0 &&
		results.probes.runtimeErrors.pageErrors.length === 0,
	"No runtime errors",
	results.probes.runtimeErrors,
);
results.probes.apiCalls = apiLog;
check(
	!apiLog.some((x) => x.blocked),
	"No generation/upload operation attempted",
	apiLog.filter((x) => x.blocked),
);
results.failures = failures;
await evalJs("window.__qa.unmount()");
fs.writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2));
console.log(
	"AI_LAYOUT_120 " +
		JSON.stringify({
			phase,
			matrix: results.matrix.length,
			failures: failures.length,
			runtimeErrors: results.probes.runtimeErrors,
			output: RESULTS_PATH,
		}),
);
assert.deepEqual(failures, []);
