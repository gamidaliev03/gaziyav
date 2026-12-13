const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createCloseGuard } = require("../modules/close-guard");
const { drain, deferred, clock, event, mainFixture } = require("./_close-fixture.cjs");

function fixture(options = {}) {
	const timers = clock();
	const calls = [];
	const guard = createCloseGuard({
		timers,
		save: async () => { calls.push("save"); return true; },
		choose: async () => { calls.push("choose"); return "keep-open"; },
		cancelJobs: async () => { calls.push("cancel"); },
		close: () => { calls.push("close"); },
		keepOpen: () => { calls.push("keep"); },
		...options,
	});
	return { guard, timers, calls };
}

test("a positive save precedes cloud cancellation and close; requests share one transaction", async () => {
	const f = fixture();
	const first = f.guard.request();
	assert.equal(f.guard.request(), first);
	assert.equal(await first, true);
	assert.deepEqual(f.calls, ["save", "cancel", "save", "close"]);
	assert.equal(f.guard.isAllowed(), true);
	assert.equal(f.timers.pending, 0);
	await f.guard.request();
	assert.deepEqual(f.calls, ["save", "cancel", "save", "close"]);
});

test("false and every non-boolean acknowledgement keep the window and jobs intact", async () => {
	for (const answer of [false, null, undefined, 1, "true", {}]) {
		const reasons = [];
		const f = fixture({ save: async () => answer, choose: async (reason) => { reasons.push(reason); return "keep-open"; } });
		assert.equal(await f.guard.request(), false);
		assert.deepEqual(reasons, ["failed"]);
		assert.deepEqual(f.calls, ["keep"]);
		assert.equal(f.guard.isAllowed(), false);
		assert.equal(f.timers.pending, 0);
	}
});

test("rejected and synchronously throwing saves require a deliberate native choice", async () => {
	for (const save of [() => Promise.reject(new Error("offline")), () => { throw new Error("crashed"); }]) {
		const f = fixture({ save, choose: async (reason) => { assert.equal(reason, "unavailable"); return "keep-open"; } });
		assert.equal(await f.guard.request(), false);
		assert.deepEqual(f.calls, ["keep"]);
	}
});

test("a hung save times out once; late success after Keep Open cannot close", async () => {
	const save = deferred();
	const choice = deferred();
	let prompts = 0;
	const f = fixture({ save: () => save.promise, choose: (reason) => { assert.equal(reason, "timeout"); prompts++; return choice.promise; } });
	const first = f.guard.request();
	await drain();
	await f.timers.tick(2499);
	assert.equal(prompts, 0);
	await f.timers.tick(1);
	assert.equal(prompts, 1);
	assert.equal(f.guard.request(), first);
	assert.equal(f.guard.request(), first);
	choice.resolve("keep-open");
	assert.equal(await first, false);
	save.resolve(true);
	await drain();
	assert.deepEqual(f.calls, ["keep"]);
	assert.equal(f.guard.isAllowed(), false);
	assert.equal(f.timers.pending, 0);
});

test("Retry Saving performs a fresh save, then closes on explicit true", async () => {
	let attempts = 0;
	const f = fixture({ save: async () => ++attempts >= 2, choose: async () => "retry" });
	assert.equal(await f.guard.request(), true);
	assert.equal(attempts, 3);
	assert.deepEqual(f.calls, ["cancel", "close"]);
});

test("an old timed-out save cannot approve a retry while the retry is still pending", async () => {
	const old = deferred();
	const next = deferred();
	let attempts = 0, prompts = 0;
	const f = fixture({
		save: () => (++attempts === 1 ? old : next).promise,
		choose: async () => ++prompts === 1 ? "retry" : "keep-open",
	});
	const result = f.guard.request();
	await drain();
	await f.timers.tick(2500);
	assert.equal(attempts, 2);
	old.resolve(true);
	await drain();
	assert.deepEqual(f.calls, []);
	assert.equal(f.guard.isAllowed(), false);
	await f.timers.tick(2500);
	assert.equal(await result, false);
	next.resolve(true);
	await drain();
	assert.deepEqual(f.calls, ["keep"]);
	assert.equal(prompts, 2);
});

test("a rejected native dialog or unknown response defaults to Keep Open", async () => {
	for (const choose of [async () => { throw new Error("dialog unavailable"); }, async () => undefined]) {
		const f = fixture({ save: async () => false, choose });
		assert.equal(await f.guard.request(), false);
		assert.deepEqual(f.calls, ["keep"]);
	}
});

test("explicit Close Without Saving is the only discard path", async () => {
	const f = fixture({ save: async () => false, choose: async () => "discard" });
	assert.equal(await f.guard.request(), true);
	assert.deepEqual(f.calls, ["cancel", "close"]);
	assert.equal(f.guard.isAllowed(), true);
});

test("cloud cleanup is bounded and its rejection never changes an already approved close", async () => {
	for (const hangs of [false, true]) {
		const pending = deferred();
		const f = fixture({ cancelJobs: () => hangs ? pending.promise : Promise.reject(new Error("server down")) });
		const result = f.guard.request();
		await drain();
		if (hangs) {
			assert.deepEqual(f.calls, ["save"]);
			await f.timers.tick(1999);
			assert.deepEqual(f.calls, ["save"]);
			await f.timers.tick(1);
		}
		assert.equal(await result, true);
		assert.deepEqual(f.calls, ["save", "save", "close"]);
		pending.resolve();
		await drain();
		assert.deepEqual(f.calls, ["save", "save", "close"]);
		assert.equal(f.timers.pending, 0);
	}
});

