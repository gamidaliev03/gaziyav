import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { OPFSAdapter } from "@/services/storage/opfs-adapter";
import { writeOpfsFile } from "@/services/storage/opfs-write";
import { features } from "./support";

type Access = "unavailable" | "read" | "write";
let access: Access = "write";
let preparing: Promise<boolean> | undefined;

// Opening the root can succeed even when creating or committing a file is forbidden.
// Test the same writer as the editor once, before any project is created.
async function probeAccess(): Promise<Access> {
	let root: FileSystemDirectoryHandle;
	try {
		const { opfs, opfsWrite } = features();
		if (!opfs) return "unavailable";
		root = await navigator.storage.getDirectory();
		if (!opfsWrite) return "read";
	} catch {
		return "unavailable";
	}
	try {
		const name = "gzdemo-probe-" + crypto.randomUUID();
		const handle = await root.getFileHandle(name, { create: true });
		try {
			await writeOpfsFile({ handle, path: [], name, parts: ["1"] });
			return (await handle.getFile()).size === 1 ? "write" : "read";
		} finally {
			await root.removeEntry(name).catch(() => {});
		}
	} catch {
		return "read";
	}
}

export function prepareBrowserFiles(): Promise<boolean> {
	preparing ??= probeAccess().then((result) => {
		access = result;
		return result !== "write";
	});
	return preparing;
}

// A project may predate OPFS access, or have been edited while it was read-only.
// Check for its existing fallback database once per project, without creating an
// empty database for each ordinary project when database enumeration is available.
const privateName = (directory: string) => directory + "-transient";
const previousStores = new Map<string, Promise<boolean>>();
function hasPrivateFiles(directory: string): Promise<boolean> {
	const known = previousStores.get(directory);
	if (known) return known;
	const exists = typeof indexedDB.databases === "function"
		? indexedDB.databases()
			.then((dbs) => dbs.some(({ name }) => name === privateName(directory)))
			.catch(() => true)
		: Promise.resolve(true);
	previousStores.set(directory, exists);
	return exists;
}

export function browserFiles(directory: string) {
	const local = new PrivateFiles(directory);
	if (access === "unavailable") return local;
	const files = new OPFSAdapter(directory);
	const writable = access === "write";
	const hasLocal = () => !writable || hasPrivateFiles(directory);
	return {
		async get(key: string) {
			// A relink while OPFS was unavailable can shadow an older copy.
			if (await hasLocal()) {
				const saved = await local.get(key);
				if (saved) return saved;
			}
			return files.get(key);
		},
		async set(entry: { key: string; value: File }) {
			if (!writable) return local.set(entry);
			await files.set(entry);
			if (await hasLocal()) await local.remove(entry.key);
		},
		async list() {
			const keys = await files.list();
			if (!(await hasLocal())) return keys;
			return [...new Set([...keys, ...(await local.list())])];
		},
		async remove(key: string) {
			if (writable) await files.remove(key);
			if (await hasLocal()) await local.remove(key);
		},
		async clear() {
			if (writable) await files.clear();
			if (await hasLocal()) await local.clear();
		},
		removeLeftovers(take?: (name: string) => boolean) {
			return writable ? files.removeLeftovers(take) : Promise.resolve(0);
		},
	};
}

type StoredFile = {
	name: string;
	type: string;
	lastModified: number;
	bytes: ArrayBuffer;
};
class PrivateFiles {
	private store: IndexedDBAdapter<StoredFile>;
	constructor(directory: string) {
		this.store = new IndexedDBAdapter({
			dbName: privateName(directory),
			storeName: "files",
		});
	}
	async set({ key, value }: { key: string; value: File }) {
		const { name, type, lastModified } = value;
		// Private WebKit may reject Blob values in IDB. This path is intended for small cuts.
		if (value.size > 128 * 1024 * 1024)
			throw new Error("Open a regular browser window for files over 128 MB.");
		await this.store.set({
			key,
			value: { name, type, lastModified, bytes: await value.arrayBuffer() },
		});
	}
	async get(key: string) {
		const record = await this.store.get(key);
		return record
			? new File([record.bytes], record.name, {
					type: record.type,
					lastModified: record.lastModified,
				})
			: null;
	}
	list() {
		return this.store.list();
	}
	remove(key: string) {
		return this.store.remove(key);
	}
	clear() {
		return this.store.clear();
	}
	async removeLeftovers() {
		return 0;
	}
}
