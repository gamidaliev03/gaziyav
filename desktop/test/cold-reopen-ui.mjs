// Native acceptance, intentionally separate from the fast mocked-storage tests.
// Usage (Mac): STUDIO_APP_BUNDLE=/path/to/candidate/Gaziyav.app STUDIO_COLD_RESULTS=/path/to/scratch node desktop/test/cold-reopen-ui.mjs
// The actual app window, native close path and persistent Chromium profile are used twice.
// All project/media creation and edits go through visible UI or the normal file input, not manager methods.
// The bridge is used to read back exact IDs/ticks and app state, and to trigger the test window's native close.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { deflateSync } from "node:zlib";

assert(process.platform === "darwin", "This test requires the native Mac application.");
const bundle = process.env.STUDIO_APP_BUNDLE;
assert(bundle && fs.existsSync(path.join(bundle, "Contents", "MacOS", "Gaziyav")), "Set STUDIO_APP_BUNDLE to a candidate Mac bundle.");
assert(process.env.STUDIO_COLD_RESULTS, "Set STUDIO_COLD_RESULTS to a dedicated writable scratch directory.");
const base = path.resolve(process.env.STUDIO_COLD_RESULTS);
fs.mkdirSync(base, { recursive: true });
const run = fs.mkdtempSync(path.join(base, "cold-reopen-"));
const folder = path.join(run, "profile");
const out = path.join(run, "evidence");
fs.mkdirSync(folder);
fs.mkdirSync(out);
fs.mkdirSync(path.join(run, "appdata"));
console.log("ISOLATED RUN", run);
process.env.STUDIO_TEST_DIR = folder;
process.env.STUDIO_TEST_OUT = out;
process.env.STUDIO_APPDATA = path.join(run, "appdata");
// Never launch with the real profile or copy the user's models/credentials.
delete process.env.STUDIO_REAL_USERDATA;
delete process.env.STUDIO_TEST_MODELS;
delete process.env.STUDIO_TEST_STAY;
delete process.env.STUDIO_EXTRA_ARGS;

