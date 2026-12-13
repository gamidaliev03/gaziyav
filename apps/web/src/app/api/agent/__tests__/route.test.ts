import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clearKeyCacheForTests, setKeychainRunnerForTests } from "@/studio/server/agent-keys";
import { saveSettings } from "@/studio/server/settings";
import { GET, POST } from "../[...path]/route";

const SENTINEL_SECRET = "sk-ant-route-secret-77889900";
const HEADERS = {
	host: "127.0.0.1:3881",
	origin: "http://127.0.0.1:3881",
	"x-studio": "1",
	"content-type": "application/json",
};

describe("SVC-19: /api/agent/[...path] route Keychain deletion handling", () => {
	let tmpHome: string;
	const origStudioHome = process.env.STUDIO_HOME;

	beforeEach(() => {
		tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc19-route-"));
		process.env.STUDIO_HOME = tmpHome;
		clearKeyCacheForTests();
		setKeychainRunnerForTests(null);
	});

	afterEach(() => {
		setKeychainRunnerForTests(null);
		clearKeyCacheForTests();
		if (origStudioHome === undefined) delete process.env.STUDIO_HOME;
		else process.env.STUDIO_HOME = origStudioHome;
		fs.rmSync(tmpHome, { recursive: true, force: true });
	});

	test("POST /api/agent/remove returns 403 on locked Keychain, preserves setup across restart, and never leaks key material", async () => {
		const store = new Map<string, string>([["anthropic", SENTINEL_SECRET]]);
		let mode: "locked" | "ok" = "locked";

		setKeychainRunnerForTests((args) => {
			const cmd = args[0];
			const account = args[args.indexOf("-a") + 1] ?? "";
			if (cmd === "find-generic-password") {
				const v = store.get(account);
				return v ? { status: 0, stdout: `${v}\n` } : { status: 44, stderr: "could not be found" };
			}
			if (cmd === "delete-generic-password") {
				if (mode === "locked") return { status: 128, stderr: "User canceled the operation" };
				if (!store.has(account)) return { status: 44, stderr: "could not be found" };
				store.delete(account);
				return { status: 0, stdout: "" };
			}
			return { status: 1, stderr: "unexpected" };
		});

		saveSettings({ agentProvider: "anthropic", agentModels: { anthropic: "claude-sonnet-5-5" } });

		const removeRes = await POST(
			new Request("http://127.0.0.1:3881/api/agent/remove", {
				method: "POST",
				headers: HEADERS,
				body: JSON.stringify({ provider: "anthropic" }),
			}),
			{ params: Promise.resolve({ path: ["remove"] }) },
		);

		expect(removeRes.status).toBe(403);
		const removeBody = (await removeRes.json()) as { error: string; code: string; status: string; retryable: boolean };
		expect(removeBody.code).toBe("keychain_denied");
		expect(removeBody.status).toBe("denied");
		expect(removeBody.retryable).toBe(true);
		expect(JSON.stringify(removeBody).includes(SENTINEL_SECRET)).toBe(false);

		// Simulate restart and reload GET /api/agent/setup
		clearKeyCacheForTests();
		const setupRes = await GET(
			new Request("http://127.0.0.1:3881/api/agent/setup", { headers: HEADERS }),
			{ params: Promise.resolve({ path: ["setup"] }) },
		);
		expect(setupRes.status).toBe(200);
		const setupBody = (await setupRes.json()) as { ready: boolean; provider: string | null; model: string | null; providers: Array<{ id: string; mask: string }> };
		expect(setupBody.ready).toBe(true);
		expect(setupBody.provider).toBe("anthropic");
		expect(setupBody.model).toBe("claude-sonnet-5-5");
		expect(setupBody.providers.find((p) => p.id === "anthropic")?.mask).toBe("•••• 9900");
		expect(JSON.stringify(setupBody).includes(SENTINEL_SECRET)).toBe(false);

		// Unlock and retry removal -> succeeds (200), and second removal (absent) is idempotent (200)
		mode = "ok";
		const retryRes = await POST(
			new Request("http://127.0.0.1:3881/api/agent/remove", {
				method: "POST",
				headers: HEADERS,
				body: JSON.stringify({ provider: "anthropic" }),
			}),
			{ params: Promise.resolve({ path: ["remove"] }) },
		);
		expect(retryRes.status).toBe(200);
		const retryBody = (await retryRes.json()) as { ready: boolean; provider: string | null };
		expect(retryBody.ready).toBe(false);
		expect(retryBody.provider).toBeNull();

		const absentRes = await POST(
			new Request("http://127.0.0.1:3881/api/agent/remove", {
				method: "POST",
				headers: HEADERS,
				body: JSON.stringify({ provider: "anthropic" }),
			}),
			{ params: Promise.resolve({ path: ["remove"] }) },
		);
		expect(absentRes.status).toBe(200);
	});
});