test("destroying the window during save, native choice or cleanup invalidates pending approval", async () => {
	for (const stage of ["save", "choice", "cleanup"]) {
		const pending = deferred();
		const f = fixture({
			save: () => stage === "save" ? pending.promise : Promise.resolve(stage !== "choice"),
			choose: () => pending.promise,
			cancelJobs: () => stage === "cleanup" ? pending.promise : Promise.resolve(),
		});
		const result = f.guard.request();
		await drain();
		f.guard.dispose();
		pending.resolve(stage === "choice" ? "discard" : true);
		assert.equal(await result, false);
		assert.deepEqual(f.calls, []);
		assert.equal(f.guard.isAllowed(), false);
	}
});

test("actual native bindings preserve the initial splash exit with no persistence or jobs", async () => {
	const f = mainFixture({ navigate: false });
	f.navigation("http://synthetic.invalid/preview", false);
	f.navigation("https://external.invalid/", true);
	f.win.close();
	await drain();
	assert.equal(f.destroyed, true);
	assert.equal(f.calls.save, 0);
	assert.equal(f.calls.cancel, 0);
	assert.equal(f.calls.dialogs.length, 0);
});

test("both Electron navigation event forms latch the editor; a later server/crash failure cannot bypass saving", async () => {
	for (const legacy of [false, true]) {
		const f = mainFixture({ navigate: false, crashed: true, save: async () => { throw new Error("renderer unavailable"); } });
		f.navigation("http://synthetic.invalid/editor/synthetic", true, legacy);
		f.context.serverReady = false;
		f.win.close();
		await drain();
		assert.equal(f.destroyed, false);
		assert.equal(f.calls.save, 1);
		assert.equal(f.calls.cancel, 0);
		assert.equal(f.calls.dialogs.length, 1);
		assert.equal(f.calls.dialogs[0].defaultId, 0);
		assert.equal(f.calls.dialogs[0].cancelId, 0);
		assert.deepEqual(Array.from(f.calls.dialogs[0].buttons), ["Keep Open", "Try Saving Again", "Close Without Saving"]);
	}
});

test("CmdQ Keep Open cancels quit intent and a later successful CmdQ resumes normal quit", async () => {
	let saved = false;
	const f = mainFixture({ save: async () => saved });
	f.app.quit();
	await drain();
	assert.equal(f.destroyed, false);
	assert.equal(f.terminated, false);
	assert.equal(f.quitting, false);
	assert.equal(f.calls.cancel, 0);
	saved = true;
	f.app.quit();
	await drain();
	assert.equal(f.destroyed, true);
	assert.equal(f.terminated, true);
	assert.equal(f.calls.save, 3);
	assert.equal(f.calls.cancel, 1);
});

test("close and CmdQ while the native dialog is open remain one prompt and zero job cancellation", async () => {
	const choice = deferred();
	const f = mainFixture({ save: async () => false, choose: () => choice.promise });
	f.win.close();
	await drain();
	f.app.quit();
	f.win.close();
	f.app.quit();
	await drain();
	assert.equal(f.calls.save, 1);
	assert.equal(f.calls.dialogs.length, 1);
	assert.equal(f.calls.cancel, 0);
	choice.resolve(0);
	await drain();
	assert.equal(f.destroyed, false);
	assert.equal(f.quitting, false);
	assert.equal(f.calls.cancel, 0);
});

test("the actual will-prevent-unload binding never bypasses an unapproved close", async () => {
	const f = mainFixture({ save: async () => false });
	const before = event();
	f.wc.emit("will-prevent-unload", before);
	assert.equal(before.defaultPrevented, false);
	f.win.close();
	await drain();
	const after = event();
	f.wc.emit("will-prevent-unload", after);
	assert.equal(after.defaultPrevented, false);
	assert.equal(f.destroyed, false);
});

test("explicit discard resumes CmdQ and permits the DOM unload guard only for that close", async () => {
	let unloadAllowed = false;
	const f = mainFixture({ save: async () => false, choose: async () => 2 });
	f.win.prependListener("close", () => {
		const unload = event();
		f.wc.emit("will-prevent-unload", unload);
		unloadAllowed ||= unload.defaultPrevented;
	});
	f.app.quit();
	await drain();
	assert.equal(f.destroyed, true);
	assert.equal(f.terminated, true);
	assert.equal(f.calls.cancel, 1);
	assert.equal(unloadAllowed, true);
});

test("a missing renderer hook is a failed acknowledgement, not an empty-project bypass", async () => {
	const f = mainFixture({ renderer: { execute: async () => false, beforeUnload() {}, pageHide() {} } });
	f.win.close();
	await drain();
	assert.equal(f.destroyed, false);
	assert.equal(f.calls.dialogs.length, 1);
	assert.equal(f.calls.cancel, 0);
});


test("a failed final validation after cleanup keeps the window and offers retry without recancelling jobs", async () => {
	let saves = 0, choices = 0, cancellations = 0;
	const f = fixture({
		save: async () => ++saves !== 2,
		choose: async () => { choices++; return "retry"; },
		cancelJobs: async () => { cancellations++; },
	});
	assert.equal(await f.guard.request(), true);
	assert.equal(saves, 3);
	assert.equal(choices, 1);
	assert.equal(cancellations, 1);
	assert.deepEqual(f.calls, ["close"]);
});

test("a hung final validation gets its own bounded choice; late success cannot close after Keep Open", async () => {
	const pending = deferred();
	let saves = 0;
	const f = fixture({ save: () => ++saves === 1 ? Promise.resolve(true) : pending.promise });
	const result = f.guard.request();
	await drain();
	assert.deepEqual(f.calls, ["cancel"]);
	await f.timers.tick(2500);
	assert.equal(await result, false);
	pending.resolve(true);
	await drain();
	assert.deepEqual(f.calls, ["cancel", "choose", "keep"]);
	assert.equal(f.guard.isAllowed(), false);
	assert.equal(f.timers.pending, 0);
});
