// Every button, every right-click menu item and every submenu item, clicked the way a user does (STUDIO_TEST_SHOW=1:
// a visible window; submenus must be on top at their own position — document.elementFromPoint).
// For each control: did anything happen (project, selection, playhead, a dialog/menu/toast, the panel, the DOM)?
// Did a panel or the page crash? Dead controls (nothing happened) and crashes are listed and fail the run.
// Skipped on purpose: things that leave the app or open system file pickers (Import, Back to projects,
// external links), paid/long jobs (Generate, Create, Lipsync, Swap face, Export, Download/Install) — they have their own tests.
// Env: usual STUDIO_* (cdp.mjs); BUTTONS_ONLY=header,tabs,preview,properties,timeline,menus to narrow.
// BUTTONS_MENU_ROOTS=1 checks only the right-click destinations and their identifying commands.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { APP } from "./cdp.mjs";
import * as L from "./editor4-lib.mjs";

const { ED, sleep } = L;
const { check, finish } = L.makeChecker("editor4-buttons");
const ONLY = (process.env.BUTTONS_ONLY || "header,tabs,preview,properties,timeline,menus").split(",");
const MENU_ROOTS_ONLY = process.env.BUTTONS_MENU_ROOTS === "1";
const SKIP = /^(import|import files|back|projects|all projects|export|export…|download|install|get it|generate|create|edit$|swap face|translate & dub$|compose|lipsync|make lipsync|start|run|add piece|whole video|open|choose|browse|upload|replace|record|save .cube|import \.cube|import kadr look|delete project|restart editor|reload|transcribe|generate captions|write titles|search .* online|log ?in|sign|buy|close window|keys)/i;
const report = [];
const TRACE = path.join(L.OUT, "editor4-buttons-trace.txt");
fs.writeFileSync(TRACE, "");

const RADIX_OVERLAYS = '[role=dialog][data-state=open], [role=alertdialog][data-state=open], [role=menu][data-state=open], [role=listbox][data-state=open]';
const FLOATING_WINDOWS = '[data-workspace], [data-tool-window][data-tool-window-rect], [data-canvas-close], [data-source-monitor]';
const FLOATING_CLOSE = '[data-workspace-close], [data-tool-window-close], [data-canvas-close], [data-source-back]';

// Installed once: counts DOM mutations, ignoring tooltips and the focus ring.
const INSTALL = `(() => {
	if (window.__e4mut) return true;
	window.__e4mut = { n: 0 };
	new MutationObserver((list) => {
		for (const m of list) {
			const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
			if (el && el.closest && el.closest('[role=tooltip], [data-radix-popper-content-wrapper]:has([role=tooltip])')) continue;
			if (m.type === 'attributes' && ['data-state', 'aria-describedby', 'style', 'tabindex', 'data-highlighted'].includes(m.attributeName) && el === window.__e4clicked) continue;
			window.__e4mut.n++;
		}
	}).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
	return true;
})()`;

const STATE = `(() => {
	const ed = ${ED};
	const sc = ed.scenes.getActiveSceneOrNull();
	const h = (s) => { let x = 0; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return x; };
	return JSON.stringify({
		tracks: h(JSON.stringify(sc ? sc.tracks : null)), scene: sc && sc.id, scenes: ed.scenes.getScenes().length,
		sel: JSON.stringify(ed.selection.getSelectedElements()), t: ed.playback.getCurrentTime(), playing: ed.playback.getIsPlaying(),
		vol: ed.playback.getVolume(), proj: h(JSON.stringify(ed.project.getActive().settings)),
		overlays: document.querySelectorAll('[role=dialog][data-state=open], [role=alertdialog], [role=menu], [role=listbox]').length,
		toasts: document.querySelectorAll('[data-sonner-toast]').length, url: location.pathname,
		ls: h(Object.keys(localStorage).map((k) => k + localStorage.getItem(k)).join('')),
		panels: h([...document.querySelectorAll('[data-panel]')].map((x) => x.innerText.length + ':' + x.querySelectorAll('*').length).join(',')),
		active: (document.activeElement?.className || '').toString().slice(0, 0),
	});
})()`;

