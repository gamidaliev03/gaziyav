import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import { ProjectManager } from "../../core/managers/project-manager";
import * as recovery from "@/services/storage/recovery";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import * as session from "../project-session";
import { startProject, type Request } from "../start-project";

const globals = ["window", "sessionStorage"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
afterEach(() => {
	mock.restore();
	for (const [key, original] of globals) {
		if (original) Object.defineProperty(globalThis, key, original);
		else Reflect.deleteProperty(globalThis, key);
	}
});

const start = (req: Request, ru = true) => startProject(req, ru, () => {});

function library() {
	function storage() {
		const rows = new Map<string, string>();
		return {
			getItem: (key: string) => rows.get(key) ?? null,
			setItem: (key: string, value: string) => rows.set(key, value),
			removeItem: (key: string) => rows.delete(key),
		};
	}
	const page = Object.assign(new EventTarget(), { localStorage: storage() });
	Object.defineProperty(globalThis, "window", { configurable: true, value: page });
	Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage() });
	const projects = new Map<string, SerializedProject>();
	const newTab = () => {
		const project = new ProjectManager({
			command: { clear() {} }, save: { clearDirty() {} }, clipboard: { clearProject() {} },
			selection: { clearSelection() {} }, media: { clearAllAssets() {} }, scenes: { initializeScenes() {} },
		} as unknown as EditorCore);
		return { project } as EditorCore;
	};
	const editor = spyOn(EditorCore, "getInstance").mockReturnValue(newTab());
	spyOn(storageService, "saveSerializedProject").mockImplementation(async ({ serialized }) => {
		projects.set(serialized.metadata.id, structuredClone(serialized));
	});
	spyOn(storageService, "loadProject").mockImplementation(async ({ id }) => {
		const serializedProject = projects.get(id);
		return serializedProject ? { project: storageService.deserializeProject({ serializedProject }) } : null;
	});
	const read = spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([{
		id: "voice", name: "voice.wav", type: "audio", file: new File(["B"], "voice.wav"),
	}]);
	const write = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const cleanup = spyOn(storageService, "deleteProjectMedia").mockResolvedValue(undefined);
	const journal = spyOn(recovery, "readRecoveryJournal").mockReturnValue(null);
	const confirm = spyOn(globalThis, "confirm").mockReturnValue(true);
	const claim = spyOn(session, "claimProject").mockImplementation(session.createLease(undefined));
	function reload() {
		page.dispatchEvent(new Event("pagehide"));
		editor.mockReturnValue(newTab());
	}
	return { projects, read, write, cleanup, journal, confirm, claim, reload };
}

test("without Web Locks a reload edits a separate copy of B, including its media and newer autosave", async () => {
	const { projects, journal, read, write, confirm, reload } = library();
	const { id, warning } = await start({ kind: "blank", brief: "B" });
	expect(warning).toContain(".gaziyav");
	expect(confirm).not.toHaveBeenCalled();
	const original = structuredClone(projects.get(id)!);
	const draft = structuredClone(original);
	draft.scenes[0].name = "Последний дубль";
	journal.mockReturnValue({ projectId: id, project: draft, savedAt: Date.parse(original.metadata.updatedAt) + 1, reason: "unload" });
	reload();
	const copy = await start({ kind: "open", id: session.tabProject()! });
	expect(confirm).toHaveBeenCalledTimes(1);
	expect(confirm.mock.calls[0][0]).toContain("автосохранения");
	expect(copy.id).not.toBe(id);
	expect(session.tabProject()).toBe(copy.id);
	expect(projects.get(id)).toEqual(original);
	expect(projects.get(copy.id)?.metadata.name).toBe("B (копия)");
	expect(projects.get(copy.id)?.scenes[0].name).toBe("Последний дубль");
	expect(read).toHaveBeenCalledWith({ projectId: id });
	expect(write.mock.calls[0][0].projectId).toBe(copy.id);
	expect(await write.mock.calls[0][0].mediaAsset.file.text()).toBe("B");
});

test("a rejected lock request still permits creation and reopening a saved copy", async () => {
	const { projects, claim, reload } = library();
	claim.mockImplementation(session.createLease({
		request: async () => { throw new DOMException("Denied", "SecurityError"); },
	} as unknown as LockManager));
	const { id } = await start({ kind: "blank", brief: "B" }, false);
	reload();
	const copy = await start({ kind: "open", id }, false);
	expect(copy.id).not.toBe(id);
	expect(projects.get(copy.id)?.metadata.name).toBe("B (copy)");
	expect(projects.get(id)?.metadata.name).toBe("B");
});

test("a foreign recovery entry cannot replace B even if its timestamp is newer", async () => {
	const { projects, journal, confirm, reload } = library();
	const a = await start({ kind: "blank", brief: "A" });
	const b = await start({ kind: "blank", brief: "B" });
	const old = structuredClone(projects.get(b.id)!);
	journal.mockReturnValue({
		projectId: a.id, project: projects.get(a.id)!,
		savedAt: Date.parse(old.metadata.updatedAt) + 1, reason: "save-failed",
	});
	reload();
	const copy = await start({ kind: "open", id: b.id });
	expect(confirm.mock.calls[0][0]).not.toContain("автосохранения");
	expect(projects.get(copy.id)?.metadata.name).toBe("B (копия)");
	expect(projects.get(b.id)).toEqual(old);
});

test("a second tab with Web Locks must not edit a project still open without them", async () => {
	const { claim, projects, reload } = library();
	const { id } = await start({ kind: "blank", brief: "B" });
	claim.mockResolvedValue(true);
	window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
	const copy = await start({ kind: "open", id });
	expect(copy.id).not.toBe(id);
	expect(projects.get(id)?.metadata.name).toBe("B");
	reload();
	expect((await start({ kind: "open", id })).id).toBe(id);
});

test("a busy project never takes the copy path, and can be retried after the other tab exits", async () => {
	const { projects, claim, confirm } = library();
	claim.mockResolvedValue(true);
	const a = await start({ kind: "blank", brief: "A" });
	const b = await start({ kind: "blank", brief: "B" });
	claim.mockResolvedValueOnce(false);
	await expect(start({ kind: "open", id: a.id })).rejects.toThrow("другой вкладке");
	expect(session.tabProject()).toBe(b.id);
	expect(await start({ kind: "open", id: a.id })).toEqual({ id: a.id, warning: undefined });
	expect(confirm).not.toHaveBeenCalled();
	expect(projects.size).toBe(2);
});

test("cancelling and running out of space never publish a partial copy or overwrite B", async () => {
	const { projects, read, write, cleanup, confirm, reload } = library();
	const { id } = await start({ kind: "blank", brief: "B" });
	const original = structuredClone(projects.get(id)!);
	reload();
	confirm.mockReturnValueOnce(false);
	await expect(start({ kind: "open", id })).rejects.toThrow("отменено");
	expect(read).not.toHaveBeenCalled();
	write.mockRejectedValueOnce(new DOMException("Full", "QuotaExceededError"));
	await expect(start({ kind: "open", id })).rejects.toThrow();
	expect(cleanup).toHaveBeenCalledWith({ projectId: write.mock.calls[0][0].projectId });
	expect(write.mock.calls[0][0].projectId).not.toBe(id);
	expect(projects.size).toBe(1);
	expect(projects.get(id)).toEqual(original);
	expect(session.tabProject()).toBe(id);
});
