import { afterAll, describe, expect, mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "modal-connection-"));
process.env.STUDIO_TEST = "1";
process.env.LIPSYNC_HOME = directory;
const services = await import("@/studio/server/providers/services");
const connection = await import("../connection");

afterAll(() => {
	services.setServiceKeysForTests(null);
	fs.rmSync(directory, { recursive: true, force: true });
});

describe("Modal connection", () => {
	test("reads the two secure token values", () => {
		services.setServiceKeysForTests({ "modal-token-id": "ak-id", "modal-token-secret": "ak-secret" });
		expect(connection.modalTokenPair()).toEqual({ id: "ak-id", secret: "ak-secret" });
		services.setServiceKeysForTests({ "modal-token-id": "ak-id" });
		expect(connection.modalTokenPair()).toBeNull();
	});

	test("still parses a legacy combined value for migration", () => {
		expect(connection.modalTokenPair("ak-old:sk-old")).toEqual({ id: "ak-old", secret: "sk-old" });
		expect(connection.modalTokenPair("not-a-pair")).toBeNull();
	});

	test("the managed endpoint is stored locally and can be disconnected", () => {
		connection.saveModalConnection({ baseUrl: "https://example.modal.run", studioKey: "private-key" });
		const stored = JSON.parse(fs.readFileSync(path.join(directory, "modal-connection.json"), "utf8")) as { baseUrl?: string };
		expect(stored.baseUrl).toBe("https://example.modal.run");
		connection.clearModalConnection();
		expect(fs.existsSync(path.join(directory, "modal-connection.json"))).toBe(false);
	});

	test("a managed health failure never starts another deployment", async () => {
		delete process.env.MODAL_TEST_URL;
		services.setServiceKeysForTests({ "modal-token-id": "ak-id", "modal-token-secret": "ak-secret" });
		connection.saveModalConnection({ baseUrl: "https://example.modal.run", studioKey: "private-key" });
		const deploy = mock(async () => ({ baseUrl: "https://new.modal.run", studioKey: "new-key" }));
		mock.module("@/modal/manager", () => ({ deployModalStudio: deploy }));
		const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ detail: "temporary" }, { status: 500 })) as unknown as typeof fetch);
		try {
			const { checkModalConnection } = await import("../provider");
			await expect(checkModalConnection()).rejects.toThrow("temporary");
			expect(deploy).not.toHaveBeenCalled();
			expect(connection.modalConnection()?.baseUrl).toBe("https://example.modal.run");
		} finally {
			fetchMock.mockRestore();
			connection.clearModalConnection();
		}
	});

	test("staged pairing preserves the active account until the reused deployment enforces the selected cap", async () => {
		delete process.env.MODAL_TEST_URL;
		const pending = "e14be614-cf14-4ef1-98ce-febad23916ae";
		const old = { id: "old-id", secret: "old-secret" };
		const next = { id: "candidate-id", secret: "candidate-secret" };
		const chosenCap = 0.25;
		services.setServiceKeysForTests({ "modal-token-id": old.id, "modal-token-secret": old.secret,
			"modal-pairing": JSON.stringify({ pending, pairs: { [pending]: { ...next, dailyLimit: chosenCap } } }) });
		connection.saveModalConnection({ baseUrl: "https://old.modal.run", studioKey: "old-key" });
		const file = path.join(directory, "modal-connection.json");
		const original = fs.readFileSync(file, "utf8");
		let deployFails = true;
		const deploy = mock(async () => {
			if (deployFails) throw new Error("deploy failed");
			return { baseUrl: "https://candidate.modal.run", studioKey: "candidate-key" };
		});
		mock.module("@/modal/manager", () => ({ deployModalStudio: deploy }));
		let healthy = false;
		let catalogReady = false;
		let cap = 5;
		let capError: "offline" | "wrong-cap" | undefined;
		let capWrites = 0;
		const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (url, init) => {
			const target = new URL(String(url));
			expect(target.origin).toBe("https://candidate.modal.run");
			expect(connection.modalSetupStage()).toBe("verify");
			if (target.pathname === "/api/daily-cap") {
				expect(init?.method).toBe("POST");
				expect(JSON.parse(String(init?.body))).toEqual({ daily_cap_usd: chosenCap });
				capWrites++;
				if (capError === "offline") return Response.json({ detail: "Offline" }, { status: 503 });
				if (!capError) cap = chosenCap;
				return Response.json({ daily_cap_usd: cap });
			}
			expect(init?.method ?? "GET").toBe("GET");
			if (target.pathname === "/api/health") return Response.json({ ok: healthy });
			if (target.pathname === "/api/spend-summary") return Response.json({ daily_cap_usd: cap });
			expect(target.pathname).toBe("/api/catalog");
			return Response.json({ models: catalogReady ? [{ id: "qwen", weight_cache: "first-run" }] : [] });
		}) as typeof fetch);
		try {
			for (const failure of ["deploy", "health", "catalog", "offline", "wrong-cap", "disk"] as const) {
				deployFails = failure === "deploy";
				healthy = failure !== "health";
				catalogReady = failure !== "catalog";
				capError = failure === "offline" || failure === "wrong-cap" ? failure : undefined;
				const rename = failure === "disk" ? spyOn(fs, "renameSync").mockImplementation(() => { throw new Error("disk full"); }) : null;
				try { await expect(connection.promoteModalPairing(pending, chosenCap)).rejects.toThrow(); }
				finally { rename?.mockRestore(); }
				expect(fs.readFileSync(file, "utf8")).toBe(original);
				expect(connection.modalTokenPair()).toEqual(old);
				expect(connection.pendingModalPairing()).toEqual({ pendingPairing: pending, pendingDailyLimit: chosenCap });
				expect(connection.modalSetupStage()).toBeUndefined();
			}
			expect(capWrites).toBe(3);
			expect(cap).toBe(chosenCap);
			const ready = await connection.promoteModalPairing(pending, chosenCap);
			expect(capWrites).toBe(3);
			expect(ready.stats.daily_cap_usd).toBe(chosenCap);
			expect(connection.managedModalDailyLimit()).toBe(chosenCap);
			expect(ready.modelReadiness).toMatchObject([{ id: "qwen", weights: "first-run" }]);
			expect(connection.modalTokenPair()).toEqual(next);
			expect(connection.modalConnection()?.baseUrl).toBe("https://candidate.modal.run");
			expect(connection.pendingModalPairing()).toEqual({});
			expect(fs.readFileSync(file, "utf8")).not.toContain(next.secret);
			// The vault finalized the new binding, but the renderer lost its first response.
			services.setServiceKeysForTests({ "modal-pairing": JSON.stringify({ pairs: { [pending]: { ...next, dailyLimit: chosenCap } } }) });
			deploy.mockClear();
			expect((await connection.promoteModalPairing(pending, chosenCap)).stats.daily_cap_usd).toBe(chosenCap);
			expect(deploy).not.toHaveBeenCalled();
			expect(capWrites).toBe(3);
		} finally {
			fetchMock.mockRestore();
			connection.clearModalConnection();
		}
	});

	test("a cloud timeout keeps configured keys and the same deployment until it answers again", async () => {
		delete process.env.MODAL_TEST_URL;
		services.setServiceKeysForTests({ "modal-token-id": "ak-id", "modal-token-secret": "ak-secret" });
		connection.saveModalConnection({ baseUrl: "https://example.modal.run", studioKey: "private-key" });
		const { status } = await import("@/cloud/server");
		let outcome: "timeout" | "unauthorized" | "old-backend" = "timeout";
		const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (target: string | URL | Request) => {
			if (outcome === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
			if (outcome === "unauthorized") return Response.json({ detail: "key" }, { status: 401 });
			if (String(target).endsWith("/api/connection")) return Response.json({}, { status: 404 });
			return Response.json({ models: [{ id: "example" }] });
		}) as unknown as typeof fetch);
		try {
			expect(await status("modal", false)).toMatchObject({ configured: true, connected: false });
			expect(fetchMock).not.toHaveBeenCalled();
			expect(await status("modal")).toMatchObject({ configured: true, connected: false, problem: "offline" });
			outcome = "unauthorized";
			expect(await status("modal")).toMatchObject({ configured: true, connected: false, problem: "auth" });
			outcome = "old-backend";
			expect(await status("modal")).toMatchObject({ configured: true, connected: true });
			expect(connection.modalConnection()?.baseUrl).toBe("https://example.modal.run");
			expect(connection.modalTokenPair()).toEqual({ id: "ak-id", secret: "ak-secret" });
		} finally {
			fetchMock.mockRestore();
			connection.clearModalConnection();
		}
	});
});