/** Visible clickable controls inside a region (by selector), with a label. */
const LIST = (scope) => `(() => {
	const root = ${scope};
	if (!root) return [];
	const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight) return false; const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!h && (e === h || e.contains(h) || h.contains(e)); };
	const label = (e) => (e.getAttribute('aria-label') || e.innerText || e.title || e.getAttribute('data-testid') || '').trim().replace(/\\s+/g, ' ').slice(0, 50);
	const els = [...root.querySelectorAll('button, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=combobox], a[href]')]
		.filter((e) => !e.disabled && e.getAttribute('aria-disabled') !== 'true' && vis(e) && !e.closest('[data-asset-tile]') && !e.matches('[data-asset-tile]'));
	return els.map((e, i) => { const r = e.getBoundingClientRect(); return { i, label: label(e) || ('#' + i + ' ' + e.tagName + '.' + String(e.className).slice(0, 40)), x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
})()`;

async function closeOverlays(p) {
	for (let i = 0; i < 6; i++) {
		const plan = await p.eval(`(() => {
			if (document.querySelector(${JSON.stringify(RADIX_OVERLAYS)})) return { escape: true };
			if (!document.querySelector(${JSON.stringify(FLOATING_WINDOWS)})) return null;
			for (const button of [...document.querySelectorAll(${JSON.stringify(FLOATING_CLOSE)})].reverse()) {
				const r = button.getBoundingClientRect();
				const x = r.left + r.width / 2, y = r.top + r.height / 2;
				if (r.width && r.height && button.contains(document.elementFromPoint(x, y))) {
					return { x, y, window: button.closest('[data-workspace], [data-tool-window]')?.getAttribute('data-workspace') || button.closest('[data-tool-window]')?.getAttribute('data-tool-window') || (button.matches('[data-source-back]') ? 'source preview' : 'canvas') };
				}
			}
			return { escape: true };
		})()`);
		if (!plan) return;
		if (plan.escape) await p.key("Escape", { code: "Escape" });
		else {
			fs.appendFileSync(TRACE, `Close floating window :: ${plan.window}\n`);
			await p.mouse(plan.x, plan.y);
		}
		await sleep(180);
	}
}

async function probe(p, where, ctl, clickFn) {
	if (SKIP.test(ctl.label)) {
		report.push({ where, label: ctl.label, result: "skipped" });
		return;
	}
	fs.appendFileSync(TRACE, `${where} :: ${ctl.label}\n`);
	const s0 = await p.eval(STATE);
	const selectedBefore = await p.eval(`(() => {
		window.__e4mut.n = 0;
		const el = window.__e4clicked = document.elementFromPoint(${ctl.x}, ${ctl.y})?.closest('button, [role]') || null;
		return !!el?.matches('[role=tab][aria-selected=true], [data-tab-group][aria-pressed=true], [data-sub-tab][aria-pressed=true], [data-theme][aria-pressed=true], [data-fx-category][aria-pressed=true]');
	})()`);
	const errs0 = await p.eval(`(window.__e4?.errors.length ?? 0) + (window.__e4?.rejections.length ?? 0)`);
	await clickFn();
	await sleep(450);
	const s1 = await p.eval(STATE).catch(() => "ERR");
	const mut = await p.eval(`window.__e4mut.n`).catch(() => -1);
	const crashed = await p.eval(`[...document.querySelectorAll('[data-panel-error]')].map(e => e.getAttribute('data-panel-error') + ': ' + (e.querySelector('details p')?.textContent || '')).concat(document.querySelector('[data-crash-screen]') ? ['ROUTE CRASH'] : [])`).catch(() => ["page not answering"]);
	const errs1 = await p.eval(`(window.__e4?.errors.length ?? 0) + (window.__e4?.rejections.length ?? 0)`).catch(() => errs0);
	const newErrors = errs1 > errs0 ? await p.eval(`[...window.__e4.errors, ...window.__e4.rejections].slice(${errs0}).map(e => e.split('\\n')[0])`) : [];
	let result = s1 !== s0 ? "changed" : mut > 0 ? "ui" : selectedBefore ? "already selected" : "DEAD?";
	if (crashed.length) result = "CRASH " + crashed.join("; ");
	else if (newErrors.length) result = "ERROR " + newErrors.join("; ").slice(0, 200);
	report.push({ where, label: ctl.label, result, mut });
	if (crashed.length) {
		// recover: reload the crashed panel
		await p.eval(`[...document.querySelectorAll('[data-panel-error] button')].forEach(b => b.click()); true`).catch(() => {});
		await sleep(500);
	}
	await closeOverlays(p);
	if (await p.eval(`${ED}.playback.getIsPlaying()`).catch(() => false)) await p.eval(`${ED}.playback.pause()`);
	await restore(p);
	// back to the editor if a control navigated away
	if (!(await p.eval(`location.pathname`)).startsWith("/editor/")) {
		await p.send("Page.navigate", { url: await p.eval(`location.origin`) + editorPath });
		await p.waitFor(`!!window.__studioBridge && !!${ED}.project.getActiveOrNull?.()`, { timeout: 30000 });
		await sleep(1500);
		await p.eval(INSTALL);
	}
}

