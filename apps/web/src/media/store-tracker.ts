// An imported file shows in Media (and can go on the timeline) at once; the project's own copy of it is written behind
// (services/storage: the file into the project's folder, then its line in the media list — only then does it survive a
// crash). For a 1 GB source that takes about two seconds on this Mac's disk, and anything else reading the same file
// in those seconds makes it longer: the background brief streamed the whole file to the local server 1.5 s after the
// import, the copy's last part ran at a quarter of its speed, and a crash 3–4 s after the import left the clip
// offline (gaziyav-pro-reliable crash, rc34/rc35: the export refused at 0.0 %, Reverse said the media file is missing).
// This is the one list of the copies still being written, so that work which can wait for them does.

// Duplicating a project reuses its asset IDs. Pending File objects and IO
// therefore belong to (project, asset), never to the asset ID alone.
type Write = { settled: Promise<void>; file?: File };
const writes = new Map<string, Map<string | undefined, Write>>();
// Native process exit must drain every accepted store, even an older
// receipt superseded in the live per-asset lookup or one in another project.
const pendingReceipts = new Set<Promise<boolean>>();
const listeners = new Set<(id: string) => void>();

function registerReceipt(store: Promise<unknown>): Promise<boolean> {
	const done = store.then(() => true, () => false);
	pendingReceipts.add(done);
	void done.then(() => { pendingReceipts.delete(done); });
	return done;
}

/** For an accepted durable write that must finish before native close but is
 * not an import. Do not expose its staging File, overwrite its import lookup,
 * or notify import listeners. The caller still owns the original result. */
export function trackMediaReceipt<T>(store: Promise<T>): Promise<T> {
	registerReceipt(store);
	return store;
}

/** A projectless consumer may wait for IO, but cannot borrow a different project's bytes. */
export function trackStore(id: string, store: Promise<unknown>, file?: File, projectId?: string): void {
	const done = registerReceipt(store);
	const entry: Write = { settled: done.then(() => {}), file };
	let group = writes.get(id);
	if (!group) { group = new Map(); writes.set(id, group); }
	const own = group;
	own.set(projectId, entry);
	void done.then((ok) => {
		if (own.get(projectId) !== entry) return; // a newer store in this same project superseded it
		own.delete(projectId);
		if (!own.size) writes.delete(id);
		if (!ok) return;
		for (const listener of [...listeners]) {
			try { listener(id); } catch {}
		}
	});
}

/** No fallback across projects, including when the same asset ID is being stored in a duplicate. */
export function fileBeingStored(id: string, projectId?: string): File | undefined {
	return writes.get(id)?.get(projectId)?.file;
}

export function isStoring(id: string, projectId?: string): boolean {
	const group = writes.get(id);
	return projectId !== undefined ? !!group?.has(projectId) : !!group?.size;
}

/** Legacy consumers that do not know the project conservatively wait for all matching stores. */
export function whenStored(id: string, projectId?: string): Promise<void> {
	const group = writes.get(id);
	if (!group) return Promise.resolve();
	if (projectId !== undefined) return group.get(projectId)?.settled ?? Promise.resolve();
	return Promise.all([...group.values()].map(entry => entry.settled)).then(() => {});
}

/** A native close must not unload any project's accepted media write. */
export function hasPendingMediaStores(): boolean {
	return pendingReceipts.size > 0;
}

/** Keep native-close waiting bounded, so the shell can offer Keep Open or
 * Retry rather than silently approve a timed-out or failed media write. */
export async function flushPendingMediaStores(waitMs = 1200): Promise<boolean> {
	const deadline = Date.now() + Math.max(0, waitMs);
	while (pendingReceipts.size) {
		const left = deadline - Date.now();
		if (left <= 0) return false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const receipts = await Promise.race([
				Promise.all([...pendingReceipts]),
				new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), left); }),
			]);
			if (!receipts || receipts.some(ok => !ok)) return false;
		} finally { clearTimeout(timer); }
	}
	return true;
}

/** `listener(id)` each time an asset's copy has been written. Returns the unsubscribe function. */
export function onStored(listener: (id: string) => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
