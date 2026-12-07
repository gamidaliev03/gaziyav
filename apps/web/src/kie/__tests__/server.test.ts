import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "gz-kie-compat-"));
const previousHome = process.env.LIPSYNC_HOME;
process.env.LIPSYNC_HOME = home;
afterAll(() => {
	fs.rmSync(home, { recursive: true, force: true });
	if (previousHome === undefined) delete process.env.LIPSYNC_HOME;
	else process.env.LIPSYNC_HOME = previousHome;
});

test("only the safe Modal compatibility surface remains", async () => {
	const server = await import("../server");
	expect(Object.keys(server).sort()).toEqual([
		"addKieSpend",
		"fetchKieResult",
		"kieHint",
		"kieKey",
		"kieSpent",
		"uploadToKie",
	]);
	expect("runKie" in server).toBe(false);
	expect("listenForKieKey" in server).toBe(false);
	expect("kieCredits" in server).toBe(false);
});

test("upload, result and spend reads are Modal's own functions", async () => {
	const [server, provider] = await Promise.all([
		import("../server"),
		import("@/modal/provider"),
	]);
	expect(server.uploadToKie).toBe(provider.uploadToModal);
	expect(server.fetchKieResult).toBe(provider.fetchModalResult);
	expect(server.kieSpent).toBe(provider.modalSpent);
});

test("legacy key reads are connection presence only, never credentials", async () => {
	const [server, connection] = await Promise.all([
		import("../server"),
		import("@/modal/connection"),
	]);
	expect(server.kieKey()).toBe(
		connection.hasModalConnection() ? "modal" : null,
	);
	expect(server.kieHint()).toBe(
		connection.hasModalConnection() ? "Modal" : null,
	);
});

test("no legacy hosts, listeners or paid runner remain in the module", () => {
	// the module beside this test, not a path from the working directory: the suite is run from apps/web and from the
	// repository's root alike
	const source = fs.readFileSync(
		path.join(import.meta.dir, "..", "server.ts"),
		"utf8",
	);
	expect(source).not.toMatch(
		/https?:\/\/|paidMap|listenFor|createTask|recordInfo|predictions|chat\/completions|__gaziyav/,
	);
});
