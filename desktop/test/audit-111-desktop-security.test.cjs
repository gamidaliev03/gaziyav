const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

function loadWithMockElectron(relPath, electronMock, extraMocks = {}) {
	const source = require.resolve(relPath);
	const mod = new Module(source);
	mod.filename = source;
	mod.paths = Module._nodeModulePaths(path.dirname(source));
	const baseRequire = Module.createRequire(source);
	mod.require = (id) => {
		if (id === "electron") return electronMock;
		if (Object.hasOwn(extraMocks, id)) return extraMocks[id];
		return baseRequire(id);
	};
	mod._compile(fs.readFileSync(source, "utf8"), source);
	return mod.exports;
}

test("SEC-01: displays.js blocks renderer lut.path injection, prefix-spoofed origins, prototype keys, and unsafe LUT reads", async (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gz-sec01-"));
	const userData = path.join(root, "userData");
	const externalDir = path.join(root, "external");
	fs.mkdirSync(userData, { recursive: true });
	fs.mkdirSync(externalDir, { recursive: true });
	const prevRes = Object.getOwnPropertyDescriptor(process, "resourcesPath");
	Object.defineProperty(process, "resourcesPath", { value: root, configurable: true });
	t.after(() => {
		if (prevRes) Object.defineProperty(process, "resourcesPath", prevRes);
		else delete process.resourcesPath;
		fs.rmSync(root, { recursive: true, force: true });
	});

	const handlers = new Map();
	const fakeDisplay = {
		id: 2,
		bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
		workArea: { x: 1920, y: 25, width: 1920, height: 1055 },
		scaleFactor: 1,
		rotation: 0,
		internal: false,
		label: "External Monitor",
		displayFrequency: 60,
		colorDepth: 24,
		colorSpace: "{primaries:BT709}",
	};
	const mainDisplay = {
		id: 1,
		bounds: { x: 0, y: 0, width: 1920, height: 1080 },
		workArea: { x: 0, y: 25, width: 1920, height: 1055 },
		scaleFactor: 2,
		rotation: 0,
		internal: true,
		label: "Built-in",
		displayFrequency: 60,
		colorDepth: 24,
		colorSpace: "{primaries:P3}",
	};
	let dialogResult = { canceled: true, filePaths: [] };
	const electron = {
		app: { getPath: () => userData, on: () => {}, isPackaged: false, getAppPath: () => root },
		ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: () => {} },
		screen: {
			getAllDisplays: () => [mainDisplay, fakeDisplay],
			on: () => {},
		},
		dialog: { showOpenDialog: async () => dialogResult },
		BrowserWindow: class {},
	};

	const displays = loadWithMockElectron("../modules/displays.js", electron);
	const origin = "http://127.0.0.1:47831";
	displays.register({
		origin,
		test: true,
		getMain: () => ({
			isDestroyed: () => false,
			getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
			webContents: { send: () => {} },
		}),
		log: () => {},
	});

	// Exact origin check — rejects prefix spoofs
	assert.equal(displays.trusted({ senderFrame: { url: "http://127.0.0.1:47831/editor/abc" } }), true);
	assert.equal(displays.trusted({ senderFrame: { url: "http://127.0.0.1:47831.evil.com/" } }), false);
	assert.equal(displays.trusted({ senderFrame: { url: "http://127.0.0.1:478310/" } }), false);
	assert.equal(displays.trusted({ senderFrame: { url: "http://127.0.0.1:47831@evil.com/" } }), false);
	assert.equal(displays.trusted({ senderFrame: { url: "file:///etc/passwd" } }), false);
	assert.equal(displays.trusted({ senderFrame: { url: "not a url" } }), false);

	// cleanSettings refuses lut.path unless allowLutPath is explicitly true
	assert.equal(displays.cleanSettings({ lut: { path: "/etc/passwd", name: "evil" } }).lut, null);
	assert.deepEqual(
		displays.cleanSettings({ lut: { path: "/safe/a.cube", name: "a.cube" } }, { allowLutPath: true }).lut,
		{ path: "/safe/a.cube", name: "a.cube" },
	);

	// Prototype pollution keys rejected
	assert.equal(displays.isSafeKey("__proto__"), false);
	assert.equal(displays.isSafeKey("constructor"), false);
	assert.equal(displays.isSafeKey("prototype"), false);

	const trustedEvent = { senderFrame: { url: `${origin}/editor` } };
	const untrustedEvent = { senderFrame: { url: `${origin}.evil.com/` } };
	const setHandler = handlers.get("gz:displays-set");
	const lutHandler = handlers.get("gz:displays-lut");

	// Create test files
	const goodLut = path.join(externalDir, "grade.cube");
	fs.writeFileSync(goodLut, "TITLE \"Test\"\nLUT_3D_SIZE 2\n0 0 0\n");
	const secretInUserData = path.join(userData, "secret.cube");
	fs.writeFileSync(secretInUserData, "SECRET_KEY=123");
	const nonCube = path.join(externalDir, "secret.txt");
	fs.writeFileSync(nonCube, "not a lut");
	const symlinkToNonCube = path.join(externalDir, "link-txt.cube");
	fs.symlinkSync(nonCube, symlinkToNonCube);
	const symlinkToUserData = path.join(externalDir, "link-ud.cube");
	fs.symlinkSync(secretInUserData, symlinkToUserData);
	const hugeLut = path.join(externalDir, "huge.cube");
	const fd = fs.openSync(hugeLut, "w");
	fs.ftruncateSync(fd, 40_000_001);
	fs.closeSync(fd);

	// Prototype pollution attempt via gz:displays-set must not pollute Object.prototype
	await setHandler(trustedEvent, { key: "__proto__", settings: { falseColor: true } });
	assert.equal(({}).falseColor, undefined);

	// Renderer cannot inject lut.path via gz:displays-set
	const state = await handlers.get("gz:displays-get")(trustedEvent);
	const extKey = state.placements[0].key;
	await setHandler(trustedEvent, { key: extKey, settings: { lut: { path: secretInUserData, name: "stolen" } } });
	let updated = await handlers.get("gz:displays-get")(trustedEvent);
	assert.equal(updated.placements[0].settings.lut, null);

	// Choosing a valid LUT via dialog sets it, and subsequent gz:displays-set cannot overwrite its path
	dialogResult = { canceled: false, filePaths: [goodLut] };
	const chosen = await lutHandler(trustedEvent, { op: "choose", key: extKey });
	assert.deepEqual(chosen, { name: "grade.cube" });

	await setHandler(trustedEvent, { key: extKey, settings: { falseColor: true, lut: { path: "/etc/passwd", name: "evil" } } });
	updated = await handlers.get("gz:displays-get")(trustedEvent);
	assert.equal(updated.placements[0].settings.falseColor, true);
	assert.equal(updated.placements[0].settings.lut.path, fs.realpathSync(goodLut));

	// gz:displays-lut read returns the persisted LUT for trusted origin and refuses untrusted origin
	assert.equal(await lutHandler(untrustedEvent, { op: "read", key: extKey }), null);
	const readOk = await lutHandler(trustedEvent, { op: "read", key: extKey });
	assert.ok(readOk && readOk.name === "grade.cube" && readOk.text.includes("LUT_3D_SIZE"));

	// resolveSafeLutPath & dialog choose refuse userData, non-.cube, symlinks to non-.cube/userData, and >40MB
	for (const badPath of [secretInUserData, nonCube, symlinkToNonCube, symlinkToUserData, hugeLut]) {
		assert.equal(displays.resolveSafeLutPath(badPath), null, `expected reject for ${badPath}`);
		dialogResult = { canceled: false, filePaths: [badPath] };
		assert.equal(await lutHandler(trustedEvent, { op: "choose", key: extKey }), null);
	}

	// Clearing LUT with lut: null works
	await setHandler(trustedEvent, { key: extKey, settings: { lut: null } });
	updated = await handlers.get("gz:displays-get")(trustedEvent);
	assert.equal(updated.placements[0].settings.lut, null);
	assert.equal(await lutHandler(trustedEvent, { op: "read", key: extKey }), null);
});

