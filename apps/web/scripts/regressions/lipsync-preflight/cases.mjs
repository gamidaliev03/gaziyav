const baseline = process.env.GAZIYAV_PREFLIGHT_BASELINE === "1";
const errorText = "Isolated UI QA: AI execution is disabled.";
const report = {
	sourceRevision: actualCommit,
	baseline,
	cases: [],
	apiLog: [],
	errors: null,
};
const jobPosts = () =>
	apiLog.filter((x) => x.rejectedJobPost || /\/jobs(?:\/|$)/.test(x.endpoint));
const poll = async (expression, label) => {
	for (let i = 0; i < 120; i++) {
		if (await evalJs(expression)) return;
		await wait(50);
	}
	throw new Error("Timed out: " + label);
};
const click = async (selector) => {
	const point = await evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('Missing click target');
    el.scrollIntoView({block:'nearest'});
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (!el.contains(document.elementFromPoint(x, y))) throw new Error('Click target obscured');
    return {x,y};
  })()`);
	await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
	await cdp("Input.dispatchMouseEvent", {
		type: "mousePressed",
		...point,
		button: "left",
		clickCount: 1,
	});
	await cdp("Input.dispatchMouseEvent", {
		type: "mouseReleased",
		...point,
		button: "left",
		clickCount: 1,
	});
	await wait(80);
};
const readState = async (message = errorText) =>
	evalJs(`(() => {
  const rect = el => { if (!el) return null; const r=el.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}; };
  const visible = el => { if (!el || !el.checkVisibility()) return false; const r=el.getBoundingClientRect(); return r.width>0 && r.height>0 && r.top>=-1 && r.bottom<=innerHeight+1; };
  const leaves = [...document.querySelectorAll('[data-lipsync-window] *')].filter(el => !el.children.length && el.textContent === ${JSON.stringify(message)});
  const hint = document.querySelector('[data-testid="footer-hint"]');
  const cta = document.querySelector('[data-lipsync-go]');
  const footer = document.querySelector('[data-tool-footer]');
  const status = document.querySelector('[data-tool-layout]');
  return { occurrences: leaves.length, visibleOccurrences: leaves.filter(visible).length,
    hint: rect(hint), hintVisible: visible(hint), hintRole: hint?.getAttribute('role'),
    alertCount: document.querySelectorAll('[data-lipsync-preflight-error][role="alert"]').length,
    footer: rect(footer), footerVisible: visible(footer), cta: rect(cta), ctaVisible: visible(cta),
    disabled: cta?.disabled, ctaText: cta?.textContent?.trim(),
    price: document.querySelector('[data-testid="lipsync-price"]')?.textContent?.trim(),
    usd: document.querySelector('[data-testid="lipsync-price"]')?.getAttribute('data-usd'),
    pane: status?.getAttribute('data-tool-pane'), keepFooter: status?.hasAttribute('data-tool-keep-footer'),
    inlineText: document.querySelector('[data-testid="preflight"]')?.textContent?.trim(),
    speech: document.querySelector('[data-speech]')?.textContent?.trim(),
    horizontalOverflow: !!hint && hint.scrollWidth > hint.clientWidth + 1,
    font: getComputedStyle(document.documentElement).fontSize,
  };
})()`);
async function caseOf(name, action) {
	try {
		const evidence = await action();
		report.cases.push({ name, status: "PASS", evidence });
	} catch (error) {
		report.cases.push({
			name,
			status: "FAIL",
			error: error.stack || String(error),
		});
	}
}
try {
	await cdp("Runtime.enable");
	await cdp("Page.enable");
	await setViewport(1440, 900);
	await cdp("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });
	await poll("Boolean(window.__ready)", "fixture ready");
	apiBehavior.preflightError = errorText;
	await evalJs(
		"window.__qa.mount({view:'lipsync',emptyTimeline:false,twoVideoClips:true,withTrimmedAudioClip:true,selectClip:'interview',lang:'ru',theme:'dark'})",
	);
	await click('[data-segmented="lip-source"] [data-option="recording"]');
	await click("[data-lipsync-recording] [data-attachment-add]");
	await click('[data-picker-clip="qa-clip-audio"]');
	await poll(
		`document.querySelector('[data-testid="footer-hint"]')?.textContent === ${JSON.stringify(errorText)}`,
		"real recording preflight failure",
	);
	const original = await evalJs("window.__preflightProbe.snapshot()");
	assert.equal(original.draft.speech.seconds, 3);
	assert.equal(original.draft.speech.recordingSource.from, 2);
	const firstState = await readState();
	firstState.screenshot = await screenshot(
		`${baseline ? "before" : "after"}-recording-1440x900.png`,
	);
	await caseOf(
		"recording preflight has one canonical error near disabled CTA",
		async () => {
			assert.equal(firstState.occurrences, baseline ? 2 : 1);
			assert.equal(firstState.hintVisible, true);
			assert.equal(firstState.disabled, true);
			if (!baseline) {
				assert.equal(firstState.hintRole, "alert");
				assert.equal(firstState.alertCount, 1);
			}
			assert.equal(firstState.price, "");
			assert.equal(jobPosts().length, 0);
			return firstState;
		},
	);

	await evalJs("window.__preflightProbe.seedResult()");
	await poll(
		`document.querySelector('[data-testid="footer-hint"]')?.textContent === ${JSON.stringify(errorText)}`,
		"recheck with previous result",
	);
	await setViewport(720, 600);
	await click('[data-tool-pane-tab="results"]');
	const compactState = await readState();
	compactState.screenshot = await screenshot(
		`${baseline ? "before" : "after"}-results-720x600.png`,
	);
	await caseOf(
		"compact Results retains the current preflight error and CTA",
		async () => {
			assert.equal(compactState.pane, "results");
			assert.equal(compactState.visibleOccurrences, baseline ? 0 : 1);
			assert.equal(compactState.footerVisible, !baseline);
			assert.equal(compactState.ctaVisible, !baseline);
			assert.equal(compactState.keepFooter, !baseline);
			assert.equal(compactState.disabled, true);
			assert.equal(jobPosts().length, 0);
			return compactState;
		},
	);

	if (!baseline) {
		await caseOf(
			"disabled pointer and Command-Enter preserve parameters with zero job POST",
			async () => {
				await evalJs(
					"document.querySelector('[data-lipsync-go]').click(); document.querySelector('[data-tool-pane-tab=results]').focus()",
				);
				await cdp("Input.dispatchKeyEvent", {
					type: "keyDown",
					key: "Enter",
					code: "Enter",
					windowsVirtualKeyCode: 13,
					modifiers: 4,
				});
				await cdp("Input.dispatchKeyEvent", {
					type: "keyUp",
					key: "Enter",
					code: "Enter",
					windowsVirtualKeyCode: 13,
					modifiers: 4,
				});
				await wait(100);
				const now = await evalJs("window.__preflightProbe.snapshot()");
				assert.deepEqual(now.draft, original.draft);
				assert.deepEqual(now.selection, original.selection);
				assert.deepEqual(now.tracks, original.tracks);
				assert.equal(jobPosts().length, 0);
				return {
					draftPreserved: true,
					selectionPreserved: true,
					tracksPreserved: true,
					jobPosts: 0,
				};
			},
		);

		await caseOf(
			"150% RU long failure remains bounded in compact Results",
			async () => {
				apiBehavior.preflightError =
					"Проверка модели временно недоступна. " +
					"Проверьте соединение и параметры выбранного сервиса. ".repeat(24);
				await setViewport(420, 480);
				await evalJs(
					"document.documentElement.style.fontSize='24px'; window.__qa.mount({view:'lipsync',preserveProject:true,preserveStores:true,lang:'ru',theme:'light',motion:'reduced'})",
				);
				await poll(
					`document.querySelector('[data-testid="footer-hint"]')?.textContent === ${JSON.stringify(apiBehavior.preflightError)}`,
					"long RU failure",
				);
				await click('[data-tool-pane-tab="results"]');
				const s = await readState(apiBehavior.preflightError);
				s.screenshot = await screenshot("after-long-ru-420x480-150.png");
				assert.equal(s.occurrences, 1);
				assert.equal(s.visibleOccurrences, 1);
				assert.equal(s.ctaVisible, true);
				assert.ok(s.hint.height <= 121);
				assert.equal(s.horizontalOverflow, false);
				assert.equal(s.pane, "results");
				assert.equal(s.alertCount, 1);
				return s;
			},
		);

		await caseOf(
			"held paid job suppresses stale preflight and retains resume semantics",
			async () => {
				const before = apiLog.filter(
					(x) => x.endpoint === "/api/studio/preflight",
				).length;
				await evalJs("window.__preflightProbe.holdPaid()");
				await wait(400);
				const s = await readState(apiBehavior.preflightError);
				assert.equal(s.occurrences, 0);
				assert.equal(s.alertCount, 0);
				assert.equal(s.keepFooter, false);
				await click('[data-tool-pane-tab="create"]');
				const create = await readState(apiBehavior.preflightError);
				assert.equal(create.disabled, false);
				assert.equal(create.price, "");
				assert.equal(
					apiLog.filter((x) => x.endpoint === "/api/studio/preflight").length,
					before,
				);
				assert.equal(jobPosts().length, 0);
				return { hiddenStaleError: s, create, jobPosts: 0 };
			},
		);

		await caseOf(
			"successful recheck restores price with original draft and no submission",
			async () => {
				apiBehavior.preflightError = null;
				await evalJs(
					"window.__preflightProbe.releasePaid(); document.documentElement.style.fontSize='16px'; window.__qa.setLang('en')",
				);
				await setViewport(720, 600);
				await poll(
					"document.querySelector('[data-testid=\"lipsync-price\"]')?.getAttribute('data-usd') === '0.08'",
					"successful quote",
				);
				const s = await readState();
				const now = await evalJs("window.__preflightProbe.snapshot()");
				assert.equal(s.disabled, false);
				assert.equal(s.usd, "0.08");
				assert.equal(s.occurrences, 0);
				assert.equal(s.alertCount, 0);
				assert.deepEqual(now.draft, original.draft);
				assert.deepEqual(now.selection, original.selection);
				assert.deepEqual(now.tracks, original.tracks);
				assert.equal(jobPosts().length, 0);
				return {
					...s,
					draftPreserved: true,
					selectionPreserved: true,
					tracksPreserved: true,
					jobPosts: 0,
				};
			},
		);

		await caseOf(
			"ordinary empty-input hint is not an alert and sends no preflight",
			async () => {
				const before = apiLog.filter(
					(x) => x.endpoint === "/api/studio/preflight",
				).length;
				await evalJs(
					"window.__qa.mount({view:'lipsync',emptyTimeline:false,selectClip:'interview',lang:'en',theme:'light'})",
				);
				await wait(400);
				const s = await readState();
				assert.equal(s.alertCount, 0);
				assert.equal(s.keepFooter, false);
				assert.equal(s.disabled, true);
				assert.equal(
					apiLog.filter((x) => x.endpoint === "/api/studio/preflight").length,
					before,
				);
				assert.equal(jobPosts().length, 0);
				return s;
			},
		);

		await caseOf(
			"typed-words preflight error also stays singular in compact Results",
			async () => {
				apiBehavior.preflightError = errorText;
				await evalJs(
					"window.__qa.setLipsyncText('A short line for the selected clip.'); window.__preflightProbe.seedResult()",
				);
				await poll(
					`document.querySelector('[data-testid="footer-hint"]')?.textContent === ${JSON.stringify(errorText)}`,
					"words preflight failure",
				);
				await click('[data-tool-pane-tab="results"]');
				const s = await readState();
				assert.equal(s.occurrences, 1);
				assert.equal(s.visibleOccurrences, 1);
				assert.equal(s.disabled, true);
				assert.equal(s.keepFooter, true);
				assert.equal(s.alertCount, 1);
				assert.equal(jobPosts().length, 0);
				return s;
			},
		);
	}
	report.errors = await evalJs("window.__qa.getErrors()");
	report.apiLog = apiLog;
	report.passed = report.cases.filter((x) => x.status === "PASS").length;
	report.failed = report.cases.length - report.passed;
	fs.writeFileSync(RESULTS_PATH, JSON.stringify(report, null, 2) + "\n");
	console.log(
		JSON.stringify({
			baseline,
			passed: report.passed,
			failed: report.failed,
			errors: report.errors,
			jobPosts: jobPosts().length,
			results: RESULTS_PATH,
		}),
	);
	assert.equal(
		report.failed,
		0,
		JSON.stringify(report.cases.filter((x) => x.status === "FAIL")),
	);
	assert.equal(report.cases.length, baseline ? 2 : 8);
	assert.deepEqual(report.errors, { consoleErrors: [], pageErrors: [] });
	assert.equal(jobPosts().length, 0);
} finally {
	ws.close();
	chrome.kill("SIGKILL");
	server.stop(true);
	fs.rmSync(tmpDir, { recursive: true, force: true });
}
