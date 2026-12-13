// An imported file shows in Media (and can go on the timeline) at once; the project's own copy of it is written behind
// (services/storage: the file into the project's folder, then its line in the media list — only then does it survive a
// crash). For a 1 GB source that takes about two seconds on this Mac's disk, and anything else reading the same file
// in those seconds makes it longer: the background brief streamed the whole file to the local server 1.5 s after the
// import, the copy's last part ran at a quarter of its speed, and a crash 3–4 s after the import left the clip
// offline (gaziyav-pro-reliable crash, rc34/rc35: the export refused at 0.0 %, Reverse said the media file is missing).
// This is the one list of the copies still being written, so that work which can wait for them does.

// Archives and project copies preserve media IDs. A write can substitute its
// source file only for reads in the project that owns that particular write.
type Pending = { done: Promise<void>; file?: File };
const storing = new Map<string, Map<string, Pending>>();
const listeners = new Set<(id: string) => void>();

export function trackStore(id: string, store: Promise<unknown>, file?: File, projectId = ""): void {
	const projects = storing.get(id) ?? new Map<string, Pending>();
	storing.set(id, projects);
	const finish = (ok: boolean) => {
		if (projects.get(projectId) !== pending) return;
		projects.delete(projectId);
		if (!projects.size) storing.delete(id);
		if (!ok) return;
		for (const listener of [...listeners]) {
			try {
				listener(id);
			} catch {}
		}
	};
	const pending: Pending = { file, done: store.then(() => finish(true), () => finish(false)) };
	projects.set(projectId, pending);
}

export function fileBeingStored(id: string, projectId = ""): File | undefined {
	return storing.get(id)?.get(projectId)?.file;
}

// Background jobs without a project context can wait for writes but never access their files.
export function isStoring(id: string, projectId?: string): boolean {
	return projectId === undefined ? storing.has(id) : !!storing.get(id)?.has(projectId);
}

export function whenStored(id: string, projectId?: string): Promise<void> {
	const projects = storing.get(id);
	if (!projects) return Promise.resolve();
	if (projectId !== undefined) return projects.get(projectId)?.done ?? Promise.resolve();
	return Promise.all(Array.from(projects.values(), item => item.done)).then(() => {});
}

/** `listener(id)` each time an asset's copy has been written. Returns the unsubscribe function. */
export function onStored(listener: (id: string) => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