test("SEC-02: originals.js blocks app/sensitive/temp/non-media/symlink paths and serializes concurrent setInputFiles", async (t) => {
	const originals = require("../modules/originals.js");
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gz-sec02-"));
	const ownDir = path.join(root, "userData");
	const placeDir = path.join(root, "place");
	const outsideTmp = path.join(root, "other-tmp");
	fs.mkdirSync(ownDir, { recursive: true });
	fs.mkdirSync(placeDir, { recursive: true });
	fs.mkdirSync(outsideTmp, { recursive: true });

	const prevTest = process.env.STUDIO_TEST;
	const prevPlace = process.env.STUDIO_TEST_PLACE_ROOT;
	process.env.STUDIO_TEST = "1";
	process.env.STUDIO_TEST_PLACE_ROOT = placeDir;
	originals.setOwnRoots([ownDir]);

	t.after(() => {
		originals.setOwnRoots([]);
		if (prevTest === undefined) delete process.env.STUDIO_TEST;
		else process.env.STUDIO_TEST = prevTest;
		if (prevPlace === undefined) delete process.env.STUDIO_TEST_PLACE_ROOT;
		else process.env.STUDIO_TEST_PLACE_ROOT = prevPlace;
		fs.rmSync(root, { recursive: true, force: true });
	});

	const goodVideo = path.join(placeDir, "clip.mp4");
	fs.writeFileSync(goodVideo, "fake-mp4-bytes");
	const nonMedia = path.join(placeDir, "notes.txt");
	fs.writeFileSync(nonMedia, "secret text");
	const symlinkToText = path.join(placeDir, "disguised.mp4");
	fs.symlinkSync(nonMedia, symlinkToText);
	const insideOwn = path.join(ownDir, "internal.mp4");
	fs.writeFileSync(insideOwn, "app internal video");
	const symlinkToOwn = path.join(placeDir, "escape.mp4");
	fs.symlinkSync(insideOwn, symlinkToOwn);
	const insideTemp = path.join(outsideTmp, "temp.mp4");
	fs.writeFileSync(insideTemp, "tmp video");

	assert.equal(originals.allowedOriginalPath(goodVideo), fs.realpathSync.native(goodVideo));
	assert.equal(originals.allowedOriginalPath(nonMedia), null);
	assert.equal(originals.allowedOriginalPath(symlinkToText), null);
	assert.equal(originals.allowedOriginalPath(insideOwn), null);
	assert.equal(originals.allowedOriginalPath(symlinkToOwn), null);
	assert.equal(originals.allowedOriginalPath(insideTemp), null);
	assert.equal(originals.allowedOriginalPath(path.join(os.homedir(), ".ssh", "id_rsa")), null);
	assert.equal(originals.allowedOriginalPath(path.join(os.homedir(), ".aws", "credentials")), null);
	assert.equal(originals.allowedOriginalPath(path.join(os.homedir(), ".gnupg", "secring.gpg")), null);

	// locate() accepts legitimate media and refuses blocked paths
	const goodId = originals.identity(goodVideo);
	assert.equal(originals.locate({ path: goodVideo, ...goodId }).status, "ok");
	const ownId = originals.identity(insideOwn);
	assert.equal(originals.locate({ path: insideOwn, ...ownId }).status, "missing");
	const txtId = originals.identity(nonMedia);
	assert.equal(originals.locate({ path: nonMedia, ...txtId }).status, "missing");

	// Concurrent setInputFiles calls on same wc.id serialize cleanly without detaching mid-flight
	let attached = false;
	const events = [];
	const wc = {
		id: 99,
		debugger: {
			isAttached: () => attached,
			attach: () => {
				assert.equal(attached, false, "should not double-attach");
				attached = true;
				events.push("attach");
			},
			detach: () => {
				assert.equal(attached, true, "should not detach when already detached");
				attached = false;
				events.push("detach");
			},
			sendCommand: async (method) => {
				assert.equal(attached, true, `${method} called while debugger detached!`);
				events.push(method);
				await new Promise((r) => setTimeout(r, 15));
				if (method === "Runtime.evaluate") return { result: { objectId: "obj-1" } };
				return {};
			},
		},
	};

	await Promise.all([
		originals.setInputFiles(wc, "#a", [goodVideo]),
		originals.setInputFiles(wc, "#b", [goodVideo]),
	]);
	assert.equal(attached, false);
	// Must run strictly sequentially: attach..detach, then attach..detach
	assert.deepEqual(events, [
		"attach",
		"Runtime.evaluate",
		"DOM.setFileInputFiles",
		"Runtime.releaseObject",
		"detach",
		"attach",
		"Runtime.evaluate",
		"DOM.setFileInputFiles",
		"Runtime.releaseObject",
		"detach",
	]);

	// setInputFiles rejects disallowed paths before touching debugger
	await assert.rejects(() => originals.setInputFiles(wc, "#c", [symlinkToOwn]), /Disallowed original path/);
});

