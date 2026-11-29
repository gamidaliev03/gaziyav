// The 1.0.75 pictures of the README and the manual: the own card (Settings → Services → Vast.ai with its card list, the
// AI video models on the own card), the node canvas, the Mixer and the Color grading workspaces.
//
// Everything on screen is generated here (ffmpeg gradients and a tone) on a test copy of the built app with a fresh
// profile. WaveSpeed, kie.ai and Vast.ai are the test stand-ins (test/fake-*.mjs): test keys, offers and list prices
// read from them, nothing is rented, generated or paid, nothing leaves the computer. No face is shown.
//
//   cd <the desktop shell folder>
//   env STUDIO_APP_BUNDLE=dist/<build>/Gaziyav.app STUDIO_PORT=4031 STUDIO_DEBUG_PORT=10031 STUDIO_TEST_DIR=/tmp/gz-cap75 \
//       CAPTURE_RAW=/tmp/gz-cap75-raw node <repo>/assets/capture-75.mjs
// Writes CAPTURE_RAW/<lang>/<name>.png (2× stills) and CAPTURE_RAW/manifest.json.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SHELL = path.resolve(process.env.CAPTURE_SHELL || process.cwd());
const TEST = path.join(SHELL, "test");
const RAW = path.resolve(process.env.CAPTURE_RAW || "/tmp/gz-cap75-raw");
const LANGS = (process.env.CAPTURE_LANGS || "en,ru").split(",").filter(Boolean);
fs.mkdirSync(RAW, { recursive: true });

const { APP } = await import(path.join(TEST, "cdp.mjs"));
const { startFakeFal } = await import(path.join(TEST, "fake-fal.mjs"));
const { FAKE_KIE_KEY, mountFakeKie } = await import(path.join(TEST, "fake-kie.mjs"));
const { FAKE_VAST_KEY, mountFakeVast } = await import(path.join(TEST, "fake-vast.mjs"));
const { FAKE_WS_KEY, mountFakeWavespeed } = await import(path.join(TEST, "fake-wavespeed.mjs"));
const RES = path.join(path.dirname(path.dirname(APP)), "Resources");
const FFMPEG = path.join(RES, "bin", "ffmpeg");
const fal = await startFakeFal({ ffmpeg: FFMPEG, dir: fs.mkdtempSync(path.join(RAW, "fal-")) });
mountFakeWavespeed(fal, { ffmpeg: FFMPEG });
await mountFakeKie(fal, { ffmpeg: FFMPEG });
mountFakeVast(fal);
process.env.STUDIO_FAKE_NET = fal.url;
const L = await import(path.join(TEST, "editor4-lib.mjs"));
const { canvasKit } = await import(path.join(TEST, "node-canvas-lib.mjs"));
const { sleep, ED } = L;

const W = 1440;
const H = 900;
const manifest = { build: APP, started: new Date().toISOString(), langs: {} };

// ---------- generated media: four «shots» and a music bed, no face ----------
const MEDIA = path.join(RAW, "media");
fs.mkdirSync(MEDIA, { recursive: true });
const ff = (args) => execFileSync(FFMPEG, ["-y", "-v", "error", ...args]);
const make = (name, args) => {
	const f = path.join(MEDIA, name);
	if (!fs.existsSync(f)) ff([...args, f]);
	return f;
};
const enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"];
const media = {
	dawn: make("dawn.mp4", ["-f", "lavfi", "-i", "gradients=s=1920x1080:c0=0x0b1a2e:c1=0xe8a33d:c2=0xff6f2c:c3=0x2bb3a6:n=4:speed=0.012:type=radial:d=8:r=30", ...enc]),
	coast: make("coast.mp4", ["-f", "lavfi", "-i", "gradients=s=1920x1080:c0=0x07343f:c1=0x2bb3a6:c2=0xf6f3ec:n=3:speed=0.02:type=linear:d=8:r=30", ...enc]),
	depth: make("depth.mp4", ["-f", "lavfi", "-i", "mandelbrot=s=1920x1080:r=30:maxiter=400:start_scale=2.5:end_scale=0.05", "-t", "8", ...enc]),
	theme: make("theme.m4a", ["-f", "lavfi", "-i", "aevalsrc=0.18*sin(2*PI*220*t)*(0.6+0.4*sin(2*PI*0.5*t))+0.12*sin(2*PI*277.2*t)+0.1*sin(2*PI*329.6*t):s=48000:d=24", "-c:a", "aac", "-b:a", "160k"]),
};

