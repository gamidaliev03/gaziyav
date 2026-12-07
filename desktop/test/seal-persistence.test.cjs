const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { make } = require("../modules/seal");

test("a failed key replacement preserves the old encrypted file", (context) => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-seal-"));
	context.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	const file = path.join(folder, "provider.bin");
	const sealed = make({ userData: folder });
	sealed.write(file, "fixture: original token");
	const failed = context.mock.method(fs, "renameSync", () => { throw new Error("simulated disk failure"); });
	assert.throws(() => sealed.write(file, "fixture: new token"), /simulated disk failure/);
	failed.mock.restore();
	assert.equal(make({ userData: folder }).read(file), "fixture: original token");
	assert.deepEqual(fs.readdirSync(folder).sort(), [".seal-key", "provider.bin"]);
	sealed.write(file, "fixture: new token");
	assert.equal(make({ userData: folder }).read(file), "fixture: new token");
	assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});