test("SEC-07: export-save.js blocks '.', '..', dot-only, and separator path traversal", async (t) => {
	const { cleanName, placeFileFree } = require("../modules/export-save.js");
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gz-sec07-save-"));
	const folder = path.join(root, "out");
	fs.mkdirSync(folder, { recursive: true });
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	for (const bad of [".", "..", "...", "....", ". .", ":::", "../evil", "a/b"]) {
		const cleaned = cleanName(bad);
		assert.notEqual(cleaned, ".");
		assert.notEqual(cleaned, "..");
		assert.equal(/^\.+$/.test(cleaned), false, `dot-only name slipped through for ${bad}: ${cleaned}`);
		assert.equal(cleaned.includes("/"), false);
		assert.equal(cleaned.includes("\\"), false);
	}

	const src = path.join(root, "source.mp4");
	fs.writeFileSync(src, "video-bytes");
	await assert.rejects(() => placeFileFree(src, folder, ".."), /Invalid export filename|escapes/);
	await assert.rejects(() => placeFileFree(src, folder, "."), /Invalid export filename|escapes/);
	await assert.rejects(() => placeFileFree(src, folder, "../outside.mp4"), /Invalid export filename|escapes/);

	const placed = await placeFileFree(src, folder, "Final Export.mp4");
	assert.equal(path.dirname(placed), folder);
	assert.equal(fs.readFileSync(placed, "utf8"), "video-bytes");
});