const p = await L.start();
const K = canvasKit(p);
const esc = async (n = 1) => {
	for (let i = 0; i < n; i++) {
		await p.key("Escape", { code: "Escape" });
		await sleep(350);
	}
};
const dir = (lang) => {
	const d = path.join(RAW, lang);
	fs.mkdirSync(d, { recursive: true });
	return d;
};
async function still(lang, name) {
	// the Claude chat column is the shell's own view, not in the page's picture: closed, the editor takes the whole width
	await p.eval(`window.studioApp?.chat?.toggle?.(false)`).catch(() => null);
	await sleep(600);
	const s = await p.send("Page.captureScreenshot", { format: "png" });
	fs.writeFileSync(path.join(dir(lang), `${name}.png`), Buffer.from(s.data, "base64"));
	manifest.langs[lang].got.push(name);
	console.log(`  [${lang}] ${name}`);
}
const miss = (lang, what) => {
	manifest.langs[lang].miss.push(what);
	console.log(`  [${lang}] missing: ${what}`);
};
const click = async (selector) => {
	const b = await L.boxOf(p, selector);
	if (b) await p.mouse(b.x, b.y);
	await sleep(500);
	return !!b;
};
async function setLanguage(lang) {
	await p.eval(`localStorage.setItem('gaziyav.language', ${JSON.stringify(lang)}); location.reload()`).catch(() => null);
	await sleep(3000);
	await p.waitFor(`document.readyState === 'complete' && (!location.pathname.startsWith('/editor/') || !!${ED}?.project?.getActive?.())`, { timeout: 60000, label: `reload in ${lang}` });
	await sleep(2500);
}
async function openSettings(section) {
	const ok = await p.eval(`(() => { const b = window.__studioBridge; if (b?.openSettings) { b.openSettings(${JSON.stringify(section)}); return true; } return false; })()`);
	await sleep(900);
	if (!ok) await click(`[data-settings-section="${section}"]`);
}
const tracks = `${ED}.scenes.getActiveScene().tracks`;
async function selectFirstVideo() {
	return p.eval(`(() => { const t = ${tracks}; for (const tr of [t.main, ...(t.overlay || [])]) for (const e of tr.elements) if (e.type === 'video') { ${ED}.selection.setSelectedElements({ elements: [{ trackId: tr.id, elementId: e.id }] }); return e.id; } return null; })()`);
}

// ---------- the screens ----------
async function ownCard(lang) {
	// Settings → Services → the Vast.ai row: «On» from «Off» shows the card list first (no card is rented by the picture)
	try {
		await openSettings("services");
		await p.eval(`document.querySelector('[data-own-row]')?.scrollIntoView({ block: 'center' })`);
		await sleep(800);
		await p.eval(`fetch('/api/own/status?fresh=1').catch(() => {})`);
		await sleep(2500);
		if (!(await click('[data-own-mode-item="hold"]'))) miss(lang, "own-card: the On switch");
		await p.waitFor(`!!document.querySelector('[data-own-card-picker] [data-own-card-option]')`, { label: "card list", timeout: 20000 }).catch(() => {});
		// the row from its top: the switch, then the first cards of the list
		await p.eval(`document.querySelector('[data-own-row]')?.scrollIntoView({ block: 'start' })`);
		await still(lang, "own-card");
		await click("[data-own-card-picker] button:last-child");
		await esc(2);
	} catch (e) {
		miss(lang, `own-card: ${e.message}`);
		await esc(2);
	}
}

