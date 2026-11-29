// The person's own mixer presets: kept in this Mac's app storage (the same storage the app's settings keep, which an
// update of the app does not touch), and with the project they were saved in (model.ts withProjectPreset).
import { create } from "zustand";
import { BUILTIN_PRESETS } from "./builtin";
import { type MixPreset, cleanPreset } from "./model";

export const LIBRARY_KEY = "gaziyav.mixer-presets";
const MAX = 200;

function read(): MixPreset[] {
	try {
		const raw = typeof localStorage !== "undefined" ? localStorage.getItem(LIBRARY_KEY) : null;
		const list = raw ? (JSON.parse(raw) as unknown) : [];
		return Array.isArray(list) ? list.map(cleanPreset).filter((p): p is MixPreset => p !== null) : [];
	} catch {
		return [];
	}
}

function write(list: MixPreset[]): void {
	try {
		localStorage.setItem(LIBRARY_KEY, JSON.stringify(list));
	} catch {
		// storage full or blocked: the preset is still kept with the project
	}
}

interface LibraryState {
	presets: MixPreset[];
	/** Kept (one of the same kind and name replaces the older one). */
	save(preset: MixPreset): void;
	remove(id: string): void;
	/** Read again (another window saved one). */
	reload(): void;
}

export const usePresetLibrary = create<LibraryState>()((set, get) => ({
	presets: read(),
	save(preset) {
		const clean = cleanPreset(preset);
		if (!clean) return;
		const list = [clean, ...get().presets.filter((p) => p.id !== clean.id && !(p.kind === clean.kind && p.name === clean.name))].slice(0, MAX);
		write(list);
		set({ presets: list });
	},
	remove(id) {
		const list = get().presets.filter((p) => p.id !== id);
		write(list);
		set({ presets: list });
	},
	reload() {
		set({ presets: read() });
	},
}));

/**
 * What a menu offers for a kind: the built-in ones, then the person's own (the library, and the project's that the
 * library does not have — a project opened on another Mac brings its presets along).
 */
export function presetsFor(kind: MixPreset["kind"], library: readonly MixPreset[], project: readonly MixPreset[]): { builtIn: MixPreset[]; own: MixPreset[] } {
	const builtIn = BUILTIN_PRESETS.filter((p) => p.kind === kind);
	const own: MixPreset[] = [];
	const seen = new Set<string>();
	for (const p of [...library, ...project]) {
		if (p.kind !== kind || seen.has(p.id)) continue;
		seen.add(p.id);
		own.push(p);
	}
	own.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
	return { builtIn, own };
}

export const newPresetId = () => `user:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