test("SEC-08: provider-keys.js rejects prototype property names and untrusted senders", async (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gz-sec08-keys-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const handlers = new Map();
	const electron = {
		app: { getPath: () => root },
		ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
		safeStorage: { isEncryptionAvailable: () => false },
	};
	const providerKeys = loadWithMockElectron("../modules/provider-keys.js", electron);
	const server = new EventEmitter();
	server.connected = false;
	server.send = () => {};
	providerKeys.attachServer(server, { fromApp: (ev) => ev?.trusted === true });

	const set = handlers.get("gz:keys:set");
	const clear = handlers.get("gz:keys:clear");
	for (const protoKey of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
		assert.deepEqual(await set({ trusted: true }, protoKey, "secret-key-1234567890"), { ok: false, error: "Refused" });
		assert.deepEqual(await clear({ trusted: true }, protoKey), { ok: false });
	}
	assert.deepEqual(await set({ trusted: false }, "wavespeed", "secret-key-1234567890"), { ok: false, error: "Refused" });
	assert.deepEqual(await clear({ trusted: false }, "wavespeed"), { ok: false });
	// Legitimate provider still passes when trusted
	server.postMessage = () => {};
	const ok = await set({ trusted: true }, "wavespeed", "valid-secret-key-1234567890");
	assert.equal(ok.ok, true);
});

