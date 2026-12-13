import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	agentSetup,
	clearKeyCacheForTests,
	deleteKey,
	getKey,
	KeychainDeleteError,
	removeKey,
	setKeychainRunnerForTests,
	storeKey,
} from "../agent-keys";
import { loadSettings, saveSettings } from "../settings";

const SENTINEL_ANTHROPIC_KEY = "sk-ant-sentinel-secret-9876543210";
const SENTINEL_OPENAI_KEY = "sk-openai-sentinel-secret-1234567890";

describe("SVC-19: Keychain deletion results (mocked process adapter vs fileStore)", () => {
	let tmpHome: string;
	const origStudioHome = process.env.STUDIO_HOME;

	beforeEach(() => {
		tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "gz-svc19-keys-"));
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

	test("mocked Keychain process adapter classifies deleted, absent, denied and unavailable accurately", () => {
		const keychainStore = new Map<string, string>([
			["anthropic", SENTINEL_ANTHROPIC_KEY],
			["openai", SENTINEL_OPENAI_KEY],
		]);
		let deleteBehavior: "ok" | "locked" | "unavailable" = "locked";
		const calls: Array<{ args: string[]; input?: string }> = [];

		setKeychainRunnerForTests((args, opts) => {
			calls.push({ args, ...(opts ? { input: opts.input } : {}) });
			const cmd = args[0];
			const accountIdx = args.indexOf("-a");
			const account = accountIdx >= 0 ? args[accountIdx + 1] : "";
			if (cmd === "find-generic-password") {
				const val = keychainStore.get(account);
				return val ? { status: 0, stdout: `${val}\n` } : { status: 44, stderr: "SecKeychainSearchCopyNext: The specified item could not be found in the keychain." };
			}
			if (cmd === "add-generic-password") {
				const val = String(opts?.input ?? "").split("\n")[0];
				keychainStore.set(account, val);
				return { status: 0, stdout: "" };
			}
			if (cmd === "delete-generic-password") {
				if (deleteBehavior === "locked") {
					return { status: 36, stderr: "security: SecKeychainItemDelete: User interaction is not allowed (keychain locked)." };
				}
				if (deleteBehavior === "unavailable") {
					return { status: null, error: Object.assign(new Error("spawnSync /usr/bin/security ENOENT"), { code: "ENOENT" }) };
				}
				if (!keychainStore.has(account)) {
					return { status: 44, stderr: "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." };
				}
				keychainStore.delete(account);
				return { status: 0, stdout: "" };
			}
			return { status: 1, stderr: "unknown" };
		});

		// Seed initial settings with anthropic selected and openai as fallback
		saveSettings({
			agentProvider: "anthropic",
			agentModels: { anthropic: "claude-sonnet-5-5", openai: "gpt-5" },
		});
		expect(getKey("anthropic")).toBe(SENTINEL_ANTHROPIC_KEY);

		// 1. Locked Keychain -> denied: throws KeychainDeleteError, preserves cache, model, provider and mask across restart!
		let caughtDenied: unknown = null;
		try {
			removeKey("anthropic");
		} catch (e) {
			caughtDenied = e;
		}
		expect(caughtDenied).toBeInstanceOf(KeychainDeleteError);
		expect((caughtDenied as KeychainDeleteError).status).toBe("denied");
		expect((caughtDenied as KeychainDeleteError).httpStatus).toBe(403);
		expect((caughtDenied as KeychainDeleteError).message.includes(SENTINEL_ANTHROPIC_KEY)).toBe(false);

		// Immediate state before restart
		expect(getKey("anthropic")).toBe(SENTINEL_ANTHROPIC_KEY);
		expect(loadSettings().agentProvider).toBe("anthropic");
		expect(loadSettings().agentModels).toEqual({ anthropic: "claude-sonnet-5-5", openai: "gpt-5" });
		const setupBeforeRestart = agentSetup();
		expect(setupBeforeRestart.provider).toBe("anthropic");
		expect(setupBeforeRestart.model).toBe("claude-sonnet-5-5");
		expect(setupBeforeRestart.providers.find((p) => p.id === "anthropic")?.mask).toBe("•••• 3210");

		// Simulate server restart by clearing cache
		clearKeyCacheForTests();
		const setupAfterRestart = agentSetup();
		expect(setupAfterRestart.provider).toBe("anthropic");
		expect(setupAfterRestart.model).toBe("claude-sonnet-5-5");
		expect(setupAfterRestart.providers.find((p) => p.id === "anthropic")?.mask).toBe("•••• 3210");

		// 2. Unavailable Keychain -> unavailable (HTTP 503), still preserves everything
		deleteBehavior = "unavailable";
		let caughtUnavail: unknown = null;
		try {
			removeKey("anthropic");
		} catch (e) {
			caughtUnavail = e;
		}
		expect(caughtUnavail).toBeInstanceOf(KeychainDeleteError);
		expect((caughtUnavail as KeychainDeleteError).status).toBe("unavailable");
		expect((caughtUnavail as KeychainDeleteError).httpStatus).toBe(503);
		expect(loadSettings().agentProvider).toBe("anthropic");
		expect(getKey("anthropic")).toBe(SENTINEL_ANTHROPIC_KEY);

		// 3. Confirmed delete (status 0) -> removes key, updates model map and switches to configured fallback openai
		deleteBehavior = "ok";
		const afterDelete = removeKey("anthropic");
		expect(afterDelete.provider).toBe("openai");
		expect(afterDelete.providers.find((p) => p.id === "anthropic")?.mask).toBe("");
		expect(loadSettings().agentProvider).toBe("openai");
		expect(loadSettings().agentModels).toEqual({ openai: "gpt-5" });

		// 4. Confirmed absent (exit 44) -> idempotent ok
		const absentRes = deleteKey("anthropic");
		expect(absentRes).toEqual({ status: "absent", ok: true });
		const idempotentSetup = removeKey("anthropic");
		expect(idempotentSetup.provider).toBe("openai");

		// Verify key material never appeared in security command argv
		for (const call of calls) {
			expect(call.args.join(" ").includes(SENTINEL_ANTHROPIC_KEY)).toBe(false);
		}
	});

	test("fileStore test branch separately supports deleted and idempotent absent results", () => {
		// customKeychainRunner is null -> uses fileStore() in test env
		storeKey("openai", SENTINEL_OPENAI_KEY);
		expect(getKey("openai")).toBe(SENTINEL_OPENAI_KEY);
		expect(deleteKey("openai")).toEqual({ status: "deleted", ok: true });
		expect(getKey("openai")).toBe("");
		expect(deleteKey("openai")).toEqual({ status: "absent", ok: true });
	});
});
