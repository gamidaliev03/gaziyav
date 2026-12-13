import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { OPFSAdapter } from "@/services/storage/opfs-adapter";

const storage = Object.getOwnPropertyDescriptor(navigator, "storage");
const indexed = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
afterEach(() => {
	mock.restore();
	if (storage) Object.defineProperty(navigator, "storage", storage);
	else Reflect.deleteProperty(navigator, "storage");
	if (indexed) Object.defineProperty(globalThis, "indexedDB", indexed);
	else Reflect.deleteProperty(globalThis, "indexedDB");
});

const directory = "gzdemo-media-files-A";
const clip = (bytes: string) => new File([bytes], "clip.mp4", { type: "video/mp4", lastModified: 42 });

// Each document chooses one writer. The underlying files outlive the document.
async function openPage(mode: "missing" | "read" | "write", databases?: () => Promise<{ name: string }[]>) {
	const close = mock(async () => {
		if (mode === "read") throw new DOMException("Write denied", "NotAllowedError");
	});
	const removeEntry = mock(async (_name: string) => {});
	const getFileHandle = mock(async (_name: string) => ({
		createWritable: async () => ({ write: async () => {}, close, abort: async () => {} }),
		getFile: async () => new File(["1"], "probe"),
	}));
	const getDirectory = async () => {
		if (mode === "missing") throw new DOMException("Unavailable", "NotAllowedError");
		return { getFileHandle, removeEntry };
	};
	Object.defineProperty(navigator, "storage", { configurable: true, value: { getDirectory } });
	Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { databases } });
	const module: typeof import("../browser-files") = await import(`../browser-files.ts?document=${crypto.randomUUID()}`);
	const limited = mode !== "write";
	expect(await Promise.all([module.prepareBrowserFiles(), module.prepareBrowserFiles()])).toEqual([limited, limited]);
	if (mode !== "missing") {
		expect(close).toHaveBeenCalledTimes(1);
		expect(removeEntry).toHaveBeenCalledWith(getFileHandle.mock.calls[0][0]);
	}
	return module.browserFiles;
}

function files() {
	const fallback = new Map<string, unknown>();
	const disk = new Map<string, File>();
	const local = IndexedDBAdapter.prototype;
	spyOn(local, "get").mockImplementation(async key => fallback.get(key) ?? null);
	spyOn(local, "set").mockImplementation(async ({ key, value }) => { fallback.set(key, value); });
	spyOn(local, "list").mockImplementation(async () => [...fallback.keys()]);
	spyOn(local, "remove").mockImplementation(async key => { fallback.delete(key); });
	spyOn(local, "clear").mockImplementation(async () => { fallback.clear(); });
	const opfs = OPFSAdapter.prototype;
	spyOn(opfs, "get").mockImplementation(async key => disk.get(key) ?? null);
	spyOn(opfs, "set").mockImplementation(async ({ key, value }) => { disk.set(key, value); });
	spyOn(opfs, "list").mockImplementation(async () => [...disk.keys()]);
	spyOn(opfs, "remove").mockImplementation(async key => { disk.delete(key); });
	spyOn(opfs, "clear").mockImplementation(async () => { disk.clear(); });
	return { fallback, disk };
}

test("media saved without OPFS survives a reload with OPFS and subsequent imports", async () => {
	const { fallback, disk } = files();
	const limited = await openPage("missing");
	await limited(directory).set({ key: "a", value: clip("first") });
	expect(disk.size).toBe(0);

	const databases = mock(async () => [{ name: directory + "-transient" }]);
	const writable = await openPage("write", databases);
	const first = await writable(directory).get("a");
	expect(first).toMatchObject({ name: "clip.mp4", type: "video/mp4", lastModified: 42 });
	expect(await first?.text()).toBe("first");
	await writable(directory).set({ key: "b", value: clip("second") });
	expect(await (await writable(directory).get("b"))?.text()).toBe("second");
	expect([...disk.keys()]).toEqual(["b"]);
	expect([...fallback.keys()]).toEqual(["a"]);
	expect((await writable(directory).list()).sort()).toEqual(["a", "b"]);
	expect(databases).toHaveBeenCalledTimes(1);
	await writable(directory).clear();
	expect(await writable(directory).list()).toEqual([]);
});

test("a failed write probe keeps old clips readable and stores a relink without modifying OPFS", async () => {
	const { fallback, disk } = files();
	disk.set("a", clip("old"));
	const limited = (await openPage("read"))(directory);
	expect(await (await limited.get("a"))?.text()).toBe("old");
	await limited.set({ key: "a", value: clip("replacement") });
	expect(await disk.get("a")?.text()).toBe("old");
	expect(await limited.list()).toEqual(["a"]);
	expect(await limited.removeLeftovers()).toBe(0);

	// Older browsers may lack indexedDB.databases().
	const writable = (await openPage("write"))(directory);
	expect(await (await writable.get("a"))?.text()).toBe("replacement");
	await writable.set({ key: "a", value: clip("final") });
	expect(fallback.size).toBe(0);
	expect(await (await writable.get("a"))?.text()).toBe("final");
	await writable.remove("a");
	expect(await writable.get("a")).toBeNull();
});

test("normal projects do not open a fallback store or switch writers on a mid-save quota error", async () => {
	const get = spyOn(IndexedDBAdapter.prototype, "get");
	const set = spyOn(IndexedDBAdapter.prototype, "set");
	spyOn(OPFSAdapter.prototype, "get").mockResolvedValue(null);
	const quota = new DOMException("Full", "QuotaExceededError");
	spyOn(OPFSAdapter.prototype, "set").mockRejectedValue(quota);
	const writable = (await openPage("write", async () => [{ name: "gzdemo-media-files-B-transient" }]))(directory);
	expect(await writable.get("missing")).toBeNull();
	await expect(writable.set({ key: "a", value: clip("new") })).rejects.toBe(quota);
	expect(get).not.toHaveBeenCalled();
	expect(set).not.toHaveBeenCalled();
});
