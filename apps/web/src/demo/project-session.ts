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
	// A busy project (false) must never be treated as an unavailable API (null).
	const pending = new Map<string, Promise<boolean | null>>();
	return function claim(id: string): Promise<boolean | null> {
		if (!locks) return Promise.resolve(null);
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
		}).catch(() => null);
		pending.set(id, granted);
		void granted.then((ok) => {
			if (!ok) pending.delete(id);
		});
		return granted;
	};
}

function browserLocks(): LockManager | undefined {
	try {
		const locks = globalThis.navigator?.locks;
		return typeof locks?.request === "function" ? locks : undefined;
	} catch {
		// Restricted contexts may deny access to the lock manager itself.
		return undefined;
	}
}

export const claimProject = createLease(browserLocks());

// A second tab may have Web Locks even when this one was denied. This marker
// can only require a copy, never grant a lease. A crash may leave it behind.
const unprotectedKey = (id: string) => "gzdemo.unlocked." + id;

export function unprotectedProject(id: string): boolean {
	try {
		return window.localStorage.getItem(unprotectedKey(id)) === "1";
	} catch {
		return false;
	}
}

export function markUnprotected(id: string) {
	const key = unprotectedKey(id);
	try {
		window.localStorage.setItem(key, "1");
	} catch {
		return;
	}
	window.addEventListener("pagehide", (event) => {
		if (event.persisted) return;
		try {
			window.localStorage.removeItem(key);
		} catch {
			// A stale marker only offers a separate copy on next open.
		}
	});
}

export function withoutAction(url: string) {
	const clean = new URL(url);
	for (const key of ["sample", "start", "new", "edit", "create"]) clean.searchParams.delete(key);
	return clean.pathname + clean.search + clean.hash;
}
