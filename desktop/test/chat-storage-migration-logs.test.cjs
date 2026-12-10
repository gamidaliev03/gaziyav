const { test, describe, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

function loadAgentHostWithMockElectron(userDataDir) {
	const origLoad = Module._load;
	const fakeElectron = {
		app: { getPath: () => userDataDir, isPackaged: false, getVersion: () => "1.0.107" },
		ipcMain: { handle: () => {}, on: () => {} },
		WebContentsView: class {},
		shell: { openExternal: async () => {}, showItemInFolder: () => {}, trashItem: async () => {}, openPath: async () => "" },
		dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
		protocol: { registerSchemesAsPrivileged: () => {}, handle: () => {} },
		net: { fetch: async () => new Response("") },
		nativeTheme: { shouldUseDarkColors: true, on: () => {} },
		BrowserWindow: class {},
	};
	Module._load = function patched(request, parent, isMain) {
		if (request === "electron") return fakeElectron;
		return origLoad.call(this, request, parent, isMain);
	};
	try {
		const modPath = require.resolve("../modules/agent-host");
		delete require.cache[modPath];
		return require("../modules/agent-host");
	} finally {
		Module._load = origLoad;
	}
}

let hooksRegistered = false;
function ensureOpenFilmHooks() {
	if (hooksRegistered) return;
	hooksRegistered = true;
	const productUrl = pathToFileURL(path.resolve(__dirname, "../modules/agent/openfilm-runtime/src/product.mjs")).href;
	if (typeof Module.registerHooks === "function") {
		Module.registerHooks({
			resolve(specifier, context, nextResolve) {
				if (specifier === "openfilm/product") return { url: productUrl, shortCircuit: true };
				if (specifier === "diff") return { url: "data:text/javascript,export const structuredPatch=()=>({hunks:[]});export const diffLines=()=>[];export const createPatch=()=>'';", shortCircuit: true };
				return nextResolve(specifier, context);
			},
		});
	}
}

async function loadChatModules() {
	ensureOpenFilmHooks();
	const storeUrl = pathToFileURL(path.resolve(__dirname, "../modules/agent/chat-store.mjs")).href;
	const ipcUrl = pathToFileURL(path.resolve(__dirname, "../modules/agent/chat-ipc.mjs")).href;
	const store = await import(storeUrl);
	const ipc = await import(ipcUrl);
	return { store, ipc };
}

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);

describe("SVC-16: Make chat attachments safe for long multilingual filenames", () => {
	let tmpDir;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc16-"));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test("saves 170 Cyrillic chars, 90 emoji, combining marks, punctuation-only names and duplicates safely on native FS", async () => {
		const { store } = await loadChatModules();
		const fixtures = [
			{ name: `${"Ж".repeat(170)}.jpg`, bytes: JPEG_BYTES, ext: ".jpg", mime: "image/jpeg" },
			{ name: `${"🎬".repeat(90)}.jpg`, bytes: JPEG_BYTES, ext: ".jpg", mime: "image/jpeg" },
			{ name: `${"e\u0301".repeat(120)}.png`, bytes: PNG_BYTES, ext: ".png", mime: "image/png" },
			{ name: "....???.jpg", bytes: JPEG_BYTES, ext: ".jpg", mime: "image/jpeg" },
			{ name: '<>:"|?*.png', bytes: PNG_BYTES, ext: ".png", mime: "image/png" },
			{ name: "---!!!", bytes: Buffer.from("hello"), ext: "", mime: "application/octet-stream" },
		];

		const seenPaths = new Set();
		for (const f of fixtures) {
			// Save twice to verify collision-safe duplicate naming
			for (let copy = 0; copy < 2; copy++) {
				const res = store.saveAttachment(tmpDir, f.name, f.bytes);
				assert.ok(res.path.startsWith(".film/attachments/"));
				assert.equal(seenPaths.has(res.path), false, `duplicate path produced: ${res.path}`);
				seenPaths.add(res.path);

				const storedName = path.basename(res.path);
				assert.ok(Buffer.byteLength(storedName, "utf8") <= 255, `NFC bytes exceeded 255: ${Buffer.byteLength(storedName, "utf8")}`);
				assert.ok(Buffer.byteLength(storedName.normalize("NFD"), "utf8") <= 255, "NFD bytes exceeded 255");
				assert.equal(storedName.isWellFormed(), true, "stored filename contains broken Unicode / lone surrogates");
				assert.equal(res.extension, f.ext);
				assert.equal(res.mediaType, f.mime);
				assert.equal(res.sha256, sha256(f.bytes));
				assert.equal(res.size, f.bytes.length);
				if (f.ext) assert.ok(storedName.endsWith(f.ext), `expected extension ${f.ext} in ${storedName}`);

				const full = path.join(tmpDir, res.path);
				const diskBytes = fs.readFileSync(full);
				assert.deepEqual(diskBytes, f.bytes);
			}
		}
	});

	test("rejects empty files without writing anything", async () => {
		const { store } = await loadChatModules();
		assert.throws(() => store.saveAttachment(tmpDir, "empty.jpg", new Uint8Array(0)), /empty/i);
		assert.equal(fs.existsSync(path.join(tmpDir, ".film", "attachments")), false);
	});
});

