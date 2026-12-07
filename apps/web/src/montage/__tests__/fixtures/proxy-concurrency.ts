import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { startLayerProxy } from "../../server/render";
import type { MontageInput } from "../../types";
import { getFile } from "@/studio/server/files";
import { cancelJob } from "@/studio/server/jobs";

const root = process.env.STUDIO_DATA_DIR!;
const file = (name: string) => path.join(root, name);
const mark = (name: string) => fs.writeFileSync(file(name), "");
const input: MontageInput = {
	fps: 30,
	width: 64,
	height: 64,
	words: [],
	origin: "",
	items: [{ id: "clip", kind: "Title", from: 0, dur: 1, props: {} }],
	durationInFrames: 30,
};
mark("index.html");
mark("bundle.js");
// Seed precisely the ProRes intermediate that the actual render job reuses.
const stamp = fs.statSync(file("bundle.js")).mtimeMs;
const hash = crypto.createHash("sha1").update(JSON.stringify({ input, stamp })).digest("hex").slice(0, 20);
fs.mkdirSync(file("montage-cache"));
const overlay = file(`montage-cache/${hash}.mov`);
fs.writeFileSync(overlay, "synthetic overlay");
fs.writeFileSync(file("ffmpeg"), `#!/bin/sh
for dest; do :; done
printf '%s\\n' "$dest" >> "$STUDIO_DATA_DIR/encodes"
printf 'partial' > "$dest"
while [ ! -f "$STUDIO_DATA_DIR/finish" ]; do /bin/sleep .02; done
[ ! -f "$STUDIO_DATA_DIR/fail" ] || exit 1
printf 'complete proxy' > "$dest"
`, { mode: 0o755 });

function encodes(): string[] {
	const log = file("encodes");
	return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];
}

async function until(description: string, condition: () => boolean) {
	const deadline = Date.now() + 3500;
	while (!condition() && Date.now() < deadline) await Bun.sleep(10);
	assert.ok(condition(), description);
}

const start = () => startLayerProxy({ input });
async function overlapping() {
	const first = start();
	const second = start();
	// Both public jobs have entered convert while the encoder is blocked.
	await until("both jobs in convert", () => [first, second].every(job =>
		job.stages.find(stage => stage.id === "convert")?.status === "running"
	) && encodes().length > 0);
	return [first, second] as const;
}

switch (process.argv[2]) {
	case "overlapping requests share one encoder and return independent files": {
		const pair = await overlapping();
		mark("finish");
		await until("both jobs finished", () => pair.every(job => job.status !== "running"));
		assert.deepEqual(pair.map(job => job.status), ["done", "done"]);
		assert.equal(encodes().length, 1);
		const files = pair.map(job => getFile((job.result as { fileId: string }).fileId));
		assert.notEqual(files[0].id, files[1].id);
		for (const { path: filename } of files) assert.equal(fs.readFileSync(filename, "utf8"), "complete proxy");
		break;
	}
	case "cancelling one request leaves the shared encoder running": {
		const [cancelled, kept] = await overlapping();
		cancelJob(cancelled.id);
		await until("first caller cancelled", () => cancelled.status === "cancelled");
		assert.equal(kept.status, "running");
		mark("finish");
		await until("remaining request received the clip", () => kept.status === "done");
		assert.equal(encodes().length, 1);
		break;
	}
	case "failed and cancelled encodes remove partial files and permit retry": {
		const failed = start();
		await until("first encoder started", () => encodes().length === 1);
		mark("fail");
		mark("finish");
		await until("encoder failure reported", () => failed.status === "failed");
		assert.ok(!fs.existsSync(encodes()[0]));
		assert.ok(fs.existsSync(overlay));
		fs.unlinkSync(file("fail"));
		fs.unlinkSync(file("finish"));

		const last = start();
		await until("second encoder started", () => encodes().length === 2);
		cancelJob(last.id);
		await until("last caller cancelled", () => last.status === "cancelled");

		const retry = start();
		await until("retry started", () => encodes().length === 3);
		mark("finish");
		await until("retry succeeded", () => retry.status === "done");
		assert.ok(encodes().every(name => !fs.existsSync(name)));
		break;
	}
	default:
		throw new Error("Unknown proxy test scenario");
}
