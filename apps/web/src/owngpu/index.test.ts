// The app's inner API (docs/OWN-GPU.md §8): the row's settings cleaned (one hourly ceiling per class, §4), and the
// worker bundle's boot line made from package B's real bootstrap.py the way tools/oneline.py makes it (≤ 4048 characters).
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hasKey, machine, measuredSeconds, prefs, setPrefs, workerBundle } from "./index";

const BOOT = path.resolve(import.meta.dir, "../../../../../gaziyav-gpu-worker/bootstrap.py");

describe("prefs", () => {
	test("defaults: auto card, any free-traffic host, 5 min idle, no day cap, ceilings $0.60 / $1.20 / $2.50; off at launch, nothing kept", () => {
		expect(prefs()).toMatchObject({
			card: "auto",
			hosts: "verified",
			idleMinutes: 5,
			dayCapUsd: 0,
			capUsdHour: { light: 0.6, fast: 1.2, big: 2.5 },
			mode: "off",
			keepHours: 0,
		});
	});
	test("a ceiling is set per class; nonsense is dropped", () => {
		setPrefs({ capUsdHour: { light: 0.6, fast: 0.9, big: Number.NaN } as never, idleMinutes: 7 as never, card: "big" });
		expect(prefs().capUsdHour).toEqual({ light: 0.6, fast: 0.9, big: 2.5 });
		expect(prefs().idleMinutes).toBe(5);
		expect(prefs().card).toBe("big");
		setPrefs({ capUsdHour: { light: 0.6, fast: 1.2, big: 2.5 }, card: "auto" });
	});
	test("no key: nothing on offer, the machine is off", () => {
		expect(hasKey()).toBe(false);
		expect(machine().state).toBe("off");
		expect(measuredSeconds("own/z-image-turbo", "fast")).toBeNull();
	});
});

describe("the worker bundle", () => {
	test.skipIf(!fs.existsSync(BOOT))("the boot line from bootstrap.py: comments dropped, zlib + base64, within the host's limit, and it decodes back", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-bundle-"));
		fs.writeFileSync(path.join(dir, "worker.tgz"), Buffer.alloc(2048, 3));
		fs.copyFileSync(BOOT, path.join(dir, "bootstrap.py"));
		const saved = { t: process.env.STUDIO_TEST, d: process.env.GZ_OWN_BUNDLE_DIR };
		process.env.STUDIO_TEST = "1";
		process.env.GZ_OWN_BUNDLE_DIR = dir;
		try {
			const b = workerBundle();
			expect(b.sha256).toMatch(/^[0-9a-f]{64}$/);
			expect(b.boot.length).toBeLessThanOrEqual(4048);
			const b64 = /b64decode\('([A-Za-z0-9+/=]+)'\)/.exec(b.boot)?.[1] ?? "";
			// the same text python's oneline.py packs (B's tools/oneline.py), decoded by python itself
			const back = execFileSync("python3", [
				"-I",
				"-c",
				"import sys,zlib,base64;sys.stdout.write(zlib.decompress(base64.b64decode(sys.argv[1])).decode())",
				b64,
			]).toString();
			const want = `${fs
				.readFileSync(BOOT, "utf8")
				.split(/\r?\n/)
				.filter((l) => l.trim() && !l.startsWith("#"))
				.join("\n")}\n`;
			expect(back).toBe(want);
		} finally {
			process.env.STUDIO_TEST = saved.t;
			process.env.GZ_OWN_BUNDLE_DIR = saved.d;
			if (saved.t === undefined) delete process.env.STUDIO_TEST;
			if (saved.d === undefined) delete process.env.GZ_OWN_BUNDLE_DIR;
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
