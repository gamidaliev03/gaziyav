import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runQuiet } from "../server/store";

test.skipIf(process.platform === "win32")("cancelling before analysis does not start its tool", async () => {
	const controller = new AbortController();
	controller.abort();
	await expect(
		runQuiet("/nonexistent/tool", [], { signal: controller.signal }),
	).rejects.toThrow("Cancelled");
});

test.skipIf(process.platform === "win32")("quitting the server stops a running analysis tool", async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-analysis-lifetime-"));
	const pidFile = path.join(dir, "pid");
	const source = new URL("../server/store.ts", import.meta.url).href;
	const command = `import { runQuiet } from ${JSON.stringify(source)};
	await runQuiet("/bin/sh", ["-c", 'printf %s "$$" > "$1"; exec /bin/sleep 30', "test", ${JSON.stringify(pidFile)}]);`;
	const server = Bun.spawn([process.execPath, "-e", command], {
		stdout: "ignore",
		stderr: "inherit",
	});
	let pid = 0;
	const alive = (processId: number): boolean => {
		try {
			const state = execFileSync("/bin/ps", ["-p", String(processId), "-o", "state="], { encoding: "utf8" }).trim();
			return !!state && !state.startsWith("Z");
		} catch {
			return false;
		}
	};
	try {
		for (let i = 0; i < 60 && !pid && server.exitCode === null; i++) {
			await Bun.sleep(50);
			if (fs.existsSync(pidFile)) pid = Number(fs.readFileSync(pidFile, "utf8"));
		}
		expect(pid).toBeGreaterThan(1);
		expect(alive(pid)).toBe(true);
		server.kill("SIGTERM");
		await server.exited;
		for (let i = 0; i < 10 && alive(pid); i++) await Bun.sleep(50);
		expect(alive(pid)).toBe(false);
	} finally {
		if (server.exitCode === null) server.kill("SIGKILL");
		if (pid > 1 && alive(pid)) {
			try { process.kill(-pid, "SIGKILL"); } catch {}
		}
		await server.exited;
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