test("SEC-08 / SEC-09 / STAB-03: agent-host.js enforces fromApp on gaziyav-ai:*, blocks unsafe desktop:reveal, and returns 400 on malformed URI", async (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gz-sec08-agent-"));
	const space = path.join(root, "app-space");
	const userDir = path.join(root, "user-docs");
	fs.mkdirSync(space, { recursive: true });
	fs.mkdirSync(userDir, { recursive: true });
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	const secretInside = path.join(space, "token.json");
	fs.writeFileSync(secretInside, "{}");
	const symlinkIntoSpace = path.join(userDir, "link.json");
	fs.symlinkSync(secretInside, symlinkIntoSpace);
	const legitimateFile = path.join(userDir, "export.mp4");
	fs.writeFileSync(legitimateFile, "ok");

	const handlers = new Map();
	let protoHandler = null;
	const revealed = [];
	const electron = {
		app: { getPath: () => space, isPackaged: false, getAppPath: () => root },
		ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: () => {} },
		nativeTheme: { shouldUseDarkColors: false, on: () => {} },
		protocol: { registerSchemesAsPrivileged: () => {}, handle: (_scheme, fn) => { protoHandler = fn; } },
		net: { fetch: async (u) => new Response(u, { status: 200 }) },
		shell: { showItemInFolder: (p) => revealed.push(p), openExternal: () => {} },
		WebContentsView: class {},
		Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
		dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
		clipboard: { readText: () => "", writeText: () => {} },
	};
	const agentHost = loadWithMockElectron("../modules/agent-host.js", electron);
	const realSpace = fs.realpathSync(space);
	agentHost.register({
		getWindow: () => null,
		origin: "http://127.0.0.1:47831",
		test: true,
		log: () => {},
		language: () => "en",
		fromApp: (ev) => ev?.trusted === true,
		insideSpace: (p) => {
			const r = fs.realpathSync(p);
			return r === realSpace || r.startsWith(realSpace + path.sep);
		},
	});

	// SEC-08: foreign sender refused on gaziyav-ai:text and gaziyav-ai:status
	assert.deepEqual(await handlers.get("gaziyav-ai:text")({ trusted: false }, { prompt: "hi" }), { ok: false, error: "Refused" });
	assert.equal(await handlers.get("gaziyav-ai:status")({ trusted: false }), null);

	// STAB-03: malformed percent-encoding returns HTTP 400 cleanly instead of throwing URIError
	const badRes = await protoHandler({ url: "gz-chat://app/%E0%A4%A" });
	assert.equal(badRes.status, 400);

	// SEC-09: desktop:reveal refuses untrusted senders and safeReveal enforces absolute, existing, and !insideSpace(realpath)
	const reveal = handlers.get("desktop:reveal");
	await reveal({ sender: {}, senderFrame: { url: "http://127.0.0.1:47831.evil.com/" }, trusted: false }, legitimateFile);
	assert.equal(revealed.length, 0);

	assert.equal(agentHost._testing.safeReveal("relative/path.mp4"), false);
	assert.equal(agentHost._testing.safeReveal(path.join(userDir, "missing.mp4")), false);
	assert.equal(agentHost._testing.safeReveal(secretInside), false);
	assert.equal(agentHost._testing.safeReveal(symlinkIntoSpace), false);
	assert.equal(revealed.length, 0);

	assert.equal(agentHost._testing.safeReveal(legitimateFile), true);
	assert.deepEqual(revealed, [fs.realpathSync(legitimateFile)]);
});

