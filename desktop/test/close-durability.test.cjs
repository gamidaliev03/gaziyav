const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { root, drain, mainFixture, rendererFixture } = require("./_close-fixture.cjs");

// Optional read-only baseline run uses the exact historical main.js while all
// unchanged renderer callbacks and storage modules remain production source.
// The safety assertions are intentionally identical: old source must fail them.
const source = process.env.STUDIO_CLOSE_SOURCE_REF
	? execFileSync("git", ["show", process.env.STUDIO_CLOSE_SOURCE_REF + ":desktop/main.js"], { cwd: root, encoding: "utf8" })
	: undefined;

function actual(options = {}) {
	const renderer = rendererFixture(options);
	const main = mainFixture({ renderer, timers: renderer.timers, source, ...options });
	return { renderer, main };
}

function receipt(t, renderer, main) {
	const facts = {
		closed: main.destroyed, quitting: main.quitting,
		dialogs: main.calls.dialogs.length, cloudCancels: main.calls.cancel,
		atMs: main.timers.now - 100_000, ...renderer.snapshot(),
	};
	t.diagnostic(JSON.stringify(facts));
	return facts;
}

test("failed primary, local recovery and server mirror sinks leave the real dirty editor open", async (t) => {
	const { renderer, main } = actual();
	main.win.close();
	await drain();
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, false);
	assert.equal(facts.dirty, true);
	assert.equal(facts.disk, "OLDER_SAVED_CUT");
	assert.equal(facts.localRecovery, false);
	assert.equal(facts.mirrorAcknowledged, false);
	assert.ok(facts.mirror > 0);
	assert.equal(facts.closed, false);
	assert.equal(facts.dialogs, 1);
	assert.equal(facts.cloudCancels, 0);
});

test("a real SaveManager hung in its sink gets a bounded choice without destroying the unsaved state", async (t) => {
	const { renderer, main } = actual({ mode: "hung" });
	main.win.close();
	await drain();
	await main.timers.tick(2500);
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, "pending");
	assert.equal(facts.dirty, true);
	assert.equal(facts.disk, "OLDER_SAVED_CUT");
	assert.equal(facts.localRecovery, false);
	assert.equal(facts.mirrorAcknowledged, false);
	assert.equal(facts.closed, false);
	assert.equal(facts.dialogs, 1);
	assert.equal(facts.cloudCancels, 0);
});

test("late completion of that real save after Keep Open cannot silently close the window", async (t) => {
	const { renderer, main } = actual({ mode: "hung" });
	main.win.close();
	await drain();
	await main.timers.tick(2500);
	renderer.pendingSave.resolve();
	await drain();
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, true);
	assert.equal(facts.dirty, false);
	assert.equal(facts.disk, "UNSAVED_NEW_CUT");
	assert.equal(facts.closed, false);
	assert.equal(facts.cloudCancels, 0);
});

test("a successful real flush saves the new cut before the window closes", async (t) => {
	const { renderer, main } = actual({ mode: "success" });
	main.win.close();
	await drain();
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, true);
	assert.equal(facts.dirty, false);
	assert.equal(facts.disk, "UNSAVED_NEW_CUT");
	assert.equal(facts.closed, true);
	assert.equal(facts.dialogs, 0);
	assert.equal(facts.cloudCancels, 1);
	assert.equal(main.calls.beforeUnload, 1);
});

test("a working local journal is distinguished from loss but still does not override explicit false", async (t) => {
	const { renderer, main } = actual({ localWorks: true });
	main.win.close();
	await drain();
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, false);
	assert.equal(facts.dirty, true);
	assert.equal(facts.localRecovery, true);
	assert.equal(facts.mirrorAcknowledged, false);
	assert.equal(facts.closed, false);
	assert.equal(facts.cloudCancels, 0);
});

test("a failed disk-backup acknowledgement keeps the window even when the primary save succeeded", async (t) => {
	const { renderer, main } = actual({ mode: "success", backupWorks: false });
	main.win.close();
	await drain();
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, false);
	assert.equal(facts.disk, "UNSAVED_NEW_CUT");
	assert.equal(facts.closed, false);
	assert.equal(facts.cloudCancels, 0);
});

test("Try Saving Again recovers the real failed dirty save and only then cancels jobs", async (t) => {
	const renderer = rendererFixture();
	const main = mainFixture({
		renderer, timers: renderer.timers, source,
		choose: async () => { renderer.mode = "success"; return 1; },
	});
	main.win.close();
	await drain();
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, true);
	assert.equal(facts.dirty, false);
	assert.equal(facts.disk, "UNSAVED_NEW_CUT");
	assert.equal(main.calls.save, 2);
	assert.equal(facts.closed, true);
	assert.equal(facts.dialogs, 1);
	assert.equal(facts.cloudCancels, 1);
});

test("CmdQ with all failed sinks is cancelled without sacrificing the editor or cloud jobs", async (t) => {
	const { renderer, main } = actual();
	main.app.quit();
	await drain();
	const facts = receipt(t, renderer, main);
	assert.equal(facts.callbackResult, false);
	assert.equal(facts.dirty, true);
	assert.equal(facts.closed, false);
	assert.equal(facts.quitting, false);
	assert.equal(main.terminated, false);
	assert.equal(facts.cloudCancels, 0);
});