async function localPort(requested = 0) {
	return await new Promise((resolve, reject) => {
		const server = net.createServer();
		server.once("error", reject);
		server.listen(requested, "127.0.0.1", () => {
			const port = server.address().port;
			server.close(() => resolve(port));
		});
	});
}
const assignedOrigin = Number(process.env.STUDIO_COLD_PORT || 0);
const assignedDebug = Number(process.env.STUDIO_COLD_DEBUG_PORT || 0);
assert(Number.isInteger(assignedOrigin) && assignedOrigin >= 0 && assignedOrigin <= 65535);
assert(Number.isInteger(assignedDebug) && assignedDebug >= 0 && assignedDebug <= 65535);
assert(!assignedOrigin || !assignedDebug || assignedOrigin !== assignedDebug, "Ports must differ");
const originPort = await localPort(assignedOrigin);
let debugPort;
do { debugPort = await localPort(assignedDebug); } while (debugPort === originPort && !assignedDebug);
assert(debugPort !== originPort, "Ports must differ");
process.env.STUDIO_PORT = String(originPort);
process.env.STUDIO_DEBUG_PORT = String(debugPort);
const L = await import("./editor4-lib.mjs");
const checks = [];
const evidence = {};
const write = () => fs.writeFileSync(path.join(out, "cold-reopen.json"), JSON.stringify({ checks, evidence }, null, 2));
const check = (label, condition, detail) => {
	checks.push({ label, passed: Boolean(condition), detail });
	write();
	console.log(condition ? "PASS" : "FAIL", label, JSON.stringify(detail));
	assert(condition, label);
};
function png(name, rgb) {
	const width = 320, height = 180;
	const raw = Buffer.alloc(height * (width * 3 + 1));
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
		const i = y * (width * 3 + 1) + 1 + x * 3;
		for (let c = 0; c < 3; c++) raw[i+c] = (x > 120 && x < 200 && y > 50 && y < 130) ? 40 : rgb[c];
	}
	const chunk = (kind, data) => {
		const type = Buffer.from(kind), bytes = Buffer.concat([type, data]);
		let crc = -1;
		for (const b of bytes) {
			crc ^= b;
			for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
		const result = Buffer.alloc(bytes.length + 8);
		result.writeUInt32BE(data.length); bytes.copy(result, 4);
		result.writeUInt32BE((~crc) >>> 0, result.length - 4);
		return result;
	};
	const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
	const file = path.join(run, name);
	fs.writeFileSync(file, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
	return file;
}
const sources = [png("amber_card.png", [233, 162, 51]), png("teal_card.png", [29, 180, 166])];
const ed = L.ED;
const getProject = (p) => p.eval(`(() => {
	const e = ${ed}, s = e.scenes.getActiveScene(), t = s.tracks;
	return {
		id: e.project.getActive().metadata.id, scene: s.id,
		assets: e.media.getAssets().map(a => ({id:a.id, name:a.name, type:a.type})).sort((a,b)=>a.id.localeCompare(b.id)),
		clips: [t.main,...t.overlay,...t.audio].flatMap(tr => tr.elements.map(c => ({
			id:c.id, track:tr.id, type:c.type, mediaId:c.mediaId, name:c.name,
			start:c.startTime,duration:c.duration,trimStart:c.trimStart,trimEnd:c.trimEnd
		}))).sort((a,b)=>a.start-b.start || a.id.localeCompare(b.id))
	};
})()`);
const onOurApp = async p => check("isolated local application", await p.eval(`location.origin === ${JSON.stringify("http://127.0.0.1:" + originPort)}`));
const shot = async (p, name) => p.screenshot(path.join(out, name));
const eq = (a,b) => JSON.stringify(a) === JSON.stringify(b);

async function closeNormally(p) {
	const child = p.child, pid = child.pid;
	const exited = new Promise((resolve,reject) => {
		if(child.exitCode !== null || child.signalCode !== null) { reject(Error("Application already exited before native close")); return; }
		const timer = setTimeout(() => reject(Error("Native close did not finish within 25s")), 25000);
		child.once("exit", (code,signal) => { clearTimeout(timer); resolve({code,signal,pid}); });
	});
	// Electron's own test-only handler performs BrowserWindow.close(), including the app's durability guard.
	await Promise.race([p.eval("void window.studioApp.testMenu('close-window-now'); true").catch(() => {}), L.sleep(2000)]);
	const result = await exited;
	check("native close exited cleanly (no kill)", result.code === 0 && result.signal === null, result);
	await p.close();
	return pid;
}
async function ensurePlaced(p) {
	// Import may auto-place in the stock profile. If it doesn't, double-click the actual tile.
	for (const asset of (await getProject(p)).assets) {
		if ((await getProject(p)).clips.some(clip => clip.mediaId === asset.id)) continue;
		const selector = `[data-media-tile="${asset.id}"] [data-asset-tile]`;
		await p.waitFor(`!!document.querySelector(${JSON.stringify(selector)})`);
		const box = await L.boxOf(p, selector);
		assert(box, "Visible media tile is required");
		await p.mouse(box.x, box.y, {clickCount:1});
		await p.mouse(box.x, box.y, {clickCount:2});
		await p.waitFor(`[...${ed}.scenes.getActiveScene().tracks.main.elements,...${ed}.scenes.getActiveScene().tracks.overlay.flatMap(t=>t.elements)].some(c => c.mediaId === ${JSON.stringify(asset.id)})`, {label:"media tile actually placed clip"});
	}
}
async function visibleClipPoint(p, id) {
	return p.eval(`(() => {
		const root = document.querySelector('[data-timeline-element-id="' + ${JSON.stringify(id)} + '"]');
		const el = root?.querySelector('[data-clip-box]') || root;
		if (!el) return null;
		el.scrollIntoView({block:'nearest',inline:'nearest'});
		const r = el.getBoundingClientRect();
		const x = r.x + r.width * 0.48, y = r.y + r.height * 0.55;
		const hit = document.elementFromPoint(x,y)?.closest('[data-timeline-element-id]');
		return r.width > 24 && hit?.getAttribute('data-timeline-element-id') === ${JSON.stringify(id)} ? {x,y} : null;
	})()`);
}
let p;
try {
	p = await L.start({fresh:false});
	await onOurApp(p);
	await L.newProject(p);
	await L.importFiles(p, sources, {keepPlaced:true});
	await ensurePlaced(p);
	await p.waitFor(`document.querySelectorAll('[data-timeline-element-id]').length >= 2`);
	const before = evidence.before = await getProject(p);
	check("two named synthetic media files on real timeline", sources.every(f=>before.assets.some(a=>a.name===path.basename(f))) && before.clips.length>=2, before.clips);
	await shot(p, "01-before-edit.png");
	// Focus Timeline first; shortcuts should not accidentally go to Media or a text field.
	const selectedPoint = await visibleClipPoint(p, before.clips[0].id);
	assert(selectedPoint, "First imported clip is visible");
	await p.mouse(selectedPoint.x, selectedPoint.y);
	// Use ordinary blade tool and a real pointer hit inside the first clip.
	await p.key("b", {code:"KeyB"});
	await p.waitFor("!!document.querySelector('[data-timeline-tool=split]')", {label:"blade tool activated"});
	const point = await visibleClipPoint(p, before.clips[0].id);
	assert(point, "Target clip must be genuinely visible and hittable");
	await p.mouse(point.x, point.y);
	await p.waitFor(`[...${ed}.scenes.getActiveScene().tracks.main.elements,...${ed}.scenes.getActiveScene().tracks.overlay.flatMap(t=>t.elements),...${ed}.scenes.getActiveScene().tracks.audio.flatMap(t=>t.elements)].length === ${before.clips.length + 1}`, {label:"real split"});
	await p.key("a", {code:"KeyA"});
	const changed = evidence.edited = await getProject(p);
	check("visible edit changed IDs/positions without changing the named sources", changed.clips.length === before.clips.length+1 && !eq(changed.clips,before.clips) && eq(changed.assets,before.assets), changed.clips);
	await p.key("z", {code:"KeyZ",modifiers:4});
	check("actual Cmd+Z restores original timeline", eq(await getProject(p),before));
	await p.key("z", {code:"KeyZ",modifiers:12});
	check("actual Shift+Cmd+Z restores edited timeline", eq(await getProject(p),changed));
	await p.key("s", {code:"KeyS",modifiers:4});
	const saved = await p.waitFor(`!![...document.querySelectorAll('[data-sonner-toast]')].find(e=>/^(Saved|Сохранено)$/i.test((e.querySelector('[data-title]')?.textContent||e.textContent||'').trim())) && !${ed}.save.getIsDirty() && !${ed}.save.hasViewPending()`, {label:"Save success receipt and clean project",timeout:30000});
	check("explicit Save acknowledged", saved);
	await shot(p, "02-saved.png");
	evidence.firstHealth = await L.health(p);
	evidence.firstPid = await closeNormally(p);
	p = undefined;
	// Crucial: same profile and same HTTP origin, fresh process, no state reseeding.
	p = await L.start({fresh:false});
	await onOurApp(p);
	check("different native process", p.child.pid !== evidence.firstPid, {before:evidence.firstPid,after:p.child.pid});
	const card = `[data-project-card="${before.id}"]`;
	const cardBox = await L.boxOf(p, card); assert(cardBox, "Saved project must appear in library");
	await p.mouse(cardBox.x, cardBox.y);
	await p.waitFor(`location.pathname.startsWith('/editor/') && window.__studioBridge?.editor()?.project?.getActiveOrNull()?.metadata.id === ${JSON.stringify(before.id)}`, {label:"open same project from actual Projects page"});
	await p.waitFor(`${ed}.media.getAssets().length >= ${changed.assets.length} && !!document.querySelector('[data-timeline-element-id]')`, {label:"persisted assets and timeline mounted",timeout:30000});
	const reopened = evidence.reopened = await getProject(p);
	check("cold reopen matches exact saved clip IDs, names, ticks, trims, tracks and media", eq(reopened,changed), reopened);
	check("history is fresh after process restart", await p.eval(`!${ed}.command.canUndo() && !${ed}.command.canRedo()`));
	await shot(p, "03-cold-reopened.png");
	evidence.secondHealth = await L.health(p);
	check("no renderer/JS/panel crash observed", [evidence.firstHealth,evidence.secondHealth].every(e=>!e.crash&&!e.evalError&&e.errors.length===0&&e.rejections.length===0&&e.panels.length===0), {first:evidence.firstHealth,second:evidence.secondHealth});
	await closeNormally(p); p = undefined;
} catch (error) {
	evidence.error = String(error?.stack ?? error);
	if (p) {
		await shot(p, "failure.png").catch(()=>{});
		evidence.failureHealth = await L.health(p).catch(()=>null);
	}
	write();
	console.error(error);
	process.exitCode = 1;
} finally {
	if (p) await p.close().catch(()=>{});
	write();
	L.endApps();
	console.log("EVIDENCE", out);
}
