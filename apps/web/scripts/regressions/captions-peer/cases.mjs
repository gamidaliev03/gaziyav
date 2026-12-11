const pause = (ms = 140) => new Promise((resolve) => setTimeout(resolve, ms));
const metrics = `(() => {
 const form=document.querySelector("[data-captions-auto],[data-captions-lyrics]");
 const footer=form.querySelector("[data-captions-footer]");
 const generate=form.querySelector("[data-captions-generate],[data-lyrics-generate]");
 const cancel=form.querySelector("[data-captions-cancel],[data-lyrics-cancel]");
 const status=form.querySelector("[data-captions-status]");
 const rect=n=>{if(!n)return null;const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
 const f=rect(form),g=rect(generate),c=rect(cancel),s=rect(status);
 const hit=n=>{if(!n)return false;const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));};
 return {
  form:f,footer:rect(footer),generate:g,cancel:c,status:s,
  horizontalOverflow:footer.scrollWidth>footer.clientWidth+1 || g.right>f.right+1 || g.left<f.left-1,
  cancelHit:hit(cancel),statusText:status?.textContent,generateText:generate.textContent,disabled:generate.disabled,
  statusRole:status?.getAttribute("role"),live:status?.getAttribute("aria-live"),
  statusCount:form.querySelectorAll("[data-captions-status]").length,
  statusAnimation:status?getComputedStyle(status).animationName:null,
  spinnerAnimation:status?getComputedStyle(status.querySelector("svg")).animationName:null,
  font:getComputedStyle(generate).fontFamily,rootFont:getComputedStyle(document.documentElement).fontSize,
 };
})()`;
const unchanged = (a, b) =>
	JSON.stringify({ main: a.main, audio: a.audio, text: a.text }) ===
	JSON.stringify({ main: b.main, audio: b.audio, text: b.text });