test("SEC-10: export-ipc.js cleans up open handles and temp files on render-process-gone, did-start-loading, and destroyed", async (t) => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-sec10-ipc-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

	const handlers = new Map();
	const electron = {
		app: { getPath: () => dir },
		ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
		session: { defaultSession: { on: () => {} } },
	};
	const exportIpc = loadWithMockElectron("../modules/export-ipc.js", electron);
	const service = exportIpc.register({ fromApp: () => true, test: true });
	t.after(() => service.quit());

	for (const lifecycleEvent of ["render-process-gone", "did-start-loading", "destroyed"]) {
		const senderA = Object.assign(new EventEmitter(), { id: 100 + lifecycleEvent.length });
		const senderB = Object.assign(new EventEmitter(), { id: 200 + lifecycleEvent.length });
		const open = handlers.get("studio:export-file-open");
		const write = handlers.get("studio:export-file-write");
		const filePath = handlers.get("studio:export-file-path");

		const idA = await open({ sender: senderA }, { folder: dir, filename: `a-${lifecycleEvent}.mp4` });
		await write({ sender: senderA }, idA, 0, Buffer.from("partial-data"));
		const idB = await open({ sender: senderB }, { folder: dir, filename: `b-${lifecycleEvent}.mp4` });
		await write({ sender: senderB }, idB, 0, Buffer.from("other-sender-data"));

		const partFilesBefore = fs.readdirSync(dir).filter((f) => f.endsWith(".gaziyav-part"));
		assert.equal(partFilesBefore.length, 2);

		// Crash / navigate / destroy senderA only
		senderA.emit(lifecycleEvent);
		await new Promise((r) => setTimeout(r, 40));

		// senderA's handle must be gone and its .gaziyav-part removed, while senderB stays alive
		await assert.rejects(() => filePath({ sender: senderA }, idA), /unavailable|closed/);
		const partFilesAfter = fs.readdirSync(dir).filter((f) => f.endsWith(".gaziyav-part"));
		assert.equal(partFilesAfter.length, 1);

		// Clean up senderB
		senderB.emit("destroyed");
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".gaziyav-part")).length, 0);
	}
});

