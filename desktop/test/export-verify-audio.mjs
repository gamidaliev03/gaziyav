// STUDIO_APP_BUNDLE=… STUDIO_TEST_DIR=… STUDIO_DEBUG_PORT=… STUDIO_PORT=… node test/export-verify-audio.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { APP } from "./cdp.mjs";
import * as L from "./editor4-lib.mjs";

const bin = path.resolve(APP, "../../..", "Contents/Resources/bin");
const ffmpeg = path.join(bin, "ffmpeg");
const ffprobe = path.join(bin, "ffprobe");
const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
const p = await L.start();

try {
	for (const { tone, legacy } of [{ tone: false, legacy: false }, { tone: false, legacy: true }, { tone: true, legacy: false }]) {
		const media = path.join(L.OUT, `${tone ? "with-sound" : legacy ? "legacy-silent" : "silent"}.mp4`);
		execFileSync(ffmpeg, [
			"-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=2",
			...(tone ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"] : []),
			"-c:v", "libx264", "-pix_fmt", "yuv420p", ...(tone ? ["-c:a", "aac", "-shortest"] : []), media,
		]);
		await L.newProject(p);
		await L.importFiles(p, [media]);
		const assetAudio = await p.eval(`(() => {
			const bridge = window.__studioBridge;
			const editor = bridge.editor();
			const asset = editor.media.getAssets().find(item => item.name === ${JSON.stringify(path.basename(media))});
			const audio = asset.hasAudio;
			if (${legacy}) delete asset.hasAudio;
			bridge.placeOnTimeline(editor, asset, 0);
			return audio;
		})()`);
		assert.equal(assetAudio, tone);
		await p.eval(`(() => {
			window.__audioVerification = null;
			const fetchOriginal = window.fetch.bind(window);
			window.fetch = (input, init) => {
				if (String(input).endsWith('/api/export/verify')) {
					window.__audioVerification = JSON.parse(init.body);
					window.fetch = fetchOriginal;
				}
				return fetchOriginal(input, init);
			};
		})()`);
		await p.click("[data-testid=export-button]");
		await p.waitFor(`!!${q('[data-testid=export-start]')}`, { label: "export settings" });
		await p.click("[data-testid=export-start]");
		await p.waitFor(`!!${q('[data-export-done=saved]')}`, { label: `saved ${tone ? "sound" : "silent"} export`, timeout: 90000 });
		const verified = await p.eval("window.__audioVerification");
		assert.equal(verified.expect.audio, tone);
		assert.equal(verified.expect.video, true);
		assert.ok(fs.existsSync(verified.file));
		const streams = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type", "-of", "json", verified.file])).streams;
		const audioStream = streams.some(stream => stream.codec_type === "audio");
		if (!legacy) assert.equal(audioStream, tone);
		assert.ok(streams.some(stream => stream.codec_type === "video"));
		if (legacy && audioStream) {
			const pcm = execFileSync(ffmpeg, ["-v", "error", "-i", verified.file, "-map", "0:a:0", "-f", "s16le", "pipe:1"]);
			for (let i = 0; i < pcm.length; i += 2) assert.ok(Math.abs(pcm.readInt16LE(i)) <= 1, "legacy silent media must remain silent");
		}
		if (!audioStream) {
			const problem = await p.eval(`fetch('/api/export/verify', {
				method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Studio': '1' },
				body: JSON.stringify({ ...window.__audioVerification, expect: { ...window.__audioVerification.expect, audio: true } }),
			}).then(response => response.json())`);
			assert.equal(problem.ok, false);
			assert.ok(problem.problems.some(issue => /no sound/.test(issue.text)));
		}
		await p.screenshot(path.join(L.OUT, `${path.basename(media, '.mp4')}-verified.png`));
		console.log(`PASS ${path.basename(media)}: saved; expectedAudio=${tone}; audio stream=${audioStream}${!audioStream ? "; the verifier still detects a missing required stream" : ""}`);
	}
} finally {
	await p.close().catch(() => {});
	L.endApps();
}