async function ownModels(lang) {
	// AI video on the own card: the model list open (the time on the card beside each model, no price)
	try {
		await L.openPlace(p, "avatar", "ai-video").catch(() => {});
		await p.waitFor(`!!document.querySelector('[data-video-field="model"]')`, { label: "AI video", timeout: 15000 }).catch(() => {});
		await sleep(900);
		// the service word above the model: the own card, picked as a person picks it
		if (await click('[data-service-switch="video"]')) {
			if (!(await click('[data-service-pick="own"]'))) miss(lang, "own-models: no own-card service in the menu");
			await sleep(2500);
		} else miss(lang, "own-models: no service switch");
		await click('[data-video-field="model"]');
		await sleep(900);
		await still(lang, "own-models");
		await esc(3);
	} catch (e) {
		miss(lang, `own-models: ${e.message}`);
		await esc(3);
	}
}

async function canvas(lang) {
	// the node canvas with the «Talking video» chain: four cards, three wires
	try {
		if (!(await K.openCanvas())) throw new Error("the canvas did not open");
		await sleep(800);
		if (await L.boxOf(p, "[data-canvas-boards-menu]")) {
			await click("[data-canvas-boards-menu]");
			await click("[data-canvas-board-new]");
		}
		await sleep(600);
		if (!(await click('[data-canvas-recipe="talking"]'))) miss(lang, "canvas: the Talking video chain");
		await sleep(1800);
		await sleep(600);
		await still(lang, "canvas");
		await esc(3);
	} catch (e) {
		miss(lang, `canvas: ${e.message}`);
		await esc(3);
	}
}

async function mixer(lang) {
	try {
		if (!(await click('[data-toolbar-button="mixer"]'))) throw new Error("no mixer button");
		await p.waitFor(`!!document.querySelector('[data-workspace="mixer"] [data-console] [data-console-strip]')`, { label: "mixer", timeout: 15000 });
		await sleep(900);
		await sleep(900);
		await still(lang, "mixer");
		await esc(2);
	} catch (e) {
		miss(lang, `mixer: ${e.message}`);
		await esc(2);
	}
}

async function grading(lang) {
	try {
		await selectFirstVideo();
		await sleep(600);
		// the inspector's Color tab, then its «Color grading» button
		if (!(await L.boxOf(p, "[data-colour-grading]"))) await click('[data-inspector-tab-button="color"]');
		if (!(await click("[data-colour-grading]"))) throw new Error("no Color grading button");
		await p.waitFor(`!!document.querySelector('[data-workspace="grading"]')`, { label: "grading", timeout: 15000 });
		await sleep(900);
		await click('[data-workspace="grading"] [data-grade-node-add]');
		await sleep(600);
		await click('[data-workspace="grading"] [data-grade-scopes]');
		await sleep(1200);
		await still(lang, "grading");
		await esc(2);
	} catch (e) {
		miss(lang, `grading: ${e.message}`);
		await esc(2);
	}
}

try {
	await p.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
	await sleep(500);
	await L.newProject(p);
	await L.importFiles(p, Object.values(media), { keepPlaced: true });
	await sleep(1500);
	for (const [k, v] of [["wavespeed", FAKE_WS_KEY], ["kie", FAKE_KIE_KEY], ["vast", FAKE_VAST_KEY]]) {
		await p.eval(`window.studioApp.gz.invoke("gz:keys:set", ${JSON.stringify(k)}, ${JSON.stringify(v)})`).catch(() => null);
	}
	await p.eval(`window.studioApp?.chat?.toggle?.(false)`).catch(() => null);
	await sleep(2500);
	for (const lang of LANGS) {
		manifest.langs[lang] = { got: [], miss: [] };
		await setLanguage(lang);
		console.log(`pass ${lang}`);
		const only = (process.env.CAPTURE_ONLY || "").split(",").filter(Boolean);
		const want = (n) => !only.length || only.includes(n);
		if (want("own-card")) await ownCard(lang);
		if (want("own-models")) await ownModels(lang);
		if (want("canvas")) await canvas(lang);
		if (want("mixer")) await mixer(lang);
		if (want("grading")) await grading(lang);
	}
} catch (e) {
	console.log(`capture stopped: ${e.stack || e.message}`);
	manifest.error = String(e.message);
}
manifest.finished = new Date().toISOString();
fs.writeFileSync(path.join(RAW, "manifest.json"), JSON.stringify(manifest, null, 1));
await p.close().catch(() => {});
await fal.close?.();
L.endApps?.();
console.log(JSON.stringify(manifest.langs, null, 1));
process.exit(0);
