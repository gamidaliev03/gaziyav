// A duplicated project keeps its grading stills (the final gate, 28.11: «Дублировать» dropped them): on
// «gz:project-duplicated» (core/managers/project-manager.ts) every still of the source is copied under the new id —
// the same frame, the same grade, a key of its own. Imported by the pages where a project can be duplicated (Projects,
// the editor), so it listens before the event, without loading the grading window.
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import type { Still } from "./stills";

let listening = false;

/** Copies the stills of `from` under `to` (`<project id>:<still id>` keys); returns how many. */
export async function copyStills(from: string, to: string): Promise<number> {
	const adapter = new IndexedDBAdapter<Still>({ dbName: "gaziyav-grade-stills", storeName: "stills" });
	const keys = (await adapter.list()).filter((key) => key.startsWith(`${from}:`));
	let n = 0;
	for (const key of keys) {
		const still = await adapter.get(key);
		if (!still) continue;
		const id = `${to}:${key.slice(from.length + 1)}`;
		await adapter.set({ key: id, value: { ...still, id, projectId: to } });
		n++;
	}
	return n;
}

export function listenForDuplicates() {
	if (listening || typeof window === "undefined") return;
	listening = true;
	window.addEventListener("gz:project-duplicated", (e) => {
		const d = (e as CustomEvent<{ from: string; to: string }>).detail;
		if (!d?.from || !d.to) return;
		void copyStills(d.from, d.to).catch(() => {});
	});
}

listenForDuplicates();
