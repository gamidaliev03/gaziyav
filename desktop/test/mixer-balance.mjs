import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as L from "./editor4-lib.mjs";

// Run with a Mac app bundle, an isolated STUDIO_TEST_DIR, and fresh debug and server ports.
const out = L.OUT;
const hapticLog = process.env.STUDIO_HAPTIC_LOG || path.join(out, "haptic.log");
process.env.STUDIO_HAPTIC_LOG = hapticLog;
const p = await L.start();
const sample = path.join(out, "mixer-test-tone.wav");

function writeTone(target) {
	const sampleRate = 16000;
	const samples = sampleRate * 2;
	const wave = Buffer.alloc(44 + samples * 2);
	wave.write("RIFF", 0);
	wave.writeUInt32LE(wave.length - 8, 4);
	wave.write("WAVEfmt ", 8);
	wave.writeUInt32LE(16, 16);
	wave.writeUInt16LE(1, 20);
	wave.writeUInt16LE(1, 22);
	wave.writeUInt32LE(sampleRate, 24);
	wave.writeUInt32LE(sampleRate * 2, 28);
	wave.writeUInt16LE(2, 32);
	wave.writeUInt16LE(16, 34);
	wave.write("data", 36);
	wave.writeUInt32LE(samples * 2, 40);
	for (let i = 0; i < samples; i++) wave.writeInt16LE(Math.round(8000 * Math.sin(i * 440 * 2 * Math.PI / sampleRate)), 44 + i * 2);
	fs.writeFileSync(target, wave);
}
const tracks = `${L.ED}.scenes.getActiveScene().tracks`;
const actual = () => p.eval(`({ pan: ${tracks}.audio[0]?.mix?.pan ?? 0, undo: ${L.ED}.command.depth(), open: !!document.querySelector('[data-console]') })`);
const read = id => p.eval(`(() => {
	const knob = document.querySelector('[data-console-knob=${JSON.stringify(id)}]');
	return { value: Number(knob.getAttribute('aria-valuenow')), spoken: knob.getAttribute('aria-valuetext'), visible: document.querySelector('[data-console-knob-value=${JSON.stringify(id)}]').textContent.trim() };
})()`);
const haptics = () => {
	return fs.existsSync(hapticLog) ? fs.readFileSync(hapticLog, "utf8").split("\n").filter(line => /\blimit\b/.test(line)).length : 0;
};
const input = (type, x, y) => p.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
const click = async selector => {
	const box = await L.boxOf(p, selector);
	assert(box, selector);
	await p.mouse(box.x, box.y);
};
const open = async () => {
	await click('[data-toolbar-button="mixer"]');
	await p.waitFor(`!!document.querySelector('[data-console] [data-console-strip]')`, { label: "mixer console" });
};
const check = (title, condition, detail) => {
	console.log(condition ? "PASS" : "FAIL", title, JSON.stringify(detail));
	if (!condition) process.exitCode = 1;
};

try {
	await L.newProject(p);
	writeTone(sample);
	await L.importFiles(p, [sample], { keepPlaced: false });
	await p.eval(`(() => { const bridge = window.__studioBridge; bridge.placeOnTimeline(${L.ED}, ${L.ED}.media.getAssets()[0], 0); })()`);
	await open();
	const track = await p.eval(`${tracks}.audio[0].id`);
	const id = `pan-${track}`;
	const selector = `[data-console-knob=${JSON.stringify(id)}]`;
	const box = await L.boxOf(p, selector);
	assert(box);
	const editorStart = await actual();
	await input("mousePressed", box.x, box.y);
	await input("mouseMoved", box.x, box.y - 48);
	await L.sleep(150);
	const live = await read(id);
	const during = await actual();
	check("live track balance label and accessible value", live.value === 60 && live.spoken === "R 60" && live.visible === "R 60", live);
	check("drag previews without saving or adding history", during.pan === 0 && during.undo === editorStart.undo, during);
	await p.screenshot(path.join(out, "balance-live.png"));
	await input("mouseReleased", box.x, box.y - 48);
	await L.sleep(160);
	const after = await actual();
	check("release adds one undoable balance edit", after.pan === 60 && after.undo === editorStart.undo + 1, after);
	await p.mouse(box.x, box.y, { clickCount: 1 });
	await p.mouse(box.x, box.y, { clickCount: 2 });
	await L.sleep(150);
	const reset = await actual();
	check("double-click resets balance with one command", reset.pan === 0 && reset.undo === after.undo + 1, reset);
	await p.key("z", { code: "KeyZ", modifiers: 4 });
	await L.sleep(150);
	check("undo restores the previous pan", (await actual()).pan === 60, await actual());

	const taps = haptics();
	await input("mousePressed", box.x, box.y);
	await input("mouseMoved", box.x, box.y + 46);
	await L.sleep(130);
	const centered = await read(id);
	await input("mouseMoved", box.x, box.y + 45);
	await L.sleep(140);
	check("approaching the center snaps and requests one trackpad tap", centered.value === 0 && (await read(id)).value === 0 && haptics() === taps + 1, { centered, taps: haptics() - taps });
	await p.key("Escape", { code: "Escape" });
	await input("mouseReleased", box.x, box.y + 45);
	await L.sleep(200);
	const escaped = await actual();
	const previews = await p.eval(`${L.ED}.audio.stripPreviews?.size ?? -1`);
	check("closing during a drag discards the audition without an undo step", !escaped.open && escaped.pan === 60 && escaped.undo === after.undo && previews === 0, { ...escaped, previews });
	await open();
	check("reopened mixer displays the stored balance", (await read(id)).visible === "R 60", await read(id));
	const restored = await actual();
	const reopenedBox = await L.boxOf(p, selector);
	assert(reopenedBox);
	await input("mousePressed", reopenedBox.x, reopenedBox.y);
	await input("mouseMoved", reopenedBox.x, reopenedBox.y - 16);
	await input("mouseMoved", reopenedBox.x, reopenedBox.y);
	await input("mouseReleased", reopenedBox.x, reopenedBox.y);
	await L.sleep(130);
	check("returning to the initial position leaves no edit and no audition", (await actual()).undo === restored.undo && (await actual()).pan === 60 && await p.eval(`${L.ED}.audio.stripPreviews?.size`) === 0, await actual());
} finally {
	await p.close();
	fs.rmSync(sample, { force: true });
}