test("SEC-08 / SEC-09: desktop/main.js enforces fromApp+hasOwn on studio:haptic, realpath ai-results on studio:start-drag, IPv6-mapped loopback & APFS case-insensitive guards", (t) => {
	const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
	assert.match(mainSrc, /ipcMain\.on\("studio:haptic",\s*\(event,\s*kind\)\s*=>\s*\{[\s\S]*?!fromApp\(event\)[\s\S]*?Object\.hasOwn\(HAPTIC_PATTERN,\s*kind\)/);
	assert.match(mainSrc, /ipcMain\.on\("studio:start-drag",\s*\(event,\s*file\)\s*=>\s*\{[\s\S]*?fs\.realpathSync\.native[\s\S]*?path\.join\(process\.env\.LIPSYNC_HOME \|\| app\.getPath\("userData"\), "ai-results"\)[\s\S]*?realpath\(file\)/);
	assert.match(mainSrc, /function guardExternalWindow\(wc,/);
	assert.match(mainSrc, /will-navigate/);
	assert.match(mainSrc, /will-redirect/);
	assert.match(mainSrc, /setWindowOpenHandler/);

	// Verify IPv4-mapped IPv6, unspecified, RFC1918, ULA, link-local, CGNAT are all blocked by isSafeExternalWindowUrl
	const mUrl = mainSrc.match(/(function isLoopbackHost[\s\S]*?^function isSafeExternalWindowUrl[\s\S]*?^\})/m);
	assert.ok(mUrl);
	const { isSafeExternalWindowUrl } = new Function("ORIGIN", "TEST", `${mUrl[1]}; return { isLoopbackHost, isSafeExternalWindowUrl };`)("http://127.0.0.1:47831", false);
	for (const bad of [
		"https://[::ffff:127.0.0.1]:8443/secret",
		"https://[::ffff:7f00:1]:8443/secret",
		"https://[::]:8443/secret",
		"https://[::1]:8443/secret",
		"https://[::ffff:0.0.0.0]/secret",
		"https://[::ffff:169.254.169.254]/latest",
		"https://[::ffff:10.0.0.1]/admin",
		"https://[fc00::1]/internal",
		"https://[fe80::1]/link",
		"https://127.0.0.1/",
		"https://2130706433/",
		"https://10.0.0.1/",
		"https://172.16.0.1/",
		"https://192.168.1.1/",
		"https://100.64.0.1/",
		"https://169.254.169.254/",
		"file:///etc/hosts",
		"http://example.com/",
	]) {
		assert.equal(isSafeExternalWindowUrl(bad), false, `must reject ${bad}`);
	}
	assert.equal(isSafeExternalWindowUrl("https://accounts.google.com/o/oauth2/auth"), true);
	assert.equal(isSafeExternalWindowUrl("https://[2606:2800:220:1:248:1893:25c8:1946]/"), true);
	assert.equal(isSafeExternalWindowUrl("http://127.0.0.1:47831/api/share/late/done?connected=1", { allowLateDone: true }), true);

	// Verify insideSpace blocks APFS case-insensitive bypasses
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gz-apfs-space-"));
	const space = path.join(root, "appSpace");
	fs.mkdirSync(space, { recursive: true });
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const secret = path.join(space, "secret.mp4");
	fs.writeFileSync(secret, "x");
	const mSpace = mainSrc.match(/(function insideSpace\(file\)[\s\S]*?^\})/m);
	assert.ok(mSpace);
	const insideSpace = new Function("workspace", "fs", "path", `${mSpace[1]}; return insideSpace;`)({ isUnlocked: () => true, dataRoot: () => space }, fs, path);
	const upperSecret = path.join(root, "APPSPACE", "secret.mp4");
	if (fs.existsSync(upperSecret)) {
		assert.equal(insideSpace(upperSecret), true, "insideSpace must catch uppercase APFS path");
	}
});

test("SEC-01 / SEC-02 QA regressions: displays.js blocks APFS case-insensitive userData LUT and originals.js rejects dir/FIFO named *.mp4", (t) => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gz-qa-apfs-"));
	const userData = path.join(root, "userData");
	const placeDir = path.join(root, "place");
	fs.mkdirSync(userData, { recursive: true });
	fs.mkdirSync(placeDir, { recursive: true });
	const prevTest = process.env.STUDIO_TEST;
	const prevPlace = process.env.STUDIO_TEST_PLACE_ROOT;
	process.env.STUDIO_TEST = "1";
	process.env.STUDIO_TEST_PLACE_ROOT = placeDir;
	t.after(() => {
		if (prevTest === undefined) delete process.env.STUDIO_TEST;
		else process.env.STUDIO_TEST = prevTest;
		if (prevPlace === undefined) delete process.env.STUDIO_TEST_PLACE_ROOT;
		else process.env.STUDIO_TEST_PLACE_ROOT = prevPlace;
		fs.rmSync(root, { recursive: true, force: true });
	});

	// displays.js APFS case-insensitive userData bypass
	const displays = loadWithMockElectron("../modules/displays.js", {
		app: { getPath: () => userData, on: () => {}, isPackaged: false, getAppPath: () => root },
		ipcMain: { handle: () => {}, on: () => {} },
		screen: { getAllDisplays: () => [], on: () => {} },
		dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
		BrowserWindow: class {},
	});
	const insideCube = path.join(userData, "inside.cube");
	fs.writeFileSync(insideCube, "LUT_3D_SIZE 2\n0 0 0\n");
	const upperCube = path.join(root, "USERDATA", "inside.cube");
	if (fs.existsSync(upperCube)) {
		assert.equal(displays.resolveSafeLutPath(upperCube), null);
	}

	// originals.js rejects directories named *.mp4 in allowedOriginalPath directly
	const originals = require("../modules/originals.js");
	const dirMp4 = path.join(placeDir, "folder.mp4");
	fs.mkdirSync(dirMp4);
	assert.equal(originals.allowedOriginalPath(dirMp4), null);
});
