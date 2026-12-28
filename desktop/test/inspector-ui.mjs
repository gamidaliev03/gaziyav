// Native Inspector acceptance on macOS. This launches a COPIED candidate bundle, never the installed app.
// STUDIO_APP_BUNDLE=/path/to/candidate/Gaziyav.app STUDIO_INSPECTOR_RESULTS=/path/to/scratch node desktop/test/inspector-ui.mjs
// All edits use real UI input. The bridge only reads exact editor state and history for the assertions.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { deflateSync } from "node:zlib";

assert(process.platform === "darwin", "This test requires the native macOS bundle.");
assert(process.env.STUDIO_APP_BUNDLE, "Set STUDIO_APP_BUNDLE to an isolated copy of the candidate.");
const bundle = fs.realpathSync(process.env.STUDIO_APP_BUNDLE);
assert(fs.existsSync(path.join(bundle, "Contents", "MacOS", "Gaziyav")), "Candidate executable not found.");
for (const installed of ["/Applications", path.join(os.homedir(), "Applications")]) {
	assert(!bundle.startsWith(installed + path.sep), "Do not launch an installed application from this test.");
}
process.env.STUDIO_APP_BUNDLE = bundle;
assert(process.env.STUDIO_INSPECTOR_RESULTS, "Set STUDIO_INSPECTOR_RESULTS to a dedicated writable scratch directory.");
const base = path.resolve(process.env.STUDIO_INSPECTOR_RESULTS);
fs.mkdirSync(base, { recursive: true });
const run = fs.mkdtempSync(path.join(base, "inspector-ui-"));
const out = path.join(run, "evidence");
process.env.STUDIO_TEST_DIR = path.join(run, "profile");
process.env.STUDIO_TEST_OUT = out;
process.env.STUDIO_APPDATA = path.join(run, "appdata");
for (const dir of [process.env.STUDIO_TEST_DIR, out, process.env.STUDIO_APPDATA]) fs.mkdirSync(dir);
for (const key of ["STUDIO_REAL_USERDATA", "STUDIO_TEST_MODELS", "STUDIO_TEST_STAY", "STUDIO_EXTRA_ARGS"]) delete process.env[key];

// Explicit coordinator ports are accepted; otherwise allocate fresh loopback ports. Refuse a busy port,
// rather than connecting the CDP harness to an unrelated running application.
async function localPort(requested) {
	const port = requested ? Number(requested) : 0;
	assert(Number.isInteger(port) && port >= 0 && port <= 65535, "Invalid loopback port");
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			const actual = server.address().port;
			server.close(() => resolve(actual));
		});
	});
}
const originPort = await localPort(process.env.STUDIO_PORT);
let debugPort = await localPort(process.env.STUDIO_DEBUG_PORT);
if (process.env.STUDIO_DEBUG_PORT) assert(debugPort !== originPort, "CDP and app server ports must differ.");
else while (debugPort === originPort) debugPort = await localPort();
process.env.STUDIO_PORT = String(originPort);
process.env.STUDIO_DEBUG_PORT = String(debugPort);

