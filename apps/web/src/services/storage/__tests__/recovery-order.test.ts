import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	clearRecoveryJournal,
	readRecoveryJournal,
	recoverySnapshotTime,
	writeRecoveryJournal,
} from "@/services/storage/recovery";
import type { SerializedProject } from "@/services/storage/types";
import { readJournal, removeJournal, writeJournal } from "@/studio/server/journal";

const projectId = "recovery-order";
const snapshot = (name: string) => ({ metadata: { id: projectId, name } }) as SerializedProject;

test("an older save cannot clear or replace a newer recovery snapshot on the device or server", async () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "gaziyav-recovery-order-"));
	const previousDataDir = process.env.STUDIO_DATA_DIR;
	const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const fetchBefore = globalThis.fetch;
	const records = new Map<string, string>();
	const requested: Request[] = [];
	try {
		process.env.STUDIO_DATA_DIR = root;
		Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
			getItem: (key: string) => records.get(key) ?? null,
			setItem: (key: string, value: string) => records.set(key, value),
			removeItem: (key: string) => records.delete(key),
		} });
		globalThis.fetch = (async (input: string, init?: RequestInit) => {
			const url = new URL(input, "http://127.0.0.1");
			requested.push(new Request(url, init));
			if (init?.method === "POST") writeJournal(projectId, String(init.body));
			if (init?.method === "DELETE") removeJournal(projectId, Number(url.searchParams.get("through")));
			return Response.json({ ok: true });
		}) as typeof fetch;

		const firstSave = recoverySnapshotTime();
		const newer = recoverySnapshotTime();
		expect(newer).toBeGreaterThan(firstSave);
		writeRecoveryJournal({ serialized: snapshot("Newer edit"), reason: "unload", savedAt: newer });
		expect(fs.existsSync(path.join(root, "recovery", `${projectId}.json`))).toBe(true);
		clearRecoveryJournal({ projectId, through: firstSave });
		writeRecoveryJournal({ serialized: snapshot("Older save failure"), reason: "save-failed", savedAt: firstSave });
		expect(requested.map((request) => request.method)).toEqual(["POST"]);
		expect(readRecoveryJournal({ projectId })?.project.metadata.name).toBe("Newer edit");

		// The native copy also sees browser requests arrive out of order.
		writeJournal(projectId, JSON.stringify({ projectId, savedAt: firstSave, reason: "save-failed", project: snapshot("Old POST") }));
		removeJournal(projectId, firstSave);
		expect(JSON.parse(readJournal(projectId)!).project.metadata.name).toBe("Newer edit");

		clearRecoveryJournal({ projectId, through: recoverySnapshotTime() });
		await Promise.resolve();
		expect(requested.map((request) => request.method)).toEqual(["POST", "DELETE"]);
		expect(readRecoveryJournal({ projectId })).toBeNull();
		expect(readJournal(projectId)).toBeNull();
	} finally {
		globalThis.fetch = fetchBefore;
		if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
		else Reflect.deleteProperty(globalThis, "localStorage");
		if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (previousDataDir === undefined) delete process.env.STUDIO_DATA_DIR;
		else process.env.STUDIO_DATA_DIR = previousDataDir;
		fs.rmSync(root, { recursive: true, force: true });
	}
});
