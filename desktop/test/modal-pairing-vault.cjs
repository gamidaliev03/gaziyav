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
		const stage = (id, key) => handlers["gz:modal:stage"]("owner", id, key).pending;
		assert.equal(handlers["gz:modal:stage"]("stranger", "fake-old-id", "fake-old-secret").ok, false);
		const first = stage("fake-old-id", "fake-old-secret");
		assert.equal(fs.readFileSync(path.join(dir, "modal-pairing.test.bin")).includes("fake-old-secret"), false);
		server = restart();
		assert.equal(server.store.pending, first);
		assert.equal(server.store.pairs[first].secret, "fake-old-secret");
		const second = stage("fake-new-id", "fake-new-secret");
		server.emit("message", { type: "modal-pair-promoted", pending: first });
		assert.equal(server.store.pending, second);
		assert.equal(server.store.pairs[first].secret, "fake-old-secret");
		server.emit("message", { type: "modal-pair-promoted", pending: second });
		server = restart();
		assert.deepEqual(Object.keys(server.store.pairs), [second]);
		assert.equal(handlers["gz:modal:clear"]("owner").ok, true);
		assert.equal(restart().store, null);
	} finally {
		Module._load = load;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