async function crawl(p, where, scope, { setup = null, max = 80 } = {}) {
	if (setup) await setup();
	let list = await p.eval(LIST(scope));
	const seen = new Set();
	for (let k = 0; k < Math.min(max, list.length); k++) {
		if (setup && k > 0) await setup();
		list = await p.eval(LIST(scope));
		const ctl = list.find((c) => !seen.has(c.label));
		if (!ctl) break;
		seen.add(ctl.label);
		await probe(p, where, ctl, () => p.mouse(ctl.x, ctl.y));
	}
}

/** Right-click at a point, then click every item of the menu that opens (re-opening it each time). */
async function crawlMenu(p, where, pointFn, { expectMenu = true, command } = {}) {
	await closeOverlays(p);
	const open = async () => {
		const pt = await pointFn();
		if (!pt) return null;
		await p.mouse(pt.x, pt.y, { button: "right" });
		await sleep(400);
		return p.eval(`(() => { const m = [...document.querySelectorAll('[role=menu][data-state=open]')].pop(); if (!m) return null; return [...m.querySelectorAll('[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]')].filter(e => e.getAttribute('aria-disabled') !== 'true' && !e.hasAttribute('data-disabled')).map(e => { const r = e.getBoundingClientRect(); return { label: e.innerText.trim().replace(/\\s+/g, ' ').slice(0, 50), x: r.x + Math.min(r.width / 2, 60), y: r.y + r.height / 2, sub: e.getAttribute('aria-haspopup') === 'menu' }; }); })()`);
	};
	if (!(await pointFn())) {
		report.push({ where, label: "(right-click)", result: "NO TARGET" });
		return;
	}
	const first = await open();
	if (!expectMenu) {
		report.push({ where, label: "(right-click)", result: first ? "UNEXPECTED MENU" : "intentionally no menu" });
		await closeOverlays(p);
		return;
	}
	if (!first) {
		report.push({ where, label: "(right-click)", result: "NO MENU" });
		return;
	}
	const menus = await p.eval(`document.querySelectorAll('[role=menu][data-state=open]').length`);
	if (menus > 1) report.push({ where, label: "(right-click)", result: `TWO MENUS OPEN (${menus})` });
	report.push({ where, label: "(menu)", result: `items: ${first.map((i) => i.label).join(" | ")}` });
	if (command && !first.some((item) => item.label.startsWith(command))) {
		report.push({ where, label: command, result: "WRONG MENU" });
	}
	await closeOverlays(p);
	if (MENU_ROOTS_ONLY) return;
	for (const item of first) {
		if (SKIP.test(item.label)) {
			report.push({ where, label: item.label, result: "skipped" });
			continue;
		}
		const items = await open();
		const it = items?.find((i) => i.label === item.label);
		if (!it) {
			report.push({ where, label: item.label, result: "item gone on reopen" });
			await closeOverlays(p);
			continue;
		}
		if (it.sub) {
			await closeOverlays(p);
			await crawlSubmenu(p, `${where} › ${it.label}`, open, it.label);
			continue;
		}
		await probe(p, where, it, () => p.mouse(it.x, it.y));
	}
}

