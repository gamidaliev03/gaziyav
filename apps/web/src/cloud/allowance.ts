// Each approval reserves the job's quoted maximum. A read/write transaction serializes
// reservations from separate windows and commits them before either job can start.
import type { GenerationBackend } from "@/ai/generation-backend";

export type SpendAccount = { backend: GenerationBackend; account: string };
export type SpendAllowance = SpendAccount & { total: number; left: number; id: string };

const storeName = "accounts";
const scale = 1_000_000;

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open("gaziyav-spending-allowances", 1);
		request.onupgradeneeded = () => request.result.createObjectStore(storeName);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

export function pricedAccount(scope: SpendAccount | undefined, cost: number | null): scope is SpendAccount {
	return !!scope && /^[a-f0-9]{64}$/.test(scope.account) && cost != null && cost > 0 && Number.isSafeInteger(Math.ceil(cost * scale));
}

async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, finish: (result: T) => void) => void): Promise<T> {
	const db = await open();
	try {
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction(storeName, mode, { durability: "strict" });
			let result: T;
			tx.oncomplete = () => resolve(result);
			tx.onabort = () => reject(tx.error ?? new Error("Could not save spending permission."));
			work(tx.objectStore(storeName), (value) => { result = value; });
		});
	} finally {
		db.close();
	}
}

const key = (scope: SpendAccount) => scope.backend + "/" + scope.account;

export function listAllowances(): Promise<SpendAllowance[]> {
	return transact("readonly", (store, finish) => {
		const req = store.getAll();
		req.onsuccess = () => finish(req.result);
	});
}

export async function revokeAllowance(grant: SpendAllowance) {
	await transact<void>("readwrite", (store, finish) => {
		const req = store.get(key(grant));
		req.onsuccess = () => {
			if (req.result?.id === grant.id) store.delete(key(grant));
			finish();
		};
	});
}

// A renewal replaces exactly the allowance shown in the dialog. A second window
// cannot overwrite a newly granted allowance using an outdated confirmation.
export async function reserveAllowance(scope: SpendAccount, cost: number, renewal?: { total: number; previous: string | null }): Promise<{ approved: boolean; grant?: SpendAllowance; release?: () => Promise<void> }> {
	if (!pricedAccount(scope, cost)) return Promise.resolve({ approved: false });
	const units = Math.ceil(cost * scale);
	const result = await transact<{ approved: boolean; grant?: SpendAllowance }>("readwrite", (store, finish) => {
		const req = store.get(key(scope));
		req.onsuccess = () => {
			let grant = req.result as SpendAllowance | undefined;
			if (renewal) {
				const total = Math.round(renewal.total * scale);
				if ((grant?.id ?? null) !== renewal.previous || !Number.isSafeInteger(total) || total < units || total / scale !== renewal.total) {
					finish({ approved: false, grant });
					return;
				}
				grant = { ...scope, total: total / scale, left: total / scale, id: crypto.randomUUID() };
			}
			const available = Math.round((grant?.left ?? 0) * scale);
			if (!grant || !Number.isSafeInteger(available) || available < units) {
				finish({ approved: false, grant });
				return;
			}
			const updated = { ...grant, left: (available - units) / scale };
			store.put(updated, key(scope));
			finish({ approved: true, grant: updated });
		};
	});
	const grant = result.grant;
	if (!result.approved || !grant) return result;
	if (typeof window !== "undefined") window.dispatchEvent(new Event("gaziyav:allowance"));
	let released = false;
	return { ...result, release: async () => {
		if (released) return;
		released = true;
		await transact<void>("readwrite", (store, finish) => {
			const req = store.get(key(grant));
			req.onsuccess = () => {
				const current = req.result as SpendAllowance | undefined;
				if (current?.id === grant.id) {
					const remaining = Math.min(current.total, (Math.round(current.left * scale) + units) / scale);
					store.put({ ...current, left: remaining }, key(grant));
				}
				finish();
			};
		});
		if (typeof window !== "undefined") window.dispatchEvent(new Event("gaziyav:allowance"));
	} };
}
