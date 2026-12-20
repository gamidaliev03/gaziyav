const { test, describe, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { setImmediate: nextTick } = require("node:timers/promises");

// Genuine, fully decodable minimal PNG (2x2), JPEG (2x2), WebP (lossless 2x2 + lossy 4x4), and GIF (2x2) fixtures
const VALID_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP8wwACLGCSAQANBAECv1AVswAAAABJRU5ErkJggg==";
const VALID_JPEG_B64 = "/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAwAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAEwAAQEAAAAAAAAAAAAAAAAAAAAHAQEBAAAAAAAAAAAAAAAAAAAFBxABAAAAAAAAAAAAAAAAAAAAABEBAAAAAAAAAAAAAAAAAAAAAP/AABEIAAIAAgMBIgACEQADEQD/2gAMAwEAAhEDEQA/AI4Av4p//9k=";
const VALID_WEBP_LOSSLESS_B64 = "UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAdQwMz+ByKi/wEA";
const VALID_WEBP_LOSSY_B64 = "UklGRjgAAABXRUJQVlA4ICwAAADQAQCdASoEAAQAAgA0JaACdLoB+AADsAD+8Oj3/yC5YXXI1/5sCua5+agAAA==";
const VALID_GIF_B64 = "R0lGODlhAgACAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBIALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgAVfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxsVQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRIqkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0qmy0qpC0qrS0qti0qvyQqgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEBAAfACwAAAAAAgACAAAIBgB/CPwREAA7";

// Undecodable negative fixtures (magic/header-only, missing scan/pixel data, truncated)
const HEADER_ONLY_PNG_8B_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
const IHDR_ONLY_PNG_B64 = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]).toString("base64");
const HEADER_ONLY_JPEG_B64 = Buffer.from([
	0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
	0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]).toString("base64");
const HEADER_ONLY_WEBP_B64 = Buffer.from("RIFF\x04\x00\x00\x00WEBP", "latin1").toString("base64");
const HEADER_ONLY_GIF_B64 = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "latin1").toString("base64");