function check(m) {
	if (
		m.horizontalOverflow ||
		!m.cancelHit ||
		!m.status ||
		m.statusCount !== 1 ||
		m.statusRole !== "status" ||
		m.live !== "polite" ||
		!m.disabled ||
		m.cancel.bottom > m.form.bottom + 1 ||
		m.generate.bottom > m.form.bottom + 1 ||
		m.status.bottom > m.form.bottom + 1
	)
		throw new Error(JSON.stringify(m));
}
export async function runCases({ evalJs, cdp, openView, shot, baseline }) {
	const results = [];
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
	const key = async (key, code, vk) => {
		await cdp("Input.dispatchKeyEvent", {
			type: "keyDown",
			key,
			code,
			windowsVirtualKeyCode: vk,
			...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}),
		});
		await cdp("Input.dispatchKeyEvent", {
			type: "keyUp",
			key,
			code,
			windowsVirtualKeyCode: vk,
		});
		await pause();
	};
	const click = async (selector) => {
		let point = await evalJs(
			`(() => {const n=document.querySelector(${JSON.stringify(selector)});if(!n)throw new Error("Missing "+${JSON.stringify(selector)});n.scrollIntoView({block:"nearest",inline:"nearest"});const r=n.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`,
		);
		await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
		await pause(40);
		const hit = await evalJs(
			`(() => {const n=document.querySelector(${JSON.stringify(selector)}),r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));})()`,
		);
		if (!hit) throw new Error("Target not hittable: " + selector);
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
		await pause();
	};
	const start = async (kind, stage = "Downloading the speech model 67%") => {
		if (kind === "lyrics") await click('[data-nav-item="lyrics"]');
		await click(
			kind === "lyrics" ? "[data-lyrics-generate]" : "[data-captions-generate]",
		);
		await evalJs(`window.__PEER_BACKEND__.stage(${JSON.stringify(stage)})`);
		await pause();
	};
	for (const kind of ["captions", "lyrics"])
		await record(`exact baseline regression: ${kind} RU 360x320`, async () => {
			await openView("captions", {
				width: 360,
				height: 320,
				lang: "ru",
				theme: "dark",
			});
			await start(kind);
			const m = await evalJs(metrics);
			m.screenshot = await shot(
				`${baseline ? "before" : "after"}-${kind}-360x320-ru.png`,
			);
			check(m);
			return m;
		});
	if (baseline) return results;
	const scenarios = [
		{
			width: 360,
			height: 240,
			scale: 100,
			lang: "ru",
			theme: "dark",
			motion: "system",
		},
		{
			width: 420,
			height: 320,
			scale: 125,
			lang: "ru",
			theme: "light",
			motion: "reduced",
		},
		{
			width: 320,
			height: 360,
			scale: 150,
			lang: "ru",
			theme: "dark",
			motion: "system",
		},
		{
			width: 720,
			height: 600,
			scale: 100,
			lang: "en",
			theme: "light",
			motion: "system",
		},
	];
	for (const kind of ["captions", "lyrics"])
		for (const scenario of scenarios)
			await record(
				`independent ${kind} ${scenario.width}x${scenario.height} ${scenario.scale}% ${scenario.lang}`,
				async () => {
					await cdp("Emulation.setEmulatedMedia", {
						features: [
							{
								name: "prefers-reduced-motion",
								value: scenario.scale === 150 ? "reduce" : "no-preference",
							},
						],
					});
					await openView("captions", scenario);
					const before = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
					await start(
						kind,
						scenario.lang === "ru"
							? "Загружаем модель распознавания речи — 67% / whisper-large-v3"
							: "Downloading the speech model 67%",
					);
					const m = await evalJs(metrics);
					check(m);
					if (scenario.motion === "reduced" || scenario.scale === 150)
						if (m.statusAnimation !== "none" || m.spinnerAnimation !== "none")
							throw new Error("Reduced motion: " + JSON.stringify(m));
					if (scenario.scale > 100)
						m.screenshot = await shot(
							`after-${kind}-${scenario.width}x${scenario.height}-${scenario.scale}.png`,
						);
					const cancel =
						kind === "lyrics"
							? "[data-lyrics-cancel]"
							: "[data-captions-cancel]";
					if (scenario.scale === 150) {
						await key("Tab", "Tab", 9);
						await evalJs(
							`document.querySelector(${JSON.stringify(cancel)}).focus()`,
						);
						const focusVisible = await evalJs(
							'document.activeElement.matches(":focus-visible")',
						);
						if (!focusVisible)
							throw new Error("Cancel lacks keyboard focus indication");
						await key("Enter", "Enter", 13);
					} else await click(cancel);
					const after = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
					if (
						!unchanged(before, after) ||
						JSON.stringify(before.selected) !== JSON.stringify(after.selected)
					)
						throw new Error("Cancel changed real editor tracks or selection");
					const done = await evalJs(metrics);
					if (done.statusCount !== 0 || done.disabled)
						throw new Error("Cancel did not restore idle");
					return {
						...m,
						selectionUnchanged: true,
						tracksUnchanged: true,
						aborts: await evalJs("window.__PEER_BACKEND__.aborts"),
					};
				},
			);
	await cdp("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
	});
	await record(
		"real selected speech target, preferences, cancellation, completion and Undo",
		async () => {
			await openView("captions", {
				width: 420,
				height: 420,
				scale: 125,
				lang: "ru",
				theme: "light",
			});
			await click("[data-captions-words]");
			await click('[data-words-option="6"]');
			const original = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			await start("captions", "Extracting audio...");
			await evalJs("window.__PEER_CAPTIONS__.select(1)");
			await pause();
			await click("[data-captions-cancel]");
			const cancelled = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			if (
				!unchanged(original, cancelled) ||
				cancelled.selectedSpeech === original.selectedSpeech
			)
				throw new Error("Selection switch or Cancel changed track contents");
			await start("captions", "Generating captions...");
			const beforeFinish = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			await evalJs("window.__PEER_BACKEND__.finish()");
			await pause(250);
			const complete = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			const calls = await evalJs("window.__PEER_BACKEND__.starts");
			if (
				calls.length !== 2 ||
				calls[0].source !== original.selectedSpeech ||
				calls[1].source !== cancelled.selectedSpeech ||
				calls.some((c) => c.maxWords !== 6)
			)
				throw new Error(JSON.stringify(calls));
			if (
				complete.text.length !== 1 ||
				complete.text[0].elements.some(
					(e) => e.params["caption.source"] !== cancelled.selectedSpeech,
				)
			)
				throw new Error("Generated captions linked to wrong speech source");
			if (
				JSON.stringify(complete.main) !== JSON.stringify(original.main) ||
				JSON.stringify(complete.audio) !== JSON.stringify(original.audio)
			)
				throw new Error("Generation changed source media tracks");
			await evalJs("window.__PEER_CAPTIONS__.undo()");
			await pause();
			const restored = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			if (!unchanged(beforeFinish, restored))
				throw new Error("Real caption insertion Undo failed");
			const prefs = await evalJs(
				'document.querySelector("[data-captions-words]").textContent.trim()',
			);
			if (prefs !== "6") throw new Error("Words-per-line preference changed");
			return {
				calls,
				source: cancelled.selectedSpeech,
				addedTracks: complete.text.length,
				undoRestored: true,
				preference: prefs,
			};
		},
	);
	await record(
		"real caption-file input and chosen file placement remain independent of progress",
		async () => {
			await openView("captions", {
				width: 420,
				height: 420,
				scale: 125,
				lang: "ru",
				theme: "dark",
			});
			const before = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			await click('[data-nav-item="add"]');
			const files = [
				{
					name: "Первый длинный файл субтитров.srt",
					body: "1\n00:00:01,000 --> 00:00:02,000\nImported first cue\n",
				},
				{
					name: "Second distinct subtitle file.srt",
					body: "1\n00:00:00,000 --> 00:00:01,000\nImported second cue\n",
				},
			];
			await evalJs(
				`(() => {const dt=new DataTransfer();for(const f of ${JSON.stringify(files)})dt.items.add(new File([f.body],f.name,{type:"text/plain"}));const input=document.querySelector("[data-captions-file]");input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}));})()`,
			);
			await pause(220);
			const imported = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			const tiles = await evalJs(
				'[...document.querySelectorAll("[data-caption-file]")].map(n=>n.getAttribute("data-caption-file"))',
			);
			if (
				tiles.length !== 2 ||
				!unchanged(before, imported) ||
				JSON.stringify(before.selected) !== JSON.stringify(imported.selected)
			)
				throw new Error("Import changed selection/tracks or omitted a file");
			await click('[data-nav-item="auto"]');
			await start("captions", "Extracting audio...");
			await click("[data-captions-cancel]");
			await click('[data-nav-item="add"]');
			await click(
				'[data-caption-file="Second distinct subtitle file.srt"] [data-tile-add]',
			);
			const added = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			const elements = added.text.flatMap((t) => t.elements);
			if (
				elements.length !== 1 ||
				elements[0].params.content !== "Imported second cue" ||
				elements[0].startTime !== before.currentTime
			)
				throw new Error(
					"Wrong file or playhead placement: " + JSON.stringify(elements),
				);
			await evalJs("window.__PEER_CAPTIONS__.undo()");
			await pause();
			const restored = await evalJs("window.__PEER_CAPTIONS__.snapshot()");
			if (!unchanged(before, restored))
				throw new Error("Imported captions Undo failed");
			return {
				tiles,
				chosenContent: elements[0].params.content,
				placedAt: elements[0].startTime,
				undoRestored: true,
			};
		},
	);
	return results;
}
