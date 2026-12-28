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
const listeners = new Set<(id: string) => void>();

/** A projectless consumer may wait for IO, but cannot borrow a different project's bytes. */
export function trackStore(id: string, store: Promise<unknown>, file?: File, projectId?: string): void {
	const done = store.then(() => true, () => false);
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

/** `listener(id)` each time an asset's copy has been written. Returns the unsubscribe function. */
export function onStored(listener: (id: string) => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