function loadAgentHostWithMockElectron(userDataDir, electronOverrides = {}) {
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
		...electronOverrides,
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

const providersAiText = require("../modules/providers-ai-text");

describe("SVC-14: Require evidence before answering a visual AI task", () => {
	let tmpDir;
	let agentHost;
	let logs;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc14-"));
		logs = [];
		agentHost = loadAgentHostWithMockElectron(tmpDir);
		agentHost._testing.resetOneShotState();
		agentHost._testing.setOpts({
			language: () => "en",
			log: (...args) => logs.push(args.join(" ")),
		});
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test("blocks mandatory visual task with zero inference requests when ACP agent reports image=false", async () => {
		let promptCalls = 0;
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					constructor(cfg) { this.cfg = cfg; }
					async start() {
						return {
							promptCapabilities: { image: false },
							configOptions: [{ id: "model", category: "model", currentValue: "claude-haiku-3", options: [{ value: "claude-haiku-3", name: "Haiku" }] }],
						};
					}
					async setConfigOption() {}
					async prompt() {
						promptCalls++;
						this.cfg.onUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hallucinated frame review" } });
					}
					close() {}
				},
			},
		});

		const result = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-review",
			prompt: "Compare the two frames",
			requireImages: true,
			expectedImages: 1,
			images: [{ data: VALID_PNG_B64, mime: "image/png" }],
		});

		assert.equal(result.ok, false);
		assert.equal(result.code, "images-unsupported");
		assert.equal(result.model, "claude-haiku-3");
		assert.equal(promptCalls, 0);
	});

	test("blocks mandatory two-frame comparison when one frame has invalid MIME or corrupt bytes (zero inference requests)", async () => {
		let startCalls = 0;
		let promptCalls = 0;
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					async start() {
						startCalls++;
						return { promptCapabilities: { image: true }, configOptions: [] };
					}
					async prompt() { promptCalls++; }
					close() {}
				},
			},
		});

		const badMime = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-compare",
			prompt: "Compare frame 1 and frame 2",
			requireImages: true,
			expectedImages: 2,
			images: [
				{ data: VALID_PNG_B64, mime: "image/png" },
				{ data: Buffer.from("<svg/>").toString("base64"), mime: "image/svg+xml" },
			],
		});

		assert.equal(badMime.ok, false);
		assert.equal(badMime.code, "images-invalid");
		assert.equal(startCalls, 0);
		assert.equal(promptCalls, 0);

		const corruptBytes = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-compare",
			prompt: "Compare frame 1 and frame 2",
			requireImages: true,
			expectedImages: 2,
			images: [
				{ data: VALID_PNG_B64, mime: "image/png" },
				{ data: Buffer.from("not-a-jpeg").toString("base64"), mime: "image/jpeg" },
			],
		});

		assert.equal(corruptBytes.ok, false);
		assert.equal(corruptBytes.code, "images-invalid");
		assert.equal(startCalls, 0);
		assert.equal(promptCalls, 0);
	});

	test("reports actual active model when setConfigOption rejects requested vision model", async () => {
		let sentBlocks = null;
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					constructor(cfg) { this.cfg = cfg; }
					async start() {
						return {
							promptCapabilities: { image: true },
							configOptions: [{
								id: "model",
								category: "model",
								currentValue: "claude-haiku-default",
								options: [
									{ value: "claude-haiku-default", name: "Haiku" },
									{ value: "claude-opus-vision", name: "Opus Vision" },
								],
							}],
						};
					}
					async setConfigOption() {
						throw new Error("model switch denied");
					}
					async prompt(blocks) {
						sentBlocks = blocks;
						this.cfg.onUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "looks sharp" } });
					}
					close() {}
				},
			},
		});

		const result = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-review",
			prompt: "Inspect these two frames",
			model: "opus",
			requireImages: true,
			expectedImages: 2,
			images: [
				{ data: VALID_PNG_B64, mime: "image/png" },
				{ data: VALID_JPEG_B64, mime: "image/jpeg" },
			],
		});

		assert.equal(result.ok, true);
		assert.equal(result.model, "claude-haiku-default");
		assert.equal(result.modelSwitchRejected, true);
		assert.equal(result.requestedModel, "claude-opus-vision");
		// Verify logs report the actual active model, never falsely claiming "on claude-opus-vision"
		const completionLog = logs.find((l) => l.includes("picture(s)) on "));
		assert.ok(completionLog && completionLog.includes("on claude-haiku-default"), `expected actual model in log, got: ${completionLog}`);
		assert.equal(completionLog.includes("on claude-opus-vision"), false);
		// Verify mixed PNG and JPEG inputs preserve exact order and count
		assert.equal(sentBlocks.length, 3);
		assert.equal(sentBlocks[0].type, "text");
		assert.equal(sentBlocks[1].type, "image");
		assert.equal(sentBlocks[1].mimeType, "image/png");
		assert.equal(sentBlocks[2].type, "image");
		assert.equal(sentBlocks[2].mimeType, "image/jpeg");
	});

	test("allows text-only caption tasks normally and explicit informed fallback when allowed", async () => {
		let receivedBlocks = [];
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					constructor(cfg) { this.cfg = cfg; }
					async start() {
						return { promptCapabilities: { image: false }, configOptions: [] };
					}
					async prompt(blocks) {
						receivedBlocks.push(blocks);
						this.cfg.onUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Caption text" } });
					}
					close() {}
				},
			},
		});

		const textOnly = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "captions",
			prompt: "Write a short caption",
		});
		assert.equal(textOnly.ok, true);
		assert.equal(textOnly.text, "Caption text");
		assert.equal(receivedBlocks[0].length, 1);

		const explicitFallback = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-review",
			prompt: "Describe anyway",
			requireImages: true,
			allowTextOnlyFallback: true,
			images: [{ data: VALID_PNG_B64, mime: "image/png" }],
		});
		assert.equal(explicitFallback.ok, true);
		assert.equal(receivedBlocks[1].length, 1);
	});

	test("SVC-R04: rejects header-only, truncated, corrupt-CRC, zero-dimension, and non-decodable images before prompt while accepting genuine PNG/JPEG/WebP/GIF", async () => {
		let startCalls = 0;
		let promptCalls = 0;
		const sentPayloads = [];
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					constructor(cfg) { this.cfg = cfg; }
					async start() {
						startCalls++;
						return { promptCapabilities: { image: true }, configOptions: [] };
					}
					async prompt(blocks) {
						promptCalls++;
						sentPayloads.push(blocks);
						this.cfg.onUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "verified visual reply" } });
					}
					close() {}
				},
			},
		});

		// Build additional corrupted variants from valid PNG and JPEG
		const validPngBuf = Buffer.from(VALID_PNG_B64, "base64");
		const truncatedPng = validPngBuf.subarray(0, validPngBuf.length - 10).toString("base64");
		const badCrcPngBuf = Buffer.from(validPngBuf);
		badCrcPngBuf[badCrcPngBuf.length - 16] ^= 0xff; // corrupt IDAT byte (breaks both CRC and zlib)
		const badCrcPng = badCrcPngBuf.toString("base64");

		const validJpegBuf = Buffer.from(VALID_JPEG_B64, "base64");
		const truncatedJpeg = validJpegBuf.subarray(0, validJpegBuf.length - 4).toString("base64"); // missing EOI

		// Zero-dimension PNG (IHDR 0x1 with recomputed CRC, plus IDAT + IEND)
		const zeroDimPng = Buffer.from(validPngBuf);
		zeroDimPng.writeUInt32BE(0, 16); // width = 0

		const negativeCases = [
			["8-byte PNG signature only", HEADER_ONLY_PNG_8B_B64, "image/png"],
			["IHDR-only PNG without IDAT/IEND", IHDR_ONLY_PNG_B64, "image/png"],
			["truncated PNG missing IEND", truncatedPng, "image/png"],
			["corrupt PNG IDAT/CRC", badCrcPng, "image/png"],
			["zero-dimension PNG", zeroDimPng.toString("base64"), "image/png"],
			["header-only JPEG (JFIF+EOI, no SOF/SOS)", HEADER_ONLY_JPEG_B64, "image/jpeg"],
			["truncated JPEG missing EOI", truncatedJpeg, "image/jpeg"],
			["header-only WebP", HEADER_ONLY_WEBP_B64, "image/webp"],
			["header-only GIF without image data", HEADER_ONLY_GIF_B64, "image/gif"],
			["MIME mismatch (valid PNG declared as JPEG)", VALID_PNG_B64, "image/jpeg"],
		];

		for (const [label, data, mime] of negativeCases) {
			const res = await agentHost._testing.oneShotOn({
				agent: "claude",
				task: "required-frame",
				prompt: "Inspect exact frame",
				requireImages: true,
				expectedImages: 1,
				images: [{ data, mime }],
			});
			assert.equal(res.ok, false, `expected reject for ${label}`);
			assert.equal(res.code, "images-invalid", `expected images-invalid for ${label}`);
		}

		// Two-frame comparison with one genuine PNG and one 8-byte PNG header must send ZERO inference requests
		const mixedBad = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-compare",
			prompt: "Compare two frames",
			requireImages: true,
			expectedImages: 2,
			images: [
				{ data: VALID_PNG_B64, mime: "image/png" },
				{ data: HEADER_ONLY_PNG_8B_B64, mime: "image/png" },
			],
		});
		assert.equal(mixedBad.ok, false);
		assert.equal(mixedBad.code, "images-invalid");
		assert.equal(startCalls, 0);
		assert.equal(promptCalls, 0);

		// Genuine two-frame PNG + JPEG passes with exact order preserved
		const goodPair = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-compare",
			prompt: "Compare real PNG and JPEG",
			requireImages: true,
			expectedImages: 2,
			images: [
				{ data: VALID_PNG_B64, mime: "image/png" },
				{ data: VALID_JPEG_B64, mime: "image/jpeg" },
			],
		});
		assert.equal(goodPair.ok, true);
		assert.equal(promptCalls, 1);
		assert.equal(sentPayloads[0].length, 3);
		assert.equal(sentPayloads[0][1].mimeType, "image/png");
		assert.equal(sentPayloads[0][1].data, VALID_PNG_B64);
		assert.equal(sentPayloads[0][2].mimeType, "image/jpeg");
		assert.equal(sentPayloads[0][2].data, VALID_JPEG_B64);

		// Genuine lossless WebP, lossy WebP, and GIF also pass
		const goodWebpGif = await agentHost._testing.oneShotOn({
			agent: "claude",
			task: "frame-compare",
			prompt: "Compare WebP and GIF",
			requireImages: true,
			expectedImages: 3,
			images: [
				{ data: VALID_WEBP_LOSSLESS_B64, mime: "image/webp" },
				{ data: VALID_WEBP_LOSSY_B64, mime: "image/webp" },
				{ data: VALID_GIF_B64, mime: "image/gif" },
			],
		});
		assert.equal(goodWebpGif.ok, true);
		assert.equal(promptCalls, 2);
		assert.deepEqual(
			sentPayloads[1].slice(1).map((b) => b.mimeType),
			["image/webp", "image/webp", "image/gif"],
		);
	});

	test("SVC-R04: respects explicit Codex model choice while safely keeping default for unknown model aliases", async () => {
		const switches = [];
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					constructor(cfg) { this.cfg = cfg; }
					async start() {
						return {
							promptCapabilities: { image: true },
							configOptions: [{
								id: "model",
								category: "model",
								currentValue: "default-model",
								options: [
									{ value: "default-model", name: "Default" },
									{ value: "requested-model", name: "Requested" },
								],
							}],
						};
					}
					async setConfigOption(_id, val) {
						switches.push(val);
						return { currentValue: val };
					}
					async prompt() {
						this.cfg.onUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } });
					}
					close() {}
				},
			},
		});

		const explicit = await agentHost.oneShot({ jobId: "codex-explicit-1", model: "requested-model", task: "text", prompt: "Hi" }, "codex");
		assert.equal(explicit.ok, true);
		assert.equal(explicit.model, "requested-model");
		assert.deepEqual(switches, ["requested-model"]);

		const unknownAlias = await agentHost.oneShot({ jobId: "codex-alias-2", model: "haiku", task: "text", prompt: "Hi" }, "codex");
		assert.equal(unknownAlias.ok, true);
		assert.equal(unknownAlias.model, "default-model");
		assert.deepEqual(switches, ["requested-model"]);
	});

	test("SVC-R04: enforces Electron nativeImage decode check when available and rejects valid-CRC PNG with invalid pixel stream", async () => {
		const zlib = require("node:zlib");
		const makePngChunk = (type, data) => {
			const typeBuf = Buffer.from(type, "ascii");
			const lenBuf = Buffer.alloc(4);
			lenBuf.writeUInt32BE(data.length, 0);
			const crcBuf = Buffer.alloc(4);
			crcBuf.writeUInt32BE(zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
			return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
		};
		const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		// 1) Valid CRC on zero-dimension IHDR (0x1) + valid IDAT + IEND -> must reject
		const ihdrZero = Buffer.from([0, 0, 0, 0, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
		const pngZeroWithValidCrc = Buffer.concat([
			sig,
			makePngChunk("IHDR", ihdrZero),
			makePngChunk("IDAT", zlib.deflateSync(Buffer.from([0, 255, 0, 0]))),
			makePngChunk("IEND", Buffer.alloc(0)),
		]);
		assert.equal(agentHost._testing.verifyDecodableImage(pngZeroWithValidCrc, "image/png"), null);

		// 2) Valid CRC on 1x1 RGB PNG whose inflated pixel buffer has an illegal filter byte (9) -> must reject
		const ihdr1x1 = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
		const pngBadFilter = Buffer.concat([
			sig,
			makePngChunk("IHDR", ihdr1x1),
			makePngChunk("IDAT", zlib.deflateSync(Buffer.from([9, 255, 0, 0]))),
			makePngChunk("IEND", Buffer.alloc(0)),
		]);
		assert.equal(agentHost._testing.verifyDecodableImage(pngBadFilter, "image/png"), null);

		// 3) Electron nativeImage reporting empty bitmap blocks inference
		let promptCalls = 0;
		const hostWithNative = loadAgentHostWithMockElectron(tmpDir, {
			nativeImage: {
				createFromBuffer: () => ({
					isEmpty: () => true,
					getSize: () => ({ width: 0, height: 0 }),
					toBitmap: () => Buffer.alloc(0),
				}),
			},
		});
		hostWithNative._testing.resetOneShotState();
		hostWithNative._testing.setOpts({ language: () => "en", log: () => {} });
		hostWithNative._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					async start() { return { promptCapabilities: { image: true }, configOptions: [] }; }
					async prompt() { promptCalls++; }
					close() {}
				},
			},
		});
		const blocked = await hostWithNative._testing.oneShotOn({
			agent: "claude",
			task: "frame-review",
			prompt: "Describe frame",
			requireImages: true,
			expectedImages: 1,
			images: [{ data: VALID_PNG_B64, mime: "image/png" }],
		});
		assert.equal(blocked.ok, false);
		assert.equal(blocked.code, "images-invalid");
		assert.equal(promptCalls, 0);
	});

	test("SVC-R04: rejects corrupt VP8/VP8L WebP, corrupt GIF LZW, and JPEG undefined DQT/DHT table IDs while accepting real animated WebP/GIF and progressive JPEG", async () => {
		const { spawnSync } = require("node:child_process");
		const makeWebp = (fourcc, chunkData) => {
			const header = Buffer.alloc(20);
			header.write("RIFF", 0, "ascii");
			header.writeUInt32LE(4 + 8 + chunkData.length, 4);
			header.write("WEBP", 8, "ascii");
			header.write(fourcc, 12, "ascii");
			header.writeUInt32LE(chunkData.length, 16);
			return Buffer.concat([header, chunkData]);
		};
		const buildCraftedJpeg = ({ width, height, scanBytes, sofDqtRef = 0, sosHuffRef = 0x00 }) => {
			const soi = Buffer.from([0xff, 0xd8]);
			const dqt = Buffer.concat([Buffer.from([0xff, 0xdb, 0x00, 67, 0x00]), Buffer.alloc(64, 1)]);
			const dhtDc = Buffer.from([0xff, 0xc4, 0x00, 20, 0x00, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x00]);
			const dhtAc = Buffer.from([0xff, 0xc4, 0x00, 20, 0x10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x00]);
			const sof = Buffer.alloc(13);
			sof[0] = 0xff; sof[1] = 0xc0; sof.writeUInt16BE(11, 2);
			sof[4] = 8; sof.writeUInt16BE(height, 5); sof.writeUInt16BE(width, 7);
			sof[9] = 1; sof[10] = 1; sof[11] = 0x11; sof[12] = sofDqtRef;
			const sos = Buffer.from([0xff, 0xda, 0x00, 8, 1, 1, sosHuffRef, 0, 63, 0]);
			const eoi = Buffer.from([0xff, 0xd9]);
			return Buffer.concat([soi, dqt, dhtDc, dhtAc, sof, sos, scanBytes, eoi]);
		};

		const corruptVp8l = makeWebp("VP8L", Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x00, 0xff]));
		const corruptVp8 = makeWebp("VP8 ", Buffer.from([0x30, 0x00, 0x00, 0x9d, 0x01, 0x2a, 0x04, 0x00, 0x04, 0x00, 0xff, 0xff]));
		const corruptGifLzw = Buffer.from([
			0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00,
			0xff, 0x00, 0x00, 0x00, 0xff, 0x00,
			0x2c, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x10, 0x00, 0x00,
			0x08, 0x01, 0xff, 0x00, 0x3b,
		]);
		// 16x16 GIF whose LZW stream sends Clear + EOI immediately (0 decoded pixels instead of 256)
		const emptyPixelsGif = Buffer.from([
			0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00,
			0xff, 0x00, 0x00, 0x00, 0xff, 0x00,
			0x2c, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x10, 0x00, 0x00,
			0x02, 0x01, 0x2c, 0x00, 0x3b, // clear=4 (100), eoi=5 (101) -> 0b00101100 = 0x2c
		]);
		// 1x1 GIF whose first code is invalid (>= clearCode)
		const badFirstCodeGif = Buffer.from([
			0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
			0xff, 0x00, 0x00, 0x00, 0xff, 0x00,
			0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
			0x02, 0x01, 0x3f, 0x00, 0x3b, // code=7 (>= clear=4)
		]);
		const jpegBadDqt = buildCraftedJpeg({ width: 8, height: 8, scanBytes: Buffer.from([0x00]), sofDqtRef: 3, sosHuffRef: 0x00 });
		const jpegBadDht = buildCraftedJpeg({ width: 8, height: 8, scanBytes: Buffer.from([0x00]), sofDqtRef: 0, sosHuffRef: 0x33 });
		const jpegBadScan = buildCraftedJpeg({ width: 8, height: 8, scanBytes: Buffer.from([0xfe, 0xfe]), sofDqtRef: 0, sosHuffRef: 0x00 });

		let promptCalls = 0;
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					constructor(cfg) { this.cfg = cfg; }
					async start() { return { promptCapabilities: { image: true }, configOptions: [] }; }
					async prompt() {
						promptCalls++;
						this.cfg.onUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } });
					}
					close() {}
				},
			},
		});

		const bypassCases = [
			["corrupt-vp8l-26b", corruptVp8l, "image/webp"],
			["corrupt-vp8-32b", corruptVp8, "image/webp"],
			["corrupt-gif-lzw-35b", corruptGifLzw, "image/gif"],
			["empty-pixels-gif", emptyPixelsGif, "image/gif"],
			["bad-first-code-gif", badFirstCodeGif, "image/gif"],
			["jpeg-undefined-dqt-table", jpegBadDqt, "image/jpeg"],
			["jpeg-undefined-dht-table", jpegBadDht, "image/jpeg"],
			["jpeg-corrupt-entropy-scan", jpegBadScan, "image/jpeg"],
		];
		for (const [label, buf, mime] of bypassCases) {
			assert.equal(agentHost._testing.verifyDecodableImage(buf, mime), null, `verifyDecodableImage should reject ${label}`);
			const ans = await agentHost._testing.oneShotOn({
				agent: "claude",
				task: "required-frame",
				prompt: "Describe frame",
				requireImages: true,
				expectedImages: 1,
				images: [{ data: buf.toString("base64"), mime }],
			});
			assert.equal(ans.ok, false, `oneShotOn should reject ${label}`);
			assert.equal(ans.code, "images-invalid", `expected images-invalid for ${label}`);
		}
		assert.equal(promptCalls, 0);

		// Positive counterexamples: minimal 1x1 GIF, animated GIF, animated VP8X WebP, and optimal-Huffman JPEG must pass
		const minimal1x1Gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
		assert.deepEqual(agentHost._testing.verifyDecodableImage(minimal1x1Gif, "image/gif"), { width: 1, height: 1 });

		const gen = (args) => {
			const r = spawnSync("ffmpeg", ["-nostdin", "-v", "error", ...args, "pipe:1"], { maxBuffer: 16 * 1024 * 1024 });
			assert.equal(r.status, 0, `ffmpeg gen failed: ${String(r.stderr)}`);
			return r.stdout;
		};
		// Some CI ffmpeg builds omit libwebp_anim; fall back to a real 16x16 2-frame VP8X animated WebP produced by ffmpeg -c:v libwebp_anim.
		const fallbackAnimWebp = Buffer.from(
			"UklGRr4BAABXRUJQVlA4WAoAAAACAAAADwAADwAAQU5JTQYAAAD/////AABBTk1GGgEAAAAAAAAAAA8AAA8AAPQBAAJWUDggAgEAAPAFAJ0BKhAAEAACADQlsAJ0cgD7ZrlJ/WbfVeAA6Rj9Vf9V6sdyArgFRtzRN8A/UAtnmTLeu8AAAP75Z+J4tyh/ll5vUubBNnKC3h+TRC8d3OlT9HMHMPe5jME4HNecbGvfJM5YIvH0vi3w65/+/8zqoTj5u59BXUnz/r/sZsxMN/QdU1rRF44o7qxT3PYA3GtOrPnEz4BnqchxCSnm/MQKixA8ZLv/x2fvTl1a63WYn/zIbfoZbNePaJGb+MTmR/WvInXyz/eXB0v4xHB2Py96doyn10X8/7qdcV/mm29B7zPZwnf15Qf1yqDb/9GtcS76Um2jFuKZ/6PTRW6q4roAAEFOTUZwAAAAAAAABgAADwAAAgAA9AEAAFZQOCBYAAAAFAQAnQEqEAADAAAANCWwAnS6AfgBSgP4B+QH8A3//OAP8B/AALdTZMAA/vP/O8jOEz9t0Drn+o19/5/bdRq1gZK59jO146UV//Nsk6Ly759iD0dhthQAAA==",
			"base64",
		);
		const animWebpRun = spawnSync(
			"ffmpeg",
			["-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=16x16:rate=2", "-frames:v", "2", "-c:v", "libwebp_anim", "-f", "webp", "pipe:1"],
			{ maxBuffer: 16 * 1024 * 1024 },
		);
		const animWebp = animWebpRun.status === 0 && animWebpRun.stdout.length > 0 ? animWebpRun.stdout : fallbackAnimWebp;
		const animGif = gen(["-f", "lavfi", "-i", "testsrc=size=16x16:rate=2", "-frames:v", "2", "-f", "gif"]);
		const optJpg = gen(["-f", "lavfi", "-i", "testsrc=size=32x24:rate=1", "-frames:v", "1", "-huffman", "optimal", "-f", "mjpeg"]);
		assert.deepEqual(agentHost._testing.verifyDecodableImage(animWebp, "image/webp"), { width: 16, height: 16 });
		assert.deepEqual(agentHost._testing.verifyDecodableImage(animGif, "image/gif"), { width: 16, height: 16 });
		assert.deepEqual(agentHost._testing.verifyDecodableImage(optJpg, "image/jpeg"), { width: 32, height: 24 });
	});
});

