import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { OPFSAdapter } from "@/services/storage/opfs-adapter";
import { features } from "./support";

// WebKit can advertise getDirectory and reject it on every call in a private window.
// Decide once per document, before any editor access. Never switch mid-write.
let fallback = false;
export async function prepareBrowserFiles(): Promise<boolean> {
	try {
		const { opfs, opfsWrite } = features();
		if (!opfs || !opfsWrite) fallback = true;
		else await navigator.storage.getDirectory();
	} catch {
		fallback = true;
	}
	return fallback;
}
export function browserFiles(directory: string) {
	if (!fallback) return new OPFSAdapter(directory);
	return new PrivateFiles(directory);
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
			dbName: directory + "-transient",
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
