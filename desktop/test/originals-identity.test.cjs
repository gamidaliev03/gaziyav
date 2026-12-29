const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { identity, locate } = require("../modules/originals.js");

function image(rgb) {
	const b = Buffer.alloc(70);
	b.write("BM", 0);
	b.writeUInt32LE(70, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
	b.writeInt32LE(2, 18); b.writeInt32LE(2, 22);
	b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
	for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
		const at = 54 + y * 8 + x * 3;
		b[at] = rgb[2]; b[at + 1] = rgb[1]; b[at + 2] = rgb[0];
	}
	return b;
}
const digest = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function fixture(t) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-linked-identity-"));
	const oldTest = process.env.STUDIO_TEST, oldRoot = process.env.STUDIO_TEST_PLACE_ROOT;
	process.env.STUDIO_TEST = "1";
	process.env.STUDIO_TEST_PLACE_ROOT = dir;
	t.after(() => {
		if (oldTest === undefined) delete process.env.STUDIO_TEST; else process.env.STUDIO_TEST = oldTest;
		if (oldRoot === undefined) delete process.env.STUDIO_TEST_PLACE_ROOT; else process.env.STUDIO_TEST_PLACE_ROOT = oldRoot;
		fs.rmSync(dir, { recursive: true, force: true });
	});
	const file = path.join(dir, "shot.bmp"), moved = path.join(dir, "renamed.bmp");
	fs.writeFileSync(file, image([255, 0, 0]));
	const want = { path: file, ...identity(file) };
	assert.ok(Number.isSafeInteger(want.dev) && want.dev > 0 && Number.isSafeInteger(want.ino) && want.ino > 0);
	return { file, moved, want, expected: digest(file) };
}

test("a different inode at the same size and date must not replace the linked original", (t) => {
	const f = fixture(t);
	assert.equal(locate(f.want).status, "ok");
	fs.renameSync(f.file, f.moved);
	fs.writeFileSync(f.file, image([0, 255, 0]));
	fs.utimesSync(f.file, new Date(f.want.lastModified), new Date(f.want.lastModified));
	const replacement = identity(f.file);
	assert.equal(replacement.size, f.want.size);
	assert.equal(replacement.lastModified, f.want.lastModified);
	assert.notEqual(replacement.ino, f.want.ino);
	assert.notEqual(digest(f.file), f.expected);
	assert.equal(digest(f.moved), f.expected);

	const result = locate(f.want);
	// On volumes where the macOS file-number locator is available, we may
	// follow the actual renamed file. Otherwise require Relink. Neither may
	// silently attach the replacement even if its size/date matches exactly.
	if (result.path) {
		assert.equal(result.status, "moved");
		assert.equal(digest(result.path), f.expected);
		assert.equal(identity(result.path).ino, f.want.ino);
	} else {
		assert.equal(result.status, "changed");
	}
});

test("different known file at the same path is not implicitly relinked on a date or size mismatch", (t) => {
	const f = fixture(t);
	// Keep the old file separately to prevent inode reuse, then replace the
	// path with a real different image and remove the old file.
	fs.renameSync(f.file, f.moved);
	fs.writeFileSync(f.file, image([0, 0, 255]));
	fs.utimesSync(f.file, new Date(f.want.lastModified + 60_000), new Date(f.want.lastModified + 60_000));
	assert.notEqual(identity(f.file).ino, f.want.ino);
	fs.unlinkSync(f.moved);
	const result = locate(f.want);
	assert.equal(result.status, "changed");
	assert.equal(result.path, undefined);
	assert.notEqual(digest(f.file), f.expected);
});

test("intentional edits within the same known inode retain pre-existing changed-file behavior", (t) => {
	const f = fixture(t);
	fs.writeFileSync(f.file, image([0, 255, 0]));
	fs.utimesSync(f.file, new Date(f.want.lastModified + 60_000), new Date(f.want.lastModified + 60_000));
	assert.equal(identity(f.file).ino, f.want.ino);
	const result = locate(f.want);
	assert.equal(result.status, "changed");
	assert.equal(result.path, fs.realpathSync.native(f.file));
});

test("legacy original links without a recorded inode retain path and size/date behavior", (t) => {
	const f = fixture(t);
	const { dev: _dev, ino: _ino, ...legacy } = f.want;
	assert.equal(locate(legacy).status, "ok");
	fs.writeFileSync(f.file, image([0, 255, 0]));
	fs.utimesSync(f.file, new Date(f.want.lastModified + 60_000), new Date(f.want.lastModified + 60_000));
	const result = locate(legacy);
	assert.equal(result.status, "changed");
	assert.equal(result.path, fs.realpathSync.native(f.file));
});