describe("SVC-15: Share the model-call ceiling across retries, fallback, JSON repair and reconnects", () => {
	let tmpDir;
	let agentHost;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc15-"));
		agentHost = loadAgentHostWithMockElectron(tmpDir);
		agentHost._testing.resetOneShotState();
		providersAiText._resetJobsForTests();
		agentHost._testing.setOpts({ language: () => "en", log: () => {} });
	});

	afterEach(() => {
		agentHost._testing.setClock(null);
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	test("never exceeds 3 total model sends across fallback + JSON repair even after >120s clock advance", async () => {
		let now = 1_700_000_000_000;
		agentHost._testing.setClock(() => now);

		const calls = [];
		agentHost._testing.setHost({
			agents: {
				AgentSession: class FakeSession {
					constructor(cfg) { this.cfg = cfg; }
					async start() {
						return {
							promptCapabilities: { image: true },
							configOptions: [{
								id: "model",
								category: "model",
								currentValue: "claude-fable",
								options: [
									{ value: "claude-fable", name: "Fable" },
									{ value: "claude-opus", name: "Opus" },
									{ value: "claude-sonnet", name: "Sonnet" },
									{ value: "claude-haiku", name: "Haiku" },
								],
							}],
						};
					}
					async setConfigOption(_id, val) {
						this.selected = val;
					}
					async prompt() {
						const m = this.selected || "claude-fable";
						calls.push({ agent: this.cfg.agent, model: m, at: now });
						if (calls.length <= 2) {
							now += 70_000; // advance 70s per slow failure (>120s total!)
							throw new Error("usage limit reached");
						}
						// 3rd model call returns invalid JSON
						this.cfg.onUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "not valid json" } });
					}
					close() {}
				},
			},
		});

		const server = new EventEmitter();
		server.postMessage = (m) => server.emit(m.type, m);
		let selected = "claude";
		providersAiText.attachServer(server, {
			selectedAgent: () => selected,
			status: () => true,
			text: (req, ag) => agentHost.oneShot(req, ag),
			cancelJob: (jid) => agentHost.cancelOneShotJob(jid),
			now: () => now,
		});

		// Pass 1: walks fable (fail) -> opus (fail) -> sonnet (returns non-JSON) = 3 sends
		const p1 = new Promise((resolve) => server.once("ai-text", resolve));
		server.emit("message", { type: "ai-text-request", id: "req-1", jobId: "logical-job-1", model: "fable", prompt: "Return JSON" });
		const r1 = await p1;
		assert.equal(r1.ok, true);
		assert.equal(r1.text, "not valid json");
		assert.equal(calls.length, 3);

		// Advance clock WELL beyond 120 seconds (180 seconds later!)
		now += 180_000;

		// Pass 2 (JSON repair under the same logical job ID): MUST NOT mint a 4th send!
		const p2 = new Promise((resolve) => server.once("ai-text", resolve));
		server.emit("message", { type: "ai-text-request", id: "req-2", jobId: "logical-job-1", model: "fable", prompt: "Repair JSON" });
		const r2 = await p2;
		assert.equal(r2.ok, false);
		assert.equal(r2.reason, "budget-exhausted");
		assert.equal(calls.length, 3);

		// A brand-new logical job receives its own fresh budget
		const pNew = new Promise((resolve) => server.once("ai-text", resolve));
		server.emit("message", { type: "ai-text-request", id: "req-new", jobId: "logical-job-2", model: "haiku", prompt: "Fresh job" });
		const rNew = await pNew;
		assert.equal(rNew.ok, true);
		assert.equal(calls.length, 4);
	});

	test("switching sidebar provider mid-task before JSON repair routes zero prior content to the new account", async () => {
		const recipients = [];
		let selected = "claude";
		const server = new EventEmitter();
		server.postMessage = (m) => server.emit(m.type, m);

		providersAiText.attachServer(server, {
			selectedAgent: () => selected,
			status: () => true,
			text: async (req, ag) => {
				recipients.push({ agent: ag, prompt: req.prompt, jobId: req.jobId });
				return { ok: true, text: "not json", attempts: 1 };
			},
		});

		const p1 = new Promise((resolve) => server.once("ai-text", resolve));
		server.emit("message", { type: "ai-text-request", id: "t1", jobId: "job-switch", prompt: "Private project text" });
		assert.equal((await p1).ok, true);

		// User switches sidebar provider mid-task from claude -> codex before repair pass
		selected = "codex";

		const p2 = new Promise((resolve) => server.once("ai-text", resolve));
		server.emit("message", { type: "ai-text-request", id: "t2", jobId: "job-switch", prompt: "Repair private project text" });
		const r2 = await p2;
		assert.equal(r2.ok, false);
		assert.equal(r2.reason, "account-changed");
		assert.deepEqual(recipients.map((r) => r.agent), ["claude"]);
	});

	test("preserves 3-attempt ceiling across server reconnect and stops remaining attempts on cancel", async () => {
		let calls = 0;
		const server1 = new EventEmitter();
		server1.postMessage = (m) => server1.emit(m.type, m);
		const opts = {
			selectedAgent: () => "claude",
			status: () => true,
			text: async () => {
				calls++;
				return { ok: false, code: "failed", attempts: 1 };
			},
		};
		providersAiText.attachServer(server1, opts);

		// First request on server1 uses 2 attempts (initial + 1 retry)
		const p1 = new Promise((resolve) => server1.once("ai-text", resolve));
		server1.emit("message", { type: "ai-text-request", id: "r1", jobId: "job-reconnect", prompt: "Do work" });
		await p1;
		assert.equal(calls, 2);

		// Server reconnects and retries the same jobId -> at most 1 remaining attempt (total 3, never 4)
		const server2 = new EventEmitter();
		server2.postMessage = (m) => server2.emit(m.type, m);
		providersAiText.attachServer(server2, opts);

		const p2 = new Promise((resolve) => server2.once("ai-text", resolve));
		server2.emit("message", { type: "ai-text-request", id: "r2", jobId: "job-reconnect", prompt: "Do work" });
		await p2;
		assert.equal(calls, 3);

		const p3 = new Promise((resolve) => server2.once("ai-text", resolve));
		server2.emit("message", { type: "ai-text-request", id: "r3", jobId: "job-reconnect", prompt: "Do work" });
		const r3 = await p3;
		assert.equal(r3.ok, false);
		assert.equal(r3.reason, "budget-exhausted");
		assert.equal(calls, 3);

		// Cancel permanently stops subsequent attempts on the same jobId
		const callsBeforeCancel = calls;
		server2.emit("message", { type: "ai-text-cancel", id: "c1", jobId: "job-cancel-test" });
		// Also test cancelling an active job prevents any further pass
		let activeStarted;
		const waiting = new Promise((r) => { activeStarted = r; });
		providersAiText.attachServer(server2, {
			selectedAgent: () => "claude",
			status: () => true,
			text: ({ signal }) => new Promise((resolve) => {
				calls++;
				signal.addEventListener("abort", () => resolve({ ok: false, code: "cancelled", attempts: 1 }), { once: true });
				activeStarted();
			}),
		});
		server2.emit("message", { type: "ai-text-request", id: "c-req-1", jobId: "job-cancel-live", prompt: "Start" });
		await waiting;
		server2.emit("message", { type: "ai-text-cancel", id: "c-req-1", jobId: "job-cancel-live" });
		await nextTick();
		// A follow-up repair pass for the cancelled job must make zero additional sends
		server2.emit("message", { type: "ai-text-request", id: "c-req-2", jobId: "job-cancel-live", prompt: "Repair" });
		await nextTick();
		assert.equal(calls, callsBeforeCancel + 1);
	});
});

