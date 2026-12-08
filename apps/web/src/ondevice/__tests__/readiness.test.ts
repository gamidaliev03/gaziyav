import { afterEach, beforeEach, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PYTHON_VERSION } from "../locks";
import { BEATS_WEIGHTS, BEATS_WEIGHTS_BYTES, type ModelSpec, modelSpec } from "../manifest";
import { ondevicePython, ondeviceState, ondeviceStatus, RETOUCH_TEST_PORTRAIT } from "../server";

let directory: string;
let oldModelDirectory: string | undefined;

beforeEach(() => {
	oldModelDirectory = process.env.STUDIO_MODELS_DIR;
	directory = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-readiness-"));
	process.env.STUDIO_MODELS_DIR = directory;
});

afterEach(() => {
	if (oldModelDirectory === undefined) delete process.env.STUDIO_MODELS_DIR;
	else process.env.STUDIO_MODELS_DIR = oldModelDirectory;
	fs.rmSync(directory, { recursive: true, force: true });
});

const status = () => ondeviceStatus().find((model) => model.id === "retouch");

function markInstalled(spec: ModelSpec, original = false) {
	const hash = crypto.createHash("sha256");
	for (const file of spec.files) {
		if (file.optional) continue;
		const variant = original ? file.alt ?? file : file;
		hash.update(`${variant.dest}:${variant.sha256}\n`);
	}
	if (spec.python) hash.update(spec.python.lock).update(PYTHON_VERSION);
	fs.mkdirSync(spec.root(), { recursive: true });
	fs.writeFileSync(path.join(spec.root(), ".installed.json"), JSON.stringify({ fingerprint: hash.digest("hex").slice(0, 16) }));
}

function createSparseFile(name: string, size: number) {
	fs.mkdirSync(path.dirname(name), { recursive: true });
	fs.closeSync(fs.openSync(name, "w"));
	fs.truncateSync(name, size);
}

test("a clean model offers download, while a model missing weights offers repair instead of Ready", () => {
	expect(status()).toMatchObject({ installed: false, verified: false });
	expect(status()?.needsRepair).toBeUndefined();
	const spec = modelSpec("retouch")!;
	markInstalled(spec);
	const python = ondevicePython("retouch");
	createSparseFile(python, 1);
	fs.chmodSync(python, 0o755);
	expect(ondeviceState("retouch").installed).toBe(false);
	expect(status()).toMatchObject({ installed: false, verified: false, needsRepair: true });
});

test("complete earlier installs stay verified, truncated weights and a missing runtime require repair", () => {
	const spec = modelSpec("retouch")!;
	markInstalled(spec, true);
	const python = ondevicePython("retouch");
	createSparseFile(python, 1);
	fs.chmodSync(python, 0o755);
	for (const file of spec.files) {
		if (!file.optional) {
			const original = file.alt ?? file;
			createSparseFile(path.join(spec.root(), original.dest), original.size);
		}
	}
	expect(status()).toMatchObject({ installed: true, verified: true });
	expect(status()?.needsRepair).toBeUndefined();
	const file = spec.files[0].alt ?? spec.files[0];
	const weight = path.join(spec.root(), file.dest);
	fs.truncateSync(weight, file.size - 1);
	expect(status()).toMatchObject({ installed: false, verified: false, needsRepair: true });
	fs.truncateSync(weight, file.size);
	fs.rmSync(python);
	expect(status()).toMatchObject({ installed: false, verified: false, needsRepair: true });
});

test("Settings offers Repair for a bad Whisper file and recognises a usable legacy speech model", () => {
	const spec = modelSpec("whisper")!;
	const file = spec.files[0];
	const weight = path.join(spec.root(), file.dest);
	const previousBin = process.env.STUDIO_BIN_DIR;
	const previousModel = process.env.WHISPER_MODEL;
	// Isolate the bundled, explicit and legacy locations from any models on the developer's machine.
	process.env.STUDIO_BIN_DIR = path.join(directory, "App", "bin");
	delete process.env.WHISPER_MODEL;
	const speech = () => ondeviceStatus().find((model) => model.id === "whisper");
	try {
		fs.mkdirSync(spec.root(), { recursive: true });
		createSparseFile(weight + ".part", 12);
		expect(speech()).toMatchObject({ installed: false, verified: false });
		expect(speech()?.needsRepair).toBeUndefined();
		fs.mkdirSync(weight);
		expect(speech()).toMatchObject({ installed: false, verified: false, needsRepair: true });
		fs.rmdirSync(weight);
		fs.writeFileSync(weight, "broken");
		expect(ondeviceState("whisper").installed).toBe(false);
		expect(speech()?.needsRepair).toBe(true);
		createSparseFile(weight, file.size);
		expect(speech()?.installed).toBe(false);
		const old = path.join(spec.root(), "ggml-tiny.en.bin");
		createSparseFile(old, 2 ** 20);
		const fd = fs.openSync(old, "r+");
		try {
			fs.writeSync(fd, Buffer.from("lmgg"));
		} finally {
			fs.closeSync(fd);
		}
		expect(speech()).toMatchObject({ installed: true, verified: true });
		expect(speech()?.needsRepair).toBeUndefined();
	} finally {
		if (previousBin === undefined) delete process.env.STUDIO_BIN_DIR;
		else process.env.STUDIO_BIN_DIR = previousBin;
		if (previousModel === undefined) delete process.env.WHISPER_MODEL;
		else process.env.WHISPER_MODEL = previousModel;
	}
});

test("the public distribution ships the attributed portrait used by the Retouch install self-test", () => {
	const portrait = path.resolve(import.meta.dir, "../../..", RETOUCH_TEST_PORTRAIT);
	const hash = crypto.createHash("sha256").update(fs.readFileSync(portrait)).digest("hex");
	expect(hash).toBe("50dd40711ed4c656a17910277c5e401d6469cdd23113fc2e829ad7c349b26f19");
});

test("the beat detector requires the converted, pinned weights even when the downloaded checkpoint is present", () => {
	const spec = modelSpec("separate-beats");
	if (!spec) return;
	markInstalled(spec);
	const python = ondevicePython(spec.id);
	createSparseFile(python, 1);
	fs.chmodSync(python, 0o755);
	const checkpoint = spec.files[0];
	createSparseFile(path.join(spec.root(), checkpoint.dest), checkpoint.size);
	expect(ondeviceState(spec.id).installed).toBe(false);
	const weights = path.join(spec.root(), BEATS_WEIGHTS);
	createSparseFile(weights, BEATS_WEIGHTS_BYTES - 1);
	expect(ondeviceState(spec.id).installed).toBe(false);
	fs.truncateSync(weights, BEATS_WEIGHTS_BYTES);
	expect(ondeviceState(spec.id).installed).toBe(false);
});
