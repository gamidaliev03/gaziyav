// The address is shareable. It never carries an identifier from a local library.
const TAB_PROJECT = "gzdemo.tab-project";
export const tabProject = (): string | null => {
	try {
		return sessionStorage.getItem(TAB_PROJECT);
	} catch {
		return null;
	}
};
export function selectInTab(id: string | null) {
	try {
		if (id) sessionStorage.setItem(TAB_PROJECT, id);
		else sessionStorage.removeItem(TAB_PROJECT);
	} catch {
		/* Opening from the library still works without session storage. */
	}
}

/** A document owns its write lease until it is discarded, even if React remounts. */
export function createLease(locks: LockManager | undefined) {
	const pending = new Map<string, Promise<boolean>>();
	return function claim(id: string): Promise<boolean> {
		if (!locks) return Promise.resolve(true);
		const active = pending.get(id);
		if (active) return active;
		const granted = new Promise<boolean>((resolve, reject) => {
			void locks
				.request(
					"gzdemo:editing:" + id,
					{ ifAvailable: true },
					async (lock) => {
						resolve(!!lock);
						if (lock) await new Promise<void>(() => {});
					},
				)
				.catch(reject);
		});
		pending.set(id, granted);
		void granted.then(
			(ok) => {
				if (!ok) pending.delete(id);
			},
			() => pending.delete(id),
		);
		return granted;
	};
}
export const claimProject = createLease(
	typeof navigator === "undefined" ? undefined : navigator.locks,
);

export function withoutAction(url: string) {
	const clean = new URL(url);
	for (const key of ["sample", "start", "new"]) clean.searchParams.delete(key);
	return clean.pathname + clean.search + clean.hash;
}