describe("UX-01: Keep provider failures consistent across interface languages", () => {
	let tmpDir;
	let agentHost;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gz-ux01-"));
		agentHost = loadAgentHostWithMockElectron(tmpDir);
		providersAiText._resetJobsForTests();
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	for (const lang of ["en", "ru"]) {
		test(`classifies offline, timeout, limit and sign-in identically in ${lang.toUpperCase()} even with Russian Codex connect wording`, async () => {
			agentHost._testing.setOpts({ language: () => lang, log: () => {} });
			const codexConnectText = agentHost._testing.words("codex").connect;

			const cases = [
				{ code: "offline", errorText: codexConnectText, expectedReason: "offline", expectedMessage: "The selected AI service couldn't be reached. Check your internet connection." },
				{ code: "timeout", errorText: codexConnectText, expectedReason: "timeout", expectedMessage: "The selected AI service couldn't be reached. Check your internet connection." },
				{ code: "limit", errorText: codexConnectText, expectedReason: "limit", expectedMessage: "The selected AI account has reached its usage limit." },
				{ code: "sign-in", errorText: codexConnectText, expectedReason: "sign-in", expectedMessage: "Sign in to the AI account selected in the right sidebar." },
			];

			for (const c of cases) {
				const server = new EventEmitter();
				const replies = [];
				server.postMessage = (m) => {
					if (m.type === "ai-text") replies.push(m);
					server.emit(m.type, m);
				};
				providersAiText.attachServer(server, {
					selectedAgent: () => "codex",
					status: () => true,
					text: async () => ({ ok: false, code: c.code, error: c.errorText }),
				});

				const replyPromise = new Promise((resolve) => server.once("ai-text", resolve));
				const id = `ux01-${lang}-${c.code}`;
				server.emit("message", { type: "ai-text-request", id, prompt: "Write a title" });
				const reply = await replyPromise;
				await nextTick();

				assert.equal(replies.length, 1, "each request must produce exactly one terminal reply");
				assert.equal(reply.ok, false);
				assert.equal(reply.reason, c.expectedReason);
				assert.equal(reply.error, c.expectedMessage);
				if (c.code === "offline" || c.code === "timeout" || c.code === "limit") {
					assert.notEqual(reply.reason, "sign-in");
					assert.equal(/sign in/i.test(reply.error), false);
				}
			}
		});
	}

	test("agent-host classifyOneShotError never attaches sign-in connect copy to offline or limit failures in EN or RU", () => {
		for (const lang of ["en", "ru"]) {
			agentHost._testing.setOpts({ language: () => lang, log: () => {} });
			for (const agent of ["claude", "codex"]) {
				const connectMsg = agentHost._testing.words(agent).connect;
				const offline = agentHost._testing.classifyOneShotError(new Error("ENOTFOUND api.openai.com"), agent);
				assert.equal(offline.code, "offline");
				assert.notEqual(offline.error, connectMsg);

				const timeout = agentHost._testing.classifyOneShotError(new Error("ETIMEDOUT request timed out"), agent);
				assert.equal(timeout.code, "timeout");
				assert.notEqual(timeout.error, connectMsg);

				const limit = agentHost._testing.classifyOneShotError(new Error("usage limit exceeded"), agent);
				assert.equal(limit.code, "limit");
				assert.notEqual(limit.error, connectMsg);

				const signIn = agentHost._testing.classifyOneShotError(Object.assign(new Error("401 unauthorized"), { code: "sign-in" }), agent);
				assert.equal(signIn.code, "sign-in");
				assert.equal(signIn.error, connectMsg);
			}
		}
	});
});
