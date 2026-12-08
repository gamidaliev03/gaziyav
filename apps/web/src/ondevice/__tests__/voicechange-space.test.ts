import { expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PYTHON_VERSION } from "../locks";
import { modelSpec } from "../manifest";
import { installBytes, startInstall } from "../server";

test.skipIf(process.platform !== "darwin")("OpenVoice reserves the unpacked Python environment and cache, crediting resumable files", () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "voicechange-space-"));
	const old = process.env.STUDIO_MODELS_DIR;
	process.env.STUDIO_MODELS_DIR = tmp;
	const put = (file: string, content = "") => {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, content);
	};
	try {
		const base = modelSpec("voicechange")!;
		const spec = { ...base, files: [{ ...base.files[0], dest: "converter/test", size: 100 }] };
		const temp = spec.root() + ".partial";
		const cold = installBytes(spec);
		expect(cold).toBeGreaterThan(1_500_000_000);
		put(path.join(temp, "converter/test.part"), "x".repeat(40));
		expect(installBytes(spec)).toBe(cold - 40);
		const python = path.join(tmp, "Runtime/python", `cpython-${PYTHON_VERSION}-macos-aarch64-none/bin/python3.11`);
		put(python);
		const env = path.join(temp, "env");
		put(path.join(env, "pyvenv.cfg"), "home = " + path.dirname(python));
		put(path.join(env, "bin/python"));
		for (const [, pkg, version] of base.python!.lock.matchAll(/^([\w.-]+)==([\w.]+)\s/gm)) {
			put(path.join(env, "lib/python3.11/site-packages", `${pkg.replace(/[-.]/g, "_")}-${version}.dist-info`, "RECORD"));
		}
		expect(installBytes(spec)).toBe(60);
		fs.renameSync(temp, spec.root());
		expect(installBytes(spec, true)).toBeGreaterThan(600_000_000); // Repair explicitly reinstalls the wheels.
		expect(installBytes(spec, true)).toBeLessThan(cold);
	} finally {
		if (old === undefined) delete process.env.STUDIO_MODELS_DIR;
		else process.env.STUDIO_MODELS_DIR = old;
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test.skipIf(process.platform !== "darwin" || process.arch !== "arm64" || Number(os.release().split(".")[0]) < 23)("local Retouch and Demucs reject insufficient space before changing downloaded files", async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "model-space-"));
	const previous = process.env.STUDIO_MODELS_DIR;
	process.env.STUDIO_MODELS_DIR = tmp;
	const previousBin = process.env.STUDIO_BIN_DIR;
	const bin = path.join(tmp, "bin");
	process.env.STUDIO_BIN_DIR = bin;
	fs.mkdirSync(bin);
	for (const name of ["local-faceswap.py", "lipmarks", "local-separate.py", "uv"]) fs.writeFileSync(path.join(bin, name), "");
	const diskApi: { statfsSync(path: fs.PathLike): fs.StatsFs } = fs;
	const actual = diskApi.statfsSync(tmp);
	const disk = spyOn(diskApi, "statfsSync").mockReturnValue({ ...actual, bavail: 1 });
	try {
		for (const id of ["retouch", "separate"] as const) {
			const spec = modelSpec(id)!;
			const cold = installBytes(spec);
			expect(cold).toBeGreaterThan(1_500_000_000);
			const file = spec.files.find((file) => file.size > 100_000)!;
			const partial = path.join(spec.root() + ".partial", file.dest + ".part");
			fs.mkdirSync(path.dirname(partial), { recursive: true });
			const saved = Buffer.alloc(65_536, 7);
			fs.writeFileSync(partial, saved);
			expect(installBytes(spec)).toBe(cold - saved.length);
			await expect(startInstall(id)).rejects.toThrow("Not enough disk space");
			expect(fs.readFileSync(partial).equals(saved)).toBe(true);
			expect(fs.existsSync(spec.root())).toBe(false);
		}
	} finally {
		disk.mockRestore();
		if (previousBin === undefined) delete process.env.STUDIO_BIN_DIR;
		else process.env.STUDIO_BIN_DIR = previousBin;
		if (previous === undefined) delete process.env.STUDIO_MODELS_DIR;
		else process.env.STUDIO_MODELS_DIR = previous;
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});