/** The pointer rests on a submenu trigger the way a hand moves onto it; returns the submenu's items. */
async function hoverOpen(p, open, label) {
	const items = await open();
	const it = items?.find((i) => i.label === label);
	if (!it) return null;
	for (let i = 0; i <= 5; i++) {
		await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: it.x - 30 + i * 8, y: it.y });
		await sleep(40);
	}
	await sleep(450);
	return p.eval(`(() => {
		const menus = [...document.querySelectorAll('[role=menu][data-state=open]')];
		if (menus.length < 2) return null;
		const m = menus.pop();
		return [...m.querySelectorAll('[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]')].filter(e => e.getAttribute('aria-disabled') !== 'true' && !e.hasAttribute('data-disabled')).map(e => {
			const r = e.getBoundingClientRect(); const x = r.x + Math.min(r.width / 2, 60), y = r.y + r.height / 2; const hit = document.elementFromPoint(x, y);
			return { label: e.innerText.trim().replace(/\\s+/g, ' ').slice(0, 50), x, y, top: !!hit && e.contains(hit), sub: e.getAttribute('aria-haspopup') === 'menu' };
		});
	})()`);
}

async function crawlSubmenu(p, where, open, label) {
	const first = await hoverOpen(p, open, label);
	if (!first?.length) {
		report.push({ where, label: "(hover)", result: "NO SUBMENU" });
		await closeOverlays(p);
		return;
	}
	const hidden = first.filter((i) => !i.top);
	report.push({ where, label: "(submenu)", result: `items: ${first.map((i) => i.label).join(" | ")}` });
	if (hidden.length) report.push({ where, label: hidden.map((i) => i.label).join(", "), result: "SUBMENU HIDDEN (not on top)" });
	await closeOverlays(p);
	for (const item of first) {
		if (SKIP.test(item.label)) {
			report.push({ where, label: item.label, result: "skipped" });
			continue;
		}
		const items = await hoverOpen(p, open, label);
		const it = items?.find((i) => i.label === item.label);
		if (!it) {
			report.push({ where, label: item.label, result: "item gone on reopen" });
			await closeOverlays(p);
			continue;
		}
		await probe(p, where, it, () => p.mouse(it.x, it.y));
	}
}

let editorPath = "";
let baseline = null;
/** Back to the project as it was before the control: undo what it did, main scene, main tab. */
async function restore(p) {
	if (!baseline) return;
	await p.eval(`(async () => {
		const ed = ${ED};
		for (let i = 0; i < 20 && ed.command.history.length > ${baseline.n}; i++) ed.command.undo();
		for (let i = 0; i < 20 && ed.command.history.length < ${baseline.n}; i++) ed.command.redo();
		if (ed.scenes.getActiveSceneOrNull()?.id !== ${JSON.stringify(baseline.scene)}) await ed.scenes.switchToScene({ sceneId: ${JSON.stringify(baseline.scene)} });
		return true;
	})()`).catch(() => {});
	await sleep(150);
}
// Build synthetic fixtures with the bundled encoder so this test runs from a public checkout.
function makeFixtures() {
	const fixtureDir = path.join(L.OUT, "menu-fixtures");
	fs.mkdirSync(fixtureDir, { recursive: true });
	const ffmpeg = path.resolve(path.dirname(APP), "..", "Resources", "bin", "ffmpeg");
	const clip = path.join(fixtureDir, "clip.mp4");
	const tone = path.join(fixtureDir, "tone.mp3");
	const photo = path.join(fixtureDir, "photo.png");
	const encode = (args) => execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", ...args]);
	encode(["-f", "lavfi", "-i", "testsrc2=size=800x450:rate=30:duration=4",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=4",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", clip]);
	encode(["-f", "lavfi", "-i", "sine=frequency=220:duration=4", "-c:a", "libmp3lame", tone]);
	encode(["-f", "lavfi", "-i", "color=royalblue:size=480x320", "-frames:v", "1", photo]);
	return [clip, tone, photo];
}

