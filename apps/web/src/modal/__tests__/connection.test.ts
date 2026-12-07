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
