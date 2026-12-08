const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { placeFileFree } = require("../modules/export-save");

async function folders(t) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "gaziyav-copy-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const master = path.join(root, "master");
	const destination = path.join(root, "films");
	await fs.mkdir(destination);
	await fs.writeFile(master, "new film");
	return { master, destination };
}

test("cross-volume save copies the master once even when two names are claimed during placement", async (t) => {
	const { master, destination } = await folders(t);
	const first = path.join(destination, "Film.mov");
	const second = path.join(destination, "Film (1).mov");
	let copies = 0;
	const io = {
		...fs,
		async link(source, target) {
			if (source === master) throw Object.assign(new Error("different volume"), { code: "EXDEV" });
			return fs.link(source, target);
		},
		async copyFile(source, target) {
			copies++;
			await fs.copyFile(source, target);
			if (copies === 1) {
				await fs.writeFile(first, "existing film", { flag: "wx" });
				await fs.writeFile(second, "other export", { flag: "wx" });
			}
		},
	};
	const output = await placeFileFree(master, destination, "Film.mov", io);
	assert.equal(await fs.readFile(output, "utf8"), "new film");
	assert.equal(await fs.readFile(first, "utf8"), "existing film");
	assert.equal(await fs.readFile(second, "utf8"), "other export");
	assert.equal(path.basename(output), "Film (2).mov");
	assert.equal(copies, 1);
	assert.deepEqual((await fs.readdir(destination)).sort(), ["Film (1).mov", "Film (2).mov", "Film.mov"]);
	await assert.rejects(fs.stat(master), { code: "ENOENT" });
});

test("failed external placement cleans only its partial copy and preserves the master", async (t) => {
	const { master, destination } = await folders(t);
	const existing = path.join(destination, "Film.mov");
	await fs.writeFile(existing, "existing film");
	const io = {
		...fs,
		async link() { throw Object.assign(new Error("different volume"), { code: "EXDEV" }); },
		async copyFile(source, target) {
			await fs.writeFile(target, "partial");
			throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
		},
	};
	await assert.rejects(placeFileFree(master, destination, "Film.mov", io), { code: "ENOSPC" });
	assert.equal(await fs.readFile(master, "utf8"), "new film");
	assert.equal(await fs.readFile(existing, "utf8"), "existing film");
	assert.deepEqual(await fs.readdir(destination), ["Film.mov"]);
});