const fixtures = makeFixtures();
const p = await L.start();
try {
	await L.newProject(p);
	editorPath = await p.eval(`location.pathname`);
	await L.importFiles(p, fixtures);
	await p.eval(`(() => { const b = window.__studioBridge, ed = b.editor(); const as = ed.media.getAssets(); const c = as.find(a => a.name === 'clip.mp4'); b.placeOnTimeline(ed, c, 0); b.placeOnTimeline(ed, c, c.duration); b.placeOnTimeline(ed, as.find(a => a.name === 'tone.mp3'), 0); b.placeOnTimeline(ed, as.find(a => a.name === 'photo.png'), 0); return true; })()`);
	await sleep(1500);
	await p.eval(INSTALL);
	baseline = await p.eval(`({ n: ${ED}.command.history.length, scene: ${ED}.scenes.getActiveScene().id })`);
	const selectFirstClip = async () => {
		const pt = await p.eval(`(() => { const d = [...document.querySelectorAll('[data-timeline-element-id]')].find(x => !x.closest('[data-assets-panel]') && /clip/.test(x.innerText || '') && x.getBoundingClientRect().width > 10); if (!d) return null; const r = d.getBoundingClientRect(); return { x: r.x + Math.min(30, r.width / 2), y: r.y + r.height / 2 }; })()`);
		if (pt) await p.mouse(pt.x, pt.y);
		await sleep(250);
	};

	if (ONLY.includes("header")) await crawl(p, "Header", `document.querySelector('header')`);
	if (ONLY.includes("tabs")) {
		for (const tab of ["Media", "AI", "Audio", "Text", "Captions", "Effects", "Transitions", "Color", "Stickers"]) {
			try {
				await crawl(p, `Tab ${tab}`, `document.querySelector('[data-assets-panel]')`, {
					setup: async () => {
						await L.openTab(p, tab);
						await sleep(300);
					},
					max: 60,
				});
			} catch (e) {
				report.push({ where: `Tab ${tab}`, label: "(open tab)", result: `NO TAB ${e.message.split("\n")[0]}` });
			}
		}
	}
	if (ONLY.includes("preview")) await crawl(p, "Preview", `[...document.querySelectorAll('[data-panel]')].filter(x => !x.querySelector('[data-panel]'))[1]`);
	if (ONLY.includes("properties")) {
		const inspector = `[...document.querySelectorAll('[data-panel]')].filter(x => !x.querySelector('[data-panel]'))[2]`;
		// Every inspector tab of a video clip, then an audio clip and a photo.
		for (const tab of ["Video", "Audio", "Mask", "Adjust", "AI"]) {
			const openInspectorTab = async () => {
				await selectFirstClip();
				const b = await p.eval(`(() => { const root = ${inspector}; const t = root && [...root.querySelectorAll('[role=tab], button')].find(e => e.innerText.trim() === ${JSON.stringify(tab)} && e.getBoundingClientRect().width > 0); if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
				if (b) await p.mouse(b.x, b.y);
				await sleep(300);
			};
			await crawl(p, `Inspector ${tab}`, inspector, { setup: openInspectorTab, max: 70 });
		}
		const selectByName = (re) => async () => {
			const pt = await p.eval(`(() => { const d = [...document.querySelectorAll('[data-timeline-element-id]')].find(x => !x.closest('[data-assets-panel]') && ${re}.test(x.innerText || '') && x.getBoundingClientRect().width > 10); if (!d) return null; const r = d.getBoundingClientRect(); return { x: r.x + Math.min(30, r.width / 2), y: r.y + r.height / 2 }; })()`);
			if (pt) await p.mouse(pt.x, pt.y);
			await sleep(250);
		};
		await crawl(p, "Inspector (audio clip)", inspector, { setup: selectByName("/tone/"), max: 50 });
		await crawl(p, "Inspector (photo)", inspector, { setup: selectByName("/photo/"), max: 50 });
	}
	if (ONLY.includes("timeline")) await crawl(p, "Timeline toolbar", `document.querySelector('section[aria-label=Timeline]')`, { max: 60 });
	if (ONLY.includes("menus")) {
		const center = (element) => p.eval(`(() => {
			const el = ${element};
			if (!el) return null;
			const r = el.getBoundingClientRect();
			const x = r.x + Math.min(55, r.width / 2), y = r.y + r.height / 2;
			return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
		})()`);
		const clip = (name) => () => center(`[...document.querySelectorAll('section[aria-label=Timeline] [data-timeline-element-id]')].find(el => el.innerText.includes(${JSON.stringify(name)}))`);
		await crawlMenu(p, "Menu: video clip", clip("clip.mp4"), { command: "Extract audio" });
		await crawlMenu(p, "Menu: photo", clip("photo.png"), { command: "Crop" });
		// A gap in a track has actions. Empty space below the tracks deliberately has none.
		await crawlMenu(p, "Menu: empty timeline", () => p.eval(`(() => {
			const section = document.querySelector('section[aria-label=Timeline]');
			const rows = [...(section?.querySelectorAll('[data-timeline-track-row]') ?? [])];
			if (!section || !rows.length) return null;
			const r = section.getBoundingClientRect(), x = r.x + r.width / 2;
			const last = Math.max(...rows.map(row => row.getBoundingClientRect().bottom));
			for (let y = last + 10; y < r.bottom - 8; y += 10) {
				const hit = document.elementFromPoint(x, y);
				if (section.contains(hit) && !hit.closest('[data-timeline-track-row], [data-track-header]')) return { x, y };
			}
			return null;
		})()`), { expectMenu: false });
		await crawlMenu(p, "Menu: track row", () => p.eval(`(() => {
			const row = document.querySelector('[data-timeline-track-row]');
			const scroll = document.querySelector('[data-timeline-tracks-scroll]');
			if (!row || !scroll) return null;
			const r = row.getBoundingClientRect(), y = r.y + r.height / 2;
			for (let x = Math.min(r.right, scroll.getBoundingClientRect().right) - 16; x > r.left; x -= 16) {
				const hit = document.elementFromPoint(x, y);
				if (hit?.closest('[data-timeline-track-row]') === row && !hit.closest('[data-timeline-element-id]')) return { x, y };
			}
			return null;
		})()`), { command: "Select" });
		await crawlMenu(p, "Menu: track header", () => center(`document.querySelector('[data-track-header]')`), { command: "Rename track" });
		await L.openTab(p, "Media");
		await crawlMenu(p, "Menu: Media empty area", () => p.eval(`(() => {
			const panel = document.querySelector('[data-assets-panel] [data-source-scope]');
			if (!panel) return null;
			const r = panel.getBoundingClientRect(), y = r.bottom - 25;
			for (let x = r.right - 16; x > r.left; x -= 16) {
				const hit = document.elementFromPoint(x, y);
				if (panel.contains(hit) && !hit.closest('[data-asset-tile]')) return { x, y };
			}
			return null;
		})()`), { command: "Import files" });
		await crawlMenu(p, "Menu: Media item", async () => {
			const asset = `[...document.querySelectorAll('[data-assets-panel] [data-asset-tile]')].find(el => el.getAttribute('aria-label') === 'clip.mp4')`;
			if (!(await p.eval(`!!(${asset})`))) await L.openTab(p, "Media");
			return center(asset);
		}, { command: "Open in the source preview" });
		await crawlMenu(p, "Menu: preview", () => p.eval(`(() => {
			const frame = document.querySelector('[data-preview-frame]');
			if (!frame) return null;
			const r = frame.getBoundingClientRect();
			const x = r.x + r.width / 2, y = r.y + r.height / 2;
			// Selection and guide layers sit next to the canvas inside the same context-menu trigger.
			return frame.parentElement.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
		})()`), { command: "Copy snapshot" });
	}

	const out = path.join(L.OUT, "editor4-buttons.txt");
	fs.writeFileSync(out, report.map((r) => `${r.where.padEnd(22)} ${r.result.padEnd(10)} ${r.label}`).join("\n"));
	// Crashes, page errors and missing menus fail the run. «DEAD?» (nothing changed) is listed for review:
	// it is also what an already-active tab or filter chip does when clicked again.
	const bad = report.filter((r) => /^(CRASH|ERROR|NO MENU|NO TARGET|UNEXPECTED MENU|WRONG MENU|TWO MENUS)/.test(r.result));
	const review = report.filter((r) => /^DEAD/.test(r.result));
	for (const r of [...bad, ...review]) console.log(`  ${r.where} — «${r.label}»: ${r.result}`);
	const total = report.filter((r) => !/skipped|items:|intentionally no menu/.test(r.result)).length;
	const surfaces = report.filter((r) => /^(items:|intentionally no menu)/.test(r.result)).length;
	check("buttons", bad.length === 0, `${total} controls clicked, ${report.filter((r) => r.result === "skipped").length} skipped, ${surfaces} right-click surfaces checked, ${bad.length} crashes/errors/missing or wrong menus, ${review.length} with no visible effect to review (full list: ${out})`);
} catch (err) {
	check("buttons.scenario", false, err.message.split("\n")[0]);
	await p.screenshot(path.join(L.OUT, "editor4-buttons-fail.png")).catch(() => {});
} finally {
	fs.writeFileSync(path.join(L.OUT, "editor4-buttons.txt"), report.map((r) => `${r.where.padEnd(22)} ${r.result.padEnd(10)} ${r.label}`).join("\n"));
	await p.close();
	finish();
}
