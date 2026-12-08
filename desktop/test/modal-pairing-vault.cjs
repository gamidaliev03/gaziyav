const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

test("staged tokens are sealed, survive restart, and late cleanup cannot discard a newer candidate", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modal-pairing-"));
	const load = Module._load;
	const handlers = {};
	const electron = { app: { getPath: () => dir }, ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } } };
	function restart() {
		delete require.cache[require.resolve("../modules/provider-keys")];
		const server = new EventEmitter();
		server.postMessage = msg => { if (msg.provider === "modal-pairing") server.store = JSON.parse(msg.key || "null"); };
		require("../modules/provider-keys").attachServer(server, { fromApp: (event) => event === "owner", test: true });
		return server;
	}
	try {
		Module._load = function (id, ...args) { return id === "electron" ? electron : load.call(this, id, ...args); };
		let server = restart();
		const stage = (id, key, cap) => handlers["gz:modal:stage"]("owner", id, key, cap).pending;
		assert.equal(handlers["gz:modal:stage"]("stranger", "fake-old-id", "fake-old-secret", 0.25).ok, false);
		assert.equal(stage("fake-old-id", "fake-old-secret", 0.004), undefined);
		const first = stage("fake-old-id", "fake-old-secret", 0.25);
		assert.equal(fs.readFileSync(path.join(dir, "modal-pairing.test.bin")).includes("fake-old-secret"), false);
		server = restart();
		assert.equal(server.store.pending, first);
		assert.equal(server.store.pairs[first].secret, "fake-old-secret");
		assert.equal(server.store.pairs[first].dailyLimit, 0.25);
		const second = stage("fake-new-id", "fake-new-secret", 0);
		server.emit("message", { type: "modal-pair-promoted", pending: first });
		assert.equal(server.store.pending, second);
		assert.equal(server.store.pairs[first].secret, "fake-old-secret");
		assert.equal(handlers["gz:modal:stage-limit"]("owner", first, 1).ok, false);
		assert.equal(server.store.pairs[second].dailyLimit, 0);
		server.emit("message", { type: "modal-pair-promoted", pending: second });
		server = restart();
		assert.deepEqual(Object.keys(server.store.pairs), [second]);
		assert.equal(server.store.pending, undefined);
		assert.equal(handlers["gz:modal:stage-limit"]("owner", second, 1).ok, false);
		assert.equal(handlers["gz:modal:clear"]("owner").ok, true);
		assert.equal(restart().store, null);
	} finally {
		Module._load = load;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("a legacy pending pair can save an explicit limit without replacing its tokens", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modal-pairing-legacy-"));
	const vault = require("../modules/seal").make({ userData: dir });
	const pending = "7de1d936-2867-4ce5-b087-6a7ba49be266";
	const active = "cbec4aea-52ea-4980-8dff-da9d4b0c5ef2";
	const pairs = { [active]: { id: "old-active", secret: "old-active-secret" }, [pending]: { id: "candidate", secret: "candidate-secret" } };
	const file = path.join(dir, "modal-pairing.test.bin");
	const load = Module._load;
	const handlers = {};
	const electron = { app: { getPath: () => dir }, ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } } };
	try {
		vault.write(file, JSON.stringify({ pending, pairs }));
		Module._load = function (id, ...args) { return id === "electron" ? electron : load.call(this, id, ...args); };
		delete require.cache[require.resolve("../modules/provider-keys")];
		const server = new EventEmitter();
		server.postMessage = () => {};
		require("../modules/provider-keys").attachServer(server, { fromApp: event => event === "owner", test: true });
		const saveLimit = handlers["gz:modal:stage-limit"];
		assert.equal(saveLimit("stranger", pending, 0).ok, false);
		assert.equal(saveLimit("owner", pending, 0.004).ok, false);
		assert.deepEqual(JSON.parse(vault.read(file)), { pending, pairs });
		assert.equal(saveLimit("owner", pending, 0).ok, true);
		assert.deepEqual(JSON.parse(vault.read(file)), { pending, pairs: { ...pairs, [pending]: { ...pairs[pending], dailyLimit: 0 } } });
	} finally {
		Module._load = load;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
