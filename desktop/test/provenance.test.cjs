const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const MAIN_PATH = path.join(__dirname, "..", "main.js");
const BUILD_PATH = path.join(__dirname, "..", "build.sh");
const mainSource = fs.readFileSync(MAIN_PATH, "utf8");
const buildSource = fs.readFileSync(BUILD_PATH, "utf8");

function loadHelperFunctions() {
	const start = mainSource.indexOf("function classifyHelperFailure(");
	const end = mainSource.indexOf("function notifyHelperValidationFailures(");
	assert.ok(start > 0 && end > start, "Expected helper validation functions in desktop/main.js");
	const snippet = `${mainSource.slice(start, end)}\n({ classifyHelperFailure, formatHelperValidationNotice })`;
	return vm.runInNewContext(snippet, {});
}

test("QA-06: desktop/main.js has valid syntax and never strips com.apple.quarantine or runs xattr", () => {
	assert.doesNotThrow(() => new vm.Script(mainSource, { filename: "desktop/main.js" }));
	assert.doesNotMatch(mainSource, /\bclearOwnQuarantine\b/);
	assert.doesNotMatch(mainSource, /com\.apple\.quarantine/);
	assert.doesNotMatch(mainSource, /\/usr\/bin\/xattr/);
	assert.doesNotMatch(mainSource, /\bxattr\b/);
});

test("QA-06: helper validation fails closed on OS rejection and gives localized EN/RU reinstall guidance", () => {
	const { classifyHelperFailure, formatHelperValidationNotice } = loadHelperFunctions();

	assert.equal(classifyHelperFailure({ status: 0, signal: null, error: null }), null);
	assert.equal(classifyHelperFailure({ status: null, signal: "SIGKILL", error: null }), "os-killed:SIGKILL");
	assert.equal(classifyHelperFailure({ error: Object.assign(new Error("denied"), { code: "EACCES" }) }), "os-denied:EACCES");
	assert.equal(classifyHelperFailure({ error: Object.assign(new Error("bad exec"), { code: "ENOEXEC" }) }), "os-denied:ENOEXEC");
	assert.equal(classifyHelperFailure({ error: Object.assign(new Error("perm"), { code: "EPERM" }) }), "os-denied:EPERM");
	assert.equal(classifyHelperFailure({ error: Object.assign(new Error("missing"), { code: "ENOENT" }) }), "missing");
	assert.equal(classifyHelperFailure({ status: 1, signal: null, error: null }), "exit:1");

	const en = formatHelperValidationNotice([{ name: "ffmpeg", reason: "os-killed:SIGKILL" }], "en");
	assert.match(en.message, /helper/i);
	assert.match(en.detail, /ffmpeg/);
	assert.match(en.detail, /reinstall/i);
	assert.match(en.detail, /untouched|safe/i);
	assert.doesNotMatch(en.detail, /xattr|quarantine/i);

	const ru = formatHelperValidationNotice([{ name: "ffmpeg", reason: "os-killed:SIGKILL" }], "ru");
	assert.match(ru.message, /компонент/i);
	assert.match(ru.detail, /ffmpeg/);
	assert.match(ru.detail, /переустановите/i);
	assert.match(ru.detail, /не затронуты/i);
	assert.doesNotMatch(ru.detail, /xattr|quarantine/i);
});

test("QA-06: packaged launch hooks validateBundledHelpers and monitors helper SIGKILL/spawn errors", () => {
	assert.match(mainSource, /validateBundledHelpers\(\)/);
	assert.match(mainSource, /reportHelperValidationFailure\("ffmpeg"/);
	assert.match(mainSource, /reportHelperValidationFailure\("mempressure"/);
	assert.match(mainSource, /reportHelperValidationFailure\("thermal"/);
	assert.match(mainSource, /reportHelperValidationFailure\("haptic"/);
});

test("QA-06: build.sh enables hardened runtime and timestamp for Developer ID helper signing", () => {
	assert.match(buildSource, /SIGN_TS="--timestamp"/);
	assert.match(buildSource, /SIGN_HELPER_OPTS=\(--options runtime\)/);
	assert.match(buildSource, /sign_helper/);
});

test("QA-01: desktop/main.js enforces 720x600 minimum window bounds including savedBounds restore", () => {
	assert.match(mainSource, /minWidth:\s*720/);
	assert.match(mainSource, /minHeight:\s*600/);
	assert.match(mainSource, /Math\.max\(720,\s*b\.width\)/);
	assert.match(mainSource, /Math\.max\(600,\s*b\.height\)/);
});
