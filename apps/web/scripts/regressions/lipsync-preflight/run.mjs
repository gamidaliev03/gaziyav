#!/usr/bin/env bun
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dir, "../../../../..");
const hostPath = path.join(
	root,
	"docs/quality/2026-12-review/evidence/dept02/qa-tools-browser.mjs",
);
let host = fs.readFileSync(hostPath, "utf8");
const stop = host.indexOf("const results = {");
assert.ok(stop > 0, "Dept02 host initialization boundary must exist");
host = host.slice(0, stop);
function replaceOnce(from, to) {
	assert.equal(
		host.split(from).length - 1,
		1,
		"Expected one host extension boundary: " + from,
	);
	host = host.replace(from, to);
}
replaceOnce(
	"const chromePath = findChrome();",
	'const { findChromeExecutable } = await import(path.join(WEB_ROOT, "src/components/ui/__tests__/_browser-harness.ts"));\nconst chromePath = findChromeExecutable();',
);
replaceOnce(
	"(window as any).__ready = true;",
	fs.readFileSync(path.join(import.meta.dir, "fixture-extra.txt"), "utf8") +
		"\n(window as any).__ready = true;",
);
replaceOnce(
	"if (apiBehavior.preflightDisconnectedRu) {",
	"if (apiBehavior.preflightError) return Response.json({ error: apiBehavior.preflightError }, { status: 503 });\n\t\t\tif (apiBehavior.preflightDisconnectedRu) {",
);
replaceOnce(
	"const p = url.pathname;",
	'const p = url.pathname;\n\t\tif (request.method === "POST" && /\\/jobs(?:\\/|$)/.test(p)) { apiLog.push({ endpoint: p, method: request.method, rejectedJobPost: true }); return Response.json({ error: "Job submissions are disabled in this local UI probe" }, { status: 403 }); }',
);
replaceOnce(
	"setup(b) {",
	`setup(b) {
  if (process.env.GAZIYAV_PREFLIGHT_BASELINE === "1") {
    b.onLoad({ filter: /[/]studio[/]components[/]lipsync-view[.]tsx$/ }, (args) => ({
      contents: execFileSync("git", ["show", (process.env.GAZIYAV_PREFLIGHT_BASE_REVISION || "b637cb9774fb036fb79e0f6da2ec1dcb9af77248") + ":apps/web/src/studio/components/lipsync-view.tsx"], { cwd: REPO_ROOT, encoding: "utf8" }),
      loader: "tsx", resolveDir: path.dirname(args.path),
    }));
  }
`,
);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-preflight-probe-"));
const entry = path.join(temp, "probe.mjs");
fs.writeFileSync(
	entry,
	host + fs.readFileSync(path.join(import.meta.dir, "cases.mjs"), "utf8"),
);
process.env.GAZIYAV_REPO_ROOT = root;
try {
	await import(entry);
} finally {
	fs.rmSync(temp, { recursive: true, force: true });
}
