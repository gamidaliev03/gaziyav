const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: nextTick } = require("node:timers/promises");
const { attachServer, statusChanged } = require("../modules/providers-ai-text");
const { isBillingRejection, billingMessage } = require("../modules/assistant-billing");

for (const first of ["codex", "claude"]) {
	test(`text retry stays on ${first} after switching assistants`, async () => {
		const second = first === "codex" ? "claude" : "codex";
		let selected = first;
		const attempts = [];
		const server = new EventEmitter();
		server.postMessage = (message) => server.emit(message.type, message);
		attachServer(server, {
			selectedAgent: () => selected,
			status: async (agent = selected) => agent === selected,
			text: async (request, agent = selected) => {
				attempts.push({ request, agent });
				if (attempts.length === 1) {
					selected = second;
					return { ok: false, code: "failed" };
				}
				return { ok: true, text: "ok" };
			},
		});
		async function run(id) {
			const reply = new Promise((resolve) => server.once("ai-text", resolve));
			server.emit("message", { type: "ai-text-request", id, prompt: "Caption", images: [{ data: "synthetic" }] });
			assert.equal((await reply).ok, true);
		}
		await run("original");
		assert.deepEqual(attempts.map((attempt) => attempt.agent), [first, first]);
		assert.deepEqual(attempts[1].request, attempts[0].request);
		await run("next");
		assert.equal(attempts[2].agent, second);
	});
}

test("a late readiness check cannot overwrite the selected assistant's status", async () => {
	let selected = "claude";
	let finishOld;
	const oldCheck = new Promise((resolve) => { finishOld = resolve; });
	const published = [];
	const server = new EventEmitter();
	server.postMessage = (message) => published.push(message);
	attachServer(server, {
		selectedAgent: () => selected,
		status: (agent = selected) => agent === "claude" ? oldCheck : true,
	});
	selected = "codex";
	statusChanged();
	await nextTick();
	assert.deepEqual(published, [{ type: "ai-status", connected: true }]);
	finishOld(false);
	await nextTick();
	assert.deepEqual(published, [{ type: "ai-status", connected: true }]);
});

test("a subscription rejection is reported without retrying the text job", async () => {
	const response = Object.assign(new Error("Internal error: Claude Code can't use your Claude subscription, usually because a payment is past due."), { code: -32603 });
	assert.equal(isBillingRejection(response), true);
	assert.equal(isBillingRejection(new Error("You are out of usage credits for this model")), false);
	assert.match(billingMessage("codex", true), /^ChatGPT.*подписки/);
	const server = new EventEmitter();
	server.postMessage = (message) => server.emit(message.type, message);
	let calls = 0;
	attachServer(server, {
		selectedAgent: () => "claude",
		status: () => true,
		text: async () => {
			calls++;
			return { ok: false, code: "billing", error: billingMessage("claude", false) };
		},
	});
	const reply = new Promise((resolve) => server.once("ai-text", resolve));
	server.emit("message", { type: "ai-text-request", id: "billing", prompt: "Caption" });
	assert.deepEqual(await reply, { type: "ai-text", id: "billing", ok: false, error: billingMessage("claude", false) });
	assert.equal(calls, 1);
});