const L=await import("./editor4-lib.mjs");
const ed=L.ED;
const checks=[];
const record=(name, condition, detail={})=>{
 checks.push({name, passed:Boolean(condition), detail});
 fs.writeFileSync(path.join(out,"inspector-native.json"),JSON.stringify(checks,null,2));
 console.log(condition?"PASS":"FAIL",name,JSON.stringify(detail));
 assert(condition,name);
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

const files=[png("amber-inspector.png",[233,162,51]),png("teal-inspector.png",[29,180,166])];
const state=(p)=>p.eval(`(() => {const e=${ed}, t=e.scenes.getActiveScene().tracks;
 return {assets:e.media.getAssets().map(a=>({id:a.id,name:a.name})),
 clips:[t.main,...t.overlay].flatMap(tr=>tr.elements.map(c=>({id:c.id,media:c.mediaId,opacity:c.params.opacity??1}))),
 selected:e.selection.getSelectedElements().map(c=>c.elementId),
 history:e.command.depth(),preview:e.timeline.isPreviewActive()};
})()`);
const shot=(p,name)=>p.screenshot(path.join(out,name));
const click=async(p,s)=>{const b=await L.boxOf(p,s); assert(b,"Visible control: "+s); await p.mouse(b.x,b.y);};
const clipSelector=id=>`[data-timeline-element-id="${id}"] [data-clip-box]`;
const row='[data-inspector-row="opacity"]';
const field=row+" input";
const reset=row+' button[aria-label="Reset to default"],'+row+' button[aria-label="Сбросить по умолчанию"]';
let p;
try {
 p=await L.start({fresh:false});
 record("actual isolated local app", await p.eval(`location.origin==="http://127.0.0.1:${process.env.STUDIO_PORT}"`));
 await L.newProject(p); await L.importFiles(p,files,{keepPlaced:true});
 for(const asset of (await state(p)).assets){
  if((await state(p)).clips.some(c=>c.media===asset.id)) continue;
  const tile=`[data-media-tile="${asset.id}"] [data-asset-tile]`;
  const box=await L.boxOf(p,tile);
  assert(box,"Media tile required");
  await p.mouse(box.x,box.y,{clickCount:1}); await p.mouse(box.x,box.y,{clickCount:2});
  await p.waitFor(`[...${ed}.scenes.getActiveScene().tracks.main.elements,...${ed}.scenes.getActiveScene().tracks.overlay.flatMap(t=>t.elements)].some(c=>c.mediaId===${JSON.stringify(asset.id)})`,{label:"visible media insertion"});
 }
 const before=await state(p);
 const a=before.clips.find(c=>c.media===before.assets.find(a=>a.name==="amber-inspector.png")?.id);
 const b=before.clips.find(c=>c.media===before.assets.find(a=>a.name==="teal-inspector.png")?.id);
 record("two separate imported synthetic cards on timeline",!!a&&!!b&&a.id!==b.id,before.clips);
 await click(p,clipSelector(b.id));
 await p.waitFor(`!!document.querySelector('[data-inspector-element="${b.id}"]') && ${ed}.selection.getSelectedElements().some(s=>s.elementId===${JSON.stringify(b.id)})`,{label:"inspector follows selected teal clip"});
 const fold='[data-inspector-section="opacity@basic"] [data-inspector-group="opacity"] button[aria-expanded="false"]';
 if(await L.boxOf(p,fold)) await click(p,fold);
 await p.waitFor(`[...document.querySelectorAll(${JSON.stringify(field)})].some(n=>n.getBoundingClientRect().width>0)`,{label:"visible numeric opacity"});
 await click(p,field);
 await p.key("a",{code:"KeyA",modifiers:4});
 await p.type("40");
 await p.waitFor(`${ed}.timeline.isPreviewActive()`,{label:"intermediate 40% preview"});
 await p.type("+");
 await p.key("Enter",{code:"Enter"});
 await p.waitFor(`!${ed}.timeline.isPreviewActive()`,{label:"invalid expression closes without a commit"});
 const rejected=await state(p);
 record("unfinished 40+ restores 100% and makes no Undo step",rejected.clips.find(c=>c.id===b.id).opacity===1&&rejected.history===before.history,rejected);
 await click(p,field);
 await p.key("a",{code:"KeyA",modifiers:4});
 await p.type("10+15");
 const draft=await state(p);
 record("actual input has live preview, no committed opacity yet",draft.preview&&draft.clips.find(c=>c.id===b.id).opacity===1,draft);
 await p.key("Enter",{code:"Enter"});
 await p.waitFor(`!${ed}.timeline.isPreviewActive()`,{label:"opacity edit committed"});
 const edited=await state(p);
 record("expression 10+15 saved 25% for teal, amber unchanged; one Undo",edited.clips.find(c=>c.id===b.id).opacity===0.25&&edited.clips.find(c=>c.id===a.id).opacity===1&&edited.history===before.history+1,edited);
 await shot(p,"01-numeric-expression.png");
 await click(p,clipSelector(a.id));
 await p.key("a",{code:"KeyA",modifiers:4});
 await p.waitFor(`${ed}.selection.getSelectedElements().some(s=>s.elementId===${JSON.stringify(a.id)})&&${ed}.selection.getSelectedElements().some(s=>s.elementId===${JSON.stringify(b.id)})`,{label:"normal Timeline select all has both cards"});
 await p.waitFor(`!!document.querySelector('[data-inspector-tab="multi"]')`,{label:"multi inspector"});
 await shot(p,"02-mixed-opacity.png");
 const mixedBefore=await state(p);
 await click(p,reset);
 await p.waitFor(`[...${ed}.scenes.getActiveScene().tracks.main.elements,...${ed}.scenes.getActiveScene().tracks.overlay.flatMap(t=>t.elements)].filter(c=>[${JSON.stringify(a.id)},${JSON.stringify(b.id)}].includes(c.id)).every(c=>(c.params.opacity??1)===1)`,{label:"both clip opacities actually reset"});
 const resetState=await state(p);
 record("real reset click sets both clips to 100%, one Undo",resetState.clips.filter(c=>[a.id,b.id].includes(c.id)).every(c=>c.opacity===1)&&resetState.history===mixedBefore.history+1,resetState);
 await shot(p,"03-two-clips-reset.png");
 await p.key("z",{code:"KeyZ",modifiers:4});
 const undone=await state(p);
 record("native Cmd+Z restores amber 100% and teal 25%",undone.clips.find(c=>c.id===a.id).opacity===1&&undone.clips.find(c=>c.id===b.id).opacity===0.25&&undone.history===mixedBefore.history,undone);
 await shot(p,"04-mixed-undo.png");
 const h=await L.health(p);
 record("no renderer, JS or panel crash observed", !h.crash&&!h.evalError&&h.errors.length===0&&h.rejections.length===0&&h.panels.length===0,h);
} catch(error) {
 if(p) await shot(p,"failure.png").catch(()=>{});
 console.error(error); process.exitCode=1;
} finally {
 if(p) await p.close().catch(()=>{});
 L.endApps();
 console.log("EVIDENCE",out);
}