describe("SVC-17: Prevent chat migration from cross-linking attachments and turn ID collisions", () => {
	let tmpDir;
	let agentHost;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc17-"));
		agentHost = loadAgentHostWithMockElectron(tmpDir);
		agentHost._testing.setOpts({ language: () => "en", log: () => {} });
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test("saveTurn prevents local:1 and local-1 from overwriting each other in either order", async () => {
		const { store } = await loadChatModules();
		const projA = path.join(tmpDir, "order-ab");
		store.saveTurn(projA, { turn: { id: "local:1", createdAt: "2026-01-01T00:00:01Z" }, items: [{ text: "colon turn" }] });
		store.saveTurn(projA, { turn: { id: "local-1", createdAt: "2026-01-01T00:00:02Z" }, items: [{ text: "hyphen turn" }] });
		const loadedA = store.loadChat(projA);
		assert.deepEqual(loadedA.turns.map((t) => t.turn.id), ["local:1", "local-1"]);
		assert.equal(loadedA.turns[0].items[0].text, "colon turn");
		assert.equal(loadedA.turns[1].items[0].text, "hyphen turn");

		const projB = path.join(tmpDir, "order-ba");
		store.saveTurn(projB, { turn: { id: "local-1", createdAt: "2026-01-01T00:00:01Z" }, items: [{ text: "hyphen turn" }] });
		store.saveTurn(projB, { turn: { id: "local:1", createdAt: "2026-01-01T00:00:02Z" }, items: [{ text: "colon turn" }] });
		const loadedB = store.loadChat(projB);
		assert.deepEqual(loadedB.turns.map((t) => t.turn.id), ["local-1", "local:1"]);
	});

	test("migrates two projects with distinct frame.png bytes, deduplicates identical assets, handles crash before marker, and preserves originals", async () => {
		const { store } = await loadChatModules();
		const srcRoot = path.join(tmpDir, "projects");
		const targetDir = path.join(srcRoot, "_all");
		fs.mkdirSync(targetDir, { recursive: true });

		const bytesA = Buffer.concat([PNG_BYTES, Buffer.from("PROJECT-A-UNIQUE-FRAME")]);
		const bytesB = Buffer.concat([PNG_BYTES, Buffer.from("PROJECT-B-DIFFERENT-FRAME")]);
		const sharedBytes = Buffer.concat([JPEG_BYTES, Buffer.from("IDENTICAL-SHARED-ASSET")]);

		// Seed project A
		const projA = path.join(srcRoot, "proj-a");
		fs.mkdirSync(path.join(projA, ".film", "attachments"), { recursive: true });
		fs.mkdirSync(path.join(projA, ".film", "chat", "turns"), { recursive: true });
		fs.mkdirSync(path.join(projA, ".film", "logs"), { recursive: true });
		fs.writeFileSync(path.join(projA, ".film", "attachments", "frame.png"), bytesA);
		fs.writeFileSync(path.join(projA, ".film", "attachments", "shared.jpg"), sharedBytes);
		fs.writeFileSync(path.join(projA, ".film", "chat", "sessions.json"), JSON.stringify({
			version: 1,
			last: "sess-a",
			sessions: [{ id: "sess-a", title: "Project A chat", updatedAt: "2026-01-01T10:00:00Z" }],
		}));
		fs.writeFileSync(path.join(projA, ".film", "chat", "turns", "local-1.json"), JSON.stringify({
			turn: { id: "local:1", sessionId: "sess-a", createdAt: "2026-01-01T10:00:00Z" },
			items: [{ kind: "attachment", path: ".film/attachments/frame.png" }, { kind: "attachment", path: ".film/attachments/shared.jpg" }],
		}));
		fs.writeFileSync(path.join(projA, ".film", "logs", "local-1.jsonl"), `${JSON.stringify({ t: 1, kind: "prompt", meta: { turnId: "local:1" }, text: "See .film/attachments/frame.png" })}\n`);

		// Seed project B (same attachment name frame.png with DIFFERENT bytes, same turn ID local:1!)
		const projB = path.join(srcRoot, "proj-b");
		fs.mkdirSync(path.join(projB, ".film", "attachments"), { recursive: true });
		fs.mkdirSync(path.join(projB, ".film", "chat", "turns"), { recursive: true });
		fs.mkdirSync(path.join(projB, ".film", "logs"), { recursive: true });
		fs.writeFileSync(path.join(projB, ".film", "attachments", "frame.png"), bytesB);
		fs.writeFileSync(path.join(projB, ".film", "attachments", "shared.jpg"), sharedBytes);
		fs.writeFileSync(path.join(projB, ".film", "chat", "sessions.json"), JSON.stringify({
			version: 1,
			last: "sess-b",
			sessions: [{ id: "sess-b", title: "Project B chat", updatedAt: "2026-01-02T10:00:00Z" }],
		}));
		fs.writeFileSync(path.join(projB, ".film", "chat", "turns", "local-1.json"), JSON.stringify({
			turn: { id: "local:1", sessionId: "sess-b", createdAt: "2026-01-02T10:00:00Z" },
			items: [{ kind: "attachment", path: ".film/attachments/frame.png" }, { kind: "attachment", path: ".film/attachments/shared.jpg" }],
		}));
		fs.writeFileSync(path.join(projB, ".film", "logs", "local-1.jsonl"), `${JSON.stringify({ t: 2, kind: "prompt", meta: { turnId: "local:1" }, text: "Review .film/attachments/frame.png" })}\n`);

		// Run 1: simulate failure right before marker creation
		assert.throws(() => {
			agentHost._testing.migrateOldChats({
				srcRoot,
				targetDir,
				beforeMarker: () => { throw new Error("simulated crash before marker"); },
			});
		}, /simulated crash/);
		assert.equal(fs.existsSync(path.join(targetDir, ".merged-1")), false);

		// Run 2: resume migration cleanly
		const res2 = agentHost._testing.migrateOldChats({ srcRoot, targetDir });
		assert.equal(res2.skipped, false);
		assert.equal(fs.existsSync(path.join(targetDir, ".merged-1")), true);

		// Run 3: idempotent replay after marker exists
		const res3 = agentHost._testing.migrateOldChats({ srcRoot, targetDir });
		assert.equal(res3.skipped, true);

		// Verify merged chat via chat-store loadChat (simulating restart)
		const mergedChat = store.loadChat(targetDir);
		assert.equal(mergedChat.sessions.length, 2, "must have zero duplicate conversations after crash-resume");
		assert.equal(mergedChat.turns.length, 2, "conflicting turn IDs across projects must both survive");

		const turnA = mergedChat.turns.find((t) => t.turn.sessionId === "sess-a");
		const turnB = mergedChat.turns.find((t) => t.turn.sessionId === "sess-b");
		assert.ok(turnA && turnB);
		assert.notEqual(turnA.turn.id, turnB.turn.id);

		// Both attachments resolve to their exact original hashes!
		const framePathA = turnA.items[0].path;
		const framePathB = turnB.items[0].path;
		assert.notEqual(framePathA, framePathB, "distinct frame.png files must not share the same path");
		assert.equal(sha256(fs.readFileSync(path.join(targetDir, framePathA))), sha256(bytesA));
		assert.equal(sha256(fs.readFileSync(path.join(targetDir, framePathB))), sha256(bytesB));

		// Identical shared.jpg deduplicated cleanly
		assert.equal(turnA.items[1].path, ".film/attachments/shared.jpg");
		assert.equal(turnB.items[1].path, ".film/attachments/shared.jpg");
		assert.equal(sha256(fs.readFileSync(path.join(targetDir, ".film/attachments/shared.jpg"))), sha256(sharedBytes));

		// Project B's migrated log also points to Project B's rewritten frame path
		const logB = store.readLog(targetDir, turnB.turn.id);
		assert.ok(logB && logB.events[0].text.includes(framePathB));

		// Original project folders retain their exact original hashes untouched
		assert.equal(sha256(fs.readFileSync(path.join(projA, ".film", "attachments", "frame.png"))), sha256(bytesA));
		assert.equal(sha256(fs.readFileSync(path.join(projB, ".film", "attachments", "frame.png"))), sha256(bytesB));
	});
});

