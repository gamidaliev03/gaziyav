// Durable deletion tombstones for permanently deleted projects (DATA-03).
// Recorded BEFORE destructive cleanup so a failed DELETE, delayed POST, or crash
// mid-deletion cannot resurrect a deleted project on subsequent launches.
import { IndexedDBAdapter } from "./indexeddb-adapter";

export interface DeletedProjectTombstone {
	id: string;
	deletedAt: number;
	generation: number;
	mirrorRemoved: boolean;
}

const STORAGE_KEY = "opencut:deleted-projects";
const memoryTombstones = new Map<string, DeletedProjectTombstone>();
let adapter: IndexedDBAdapter<DeletedProjectTombstone> | null = null;

function hasIndexedDB(): boolean {
	try {
		return typeof indexedDB !== "undefined";
	} catch {
		return false;
	}
}

function hasLocalStorage(): boolean {
	try {
		return typeof localStorage !== "undefined";
	} catch {
		return false;
	}
}

function getAdapter(): IndexedDBAdapter<DeletedProjectTombstone> | null {
	if (!hasIndexedDB()) return null;
	if (!adapter) {
		adapter = new IndexedDBAdapter<DeletedProjectTombstone>({
			dbName: "video-editor-deleted-projects",
			storeName: "tombstones",
			version: 1,
		});
	}
	return adapter;
}

function isTombstone(v: unknown): v is DeletedProjectTombstone {
	if (!v || typeof v !== "object") return false;
	const t = v as Partial<DeletedProjectTombstone>;
	return (
		typeof t.id === "string" &&
		t.id.length > 0 &&
		typeof t.deletedAt === "number" &&
		Number.isFinite(t.deletedAt) &&
		typeof t.generation === "number" &&
		Number.isSafeInteger(t.generation) &&
		t.generation >= 1 &&
		typeof t.mirrorRemoved === "boolean"
	);
}

function readLocalTombstones(): Map<string, DeletedProjectTombstone> {
	const map = new Map<string, DeletedProjectTombstone>();
	if (!hasLocalStorage()) return map;
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return map;
		const parsed = JSON.parse(raw) as unknown;
		if (!Array.isArray(parsed)) return map;
		for (const item of parsed) {
			if (isTombstone(item)) map.set(item.id, item);
		}
	} catch {}
	return map;
}

function writeLocalTombstones(map: Map<string, DeletedProjectTombstone>): boolean {
	if (!hasLocalStorage()) return false;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify([...map.values()]));
		return true;
	} catch {
		return false;
	}
}

function mergeTombstone(
	a: DeletedProjectTombstone | undefined,
	b: DeletedProjectTombstone,
): DeletedProjectTombstone {
	if (!a) return b;
	if (b.generation > a.generation) return b;
	if (a.generation > b.generation) return a;
	return {
		...a,
		deletedAt: Math.max(a.deletedAt, b.deletedAt),
		mirrorRemoved: a.mirrorRemoved || b.mirrorRemoved,
	};
}

/** Synchronous snapshot of tombstones known in memory or localStorage (used by listDiskCopies). */
export function getKnownDeletedProjectIds(): Set<string> {
	const out = new Set<string>(memoryTombstones.keys());
	for (const id of readLocalTombstones().keys()) out.add(id);
	return out;
}

/** Load all durable deletion tombstones (IndexedDB + localStorage + memory). */
export async function loadDeletionTombstones(): Promise<Map<string, DeletedProjectTombstone>> {
	const merged = new Map<string, DeletedProjectTombstone>();
	for (const t of memoryTombstones.values()) merged.set(t.id, t);
	for (const t of readLocalTombstones().values()) {
		merged.set(t.id, mergeTombstone(merged.get(t.id), t));
	}
	const db = getAdapter();
	if (db) {
		try {
			const rows = await db.getAll();
			for (const row of rows) {
				if (isTombstone(row)) merged.set(row.id, mergeTombstone(merged.get(row.id), row));
			}
		} catch {}
	}
	for (const [id, t] of merged) memoryTombstones.set(id, t);
	return merged;
}

/** Record durable deletion intent before destructive cleanup. */
export async function recordDeletionTombstone({
	id,
	generation,
	mirrorRemoved = false,
}: {
	id: string;
	generation?: number;
	mirrorRemoved?: boolean;
}): Promise<DeletedProjectTombstone> {
	const existing = (await loadDeletionTombstones()).get(id);
	const nextGen = Math.max(
		generation ?? 1,
		(existing?.generation ?? 0) + (mirrorRemoved ? 0 : 1),
	);
	const record: DeletedProjectTombstone = {
		id,
		deletedAt: Date.now(),
		generation: nextGen,
		mirrorRemoved: mirrorRemoved || false,
	};
	memoryTombstones.set(id, record);

	const localMap = readLocalTombstones();
	localMap.set(id, record);
	const localOk = writeLocalTombstones(localMap);

	let idbOk = false;
	const db = getAdapter();
	if (db) {
		try {
			await db.set({ key: id, value: record });
			idbOk = true;
		} catch {}
	}
	if (!localOk && !idbOk && (hasLocalStorage() || hasIndexedDB())) {
		throw new Error("Could not record durable project deletion intent");
	}
	return record;
}

/** Mark the disk mirror as confirmed removed for an already-tombstoned deletion. */
export async function markTombstoneMirrorRemoved(id: string): Promise<void> {
	const existing = (await loadDeletionTombstones()).get(id);
	if (!existing || existing.mirrorRemoved) return;
	const updated: DeletedProjectTombstone = { ...existing, mirrorRemoved: true };
	memoryTombstones.set(id, updated);

	const localMap = readLocalTombstones();
	localMap.set(id, updated);
	writeLocalTombstones(localMap);

	const db = getAdapter();
	if (db) {
		try {
			await db.set({ key: id, value: updated });
		} catch {}
	}
}

/** Test helper: reset in-memory tombstone cache (simulates a cold renderer restart). */
export function resetTombstoneMemoryForTests(): void {
	memoryTombstones.clear();
	adapter = null;
}
