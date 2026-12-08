const { test } = require("node:test");
const assert = require("node:assert/strict");
const { interruptedJobs, reportInterrupted } = require("../modules/recovery-jobs");

test("a reload leaves cloud jobs and journaled installs to their recovery flows", () => {
	const exportJob = { id: "export", kind: "export" };
	assert.deepEqual(interruptedJobs([
		{ id: "ai:generation", kind: "other" },
		{ id: "voices-installed-locally", durable: true },
		exportJob,
		null,
		{ title: "Unknown" },
	]), [exportJob]);
});

test("an interrupted task cannot overwrite a result restored by the new editor", () => {
	const upserts = [];
	const jobsUi = {
		store: { getState: () => ({ jobs: [{ id: "export", status: "done" }] }) },
		jobCenter: { upsert: (...args) => upserts.push(args) },
	};
	assert.equal(reportInterrupted(null, [], "", ""), false);
	assert.equal(reportInterrupted(jobsUi, [
		{ id: "export", kind: "export", title: "Film" },
		{ id: "speech", kind: "voice", title: "Speech" },
	], "Interrupted", ""), true);
	assert.deepEqual(upserts, [["speech", { kind: "voice", title: "Speech", message: "Interrupted", status: "error" }]]);
});