describe("SVC-18: Keep fallback log navigation and diagnostic data consistent", () => {
	let tmpDir;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc18-"));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test("reveal uses canonical .film/logs, never creates .film/chat/logs, and does not create an empty tree when logs are absent", async () => {
		const { store, ipc } = await loadChatModules();
		const projDir = path.join(tmpDir, "project");
		fs.mkdirSync(projDir, { recursive: true });

		const handlers = new Map();
		const revealed = [];
		const fakeIpc = { handle: (ch, fn) => handlers.set(ch, fn) };
		ipc.registerChatIpc(fakeIpc, {
			trusted: () => true,
			projects: async () => [projDir],
			dataDir: path.join(tmpDir, "data"),
			reveal: (p) => revealed.push(p),
			trash: async () => {},
			tell: () => {},
			log: () => {},
			filmPutBack: async () => {},
		});

		const revealHandler = handlers.get("desktop:chat:reveal");

		// 1. Missing logs folder: must NOT create .film/logs OR .film/chat/logs
		const missingRes = await revealHandler({}, { project: projDir, turnId: "local:absent" });
		assert.equal(missingRes.ok, false);
		assert.equal(missingRes.code, "no-logs");
		assert.equal(missingRes.missingTurn, true);
		assert.equal(revealed.length, 0);
		assert.equal(fs.existsSync(path.join(projDir, ".film", "logs")), false);
		assert.equal(fs.existsSync(path.join(projDir, ".film", "chat", "logs")), false);

		// 2. Create a valid turn log under canonical .film/logs
		const logWriter = store.openLog(projDir, "local:1");
		logWriter.write("prompt", { meta: { turnId: "local:1" }, text: "hello" });
		logWriter.end();
		await new Promise((r) => setTimeout(r, 30));

		// 3. Reveal with valid turn ID selects exact file inside .film/logs
		const validRes = await revealHandler({}, { project: projDir, turnId: "local:1" });
		assert.equal(validRes.ok, true);
		assert.equal(validRes.revealed, "file");
		assert.equal(revealed[0], path.join(projDir, ".film", "logs", "local~1.jsonl"));

		// 4. Reveal with absent turn ID falls back to canonical .film/logs (NOT .film/chat/logs)
		const fallbackRes = await revealHandler({}, { project: projDir, turnId: "local:does-not-exist" });
		assert.equal(fallbackRes.ok, true);
		assert.equal(fallbackRes.revealed, "dir");
		assert.equal(fallbackRes.missingTurn, true);
		assert.equal(revealed[1], path.join(projDir, ".film", "logs"));
		assert.equal(fs.existsSync(path.join(projDir, ".film", "chat", "logs")), false);
	});

	test("redacts both 10-byte and 20 KiB inline image events and credentials in readLog and diagnostic output", async () => {
		const { store } = await loadChatModules();
		const projDir = path.join(tmpDir, "diag-project");
		fs.mkdirSync(projDir, { recursive: true });

		const smallSentinel = Buffer.from("0123456789").toString("base64"); // 10 bytes
		const largeSentinel = Buffer.alloc(20 * 1024, 0x42).toString("base64"); // 20 KiB
		const secretBearer = "Bearer sk-ant-secret1234567890abcdef";
		const secretApiKey = "sk-live-999999999999999999";

		const writer = store.openLog(projDir, "local:diag");
		writer.write("update", {
			content: { type: "image", mimeType: "image/png", data: smallSentinel },
			headers: { Authorization: secretBearer, apiKey: secretApiKey },
		});
		writer.write("update", {
			content: { type: "image", mimeType: "image/jpeg", data: largeSentinel },
			inlineUrl: { type: "image_url", image_url: { url: `data:image/png;base64,${smallSentinel}` } },
		});
		writer.end();
		await new Promise((r) => setTimeout(r, 40));

		const log = store.readLog(projDir, "local:diag");
		assert.ok(log);
		assert.equal(log.events.length, 2);
		const serialized = JSON.stringify(log);
		assert.equal(serialized.includes(smallSentinel), false, "10-byte image base64 leaked into readLog");
		assert.equal(serialized.includes(largeSentinel), false, "20 KiB image base64 leaked into readLog");
		assert.equal(serialized.includes(secretBearer), false, "Bearer token leaked into readLog");
		assert.equal(serialized.includes(secretApiKey), false, "API key leaked into readLog");

		// Metadata preserved for both events
		assert.equal(log.events[0].content.type, "image");
		assert.equal(log.events[0].content.mimeType, "image/png");
		assert.equal(log.events[0].content.bytes, 10);
		assert.equal(log.events[0].headers.Authorization, "[REDACTED]");
		assert.equal(log.events[0].headers.apiKey, "[REDACTED]");
		assert.equal(log.events[1].content.bytes, 20 * 1024);

		// Also verify raw pre-existing unredacted log file (legacy small line) is redacted by readLog
		const rawFile = path.join(projDir, ".film", "logs", "local~raw.jsonl");
		fs.writeFileSync(rawFile, `${JSON.stringify({
			t: 1,
			kind: "update",
			content: { type: "image", mimeType: "image/png", data: smallSentinel },
			token: "ghp_1234567890abcdef1234567890abcdef",
		})}\n`);
		const rawRead = store.readLog(projDir, "local:raw");
		const rawSerialized = JSON.stringify(rawRead);
		assert.equal(rawSerialized.includes(smallSentinel), false, "legacy raw small image leaked");
		assert.equal(rawSerialized.includes("ghp_1234567890"), false, "credential leaked from raw log");
		assert.equal(rawRead.events[0].content.bytes, 10);
	});
});
