// The page's side of the projects' disk copies (server/project-files.ts). After each save the project and its media
// list follow to a file on the Mac's disk within two seconds (ten for a copy over a megabyte; the newest state wins);
// when the home page lists the projects, one the browser storage has lost (Chromium threw the IndexedDB away after a
// full disk) is written back from its copy — its media files are still in the project's own folder. Only in the Mac
// app (a plain browser and Web Lite have no app server).
import { toast } from "sonner";
import { t } from "@/i18n";
import type { MediaAssetData, SerializedProject } from "./types";

const BASE = "/api/project-files";
const GAP_MS = 2000;
/** A big project (hundreds of clips, many media thumbnails) is copied at most every 10 s. */
const BIG_GAP_MS = 10_000;
const BIG_BYTES = 1_000_000;
const CHECKPOINT_WAIT_MS = 1800;

export interface ProjectDiskCopy {
	v: 1;
	savedAt: number;
	project: SerializedProject;
	media: MediaAssetData[];
}

function enabled(): boolean {
	return typeof window !== "undefined" && typeof fetch === "function" && "studioApp" in window;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const lastAt = new Map<string, number>();
const lastBytes = new Map<string, number>();
const gone = new Set<string>();
const pending = new Map<string, ReadCopy>();
const writing = new Map<string, Promise<boolean>>();
const failures = new Map<string, number>();
const RETRY_DELAYS = [4_000, 10_000, 20_000, 40_000];
type ReadCopy = () => Promise<ProjectDiskCopy | null>;
const backupNotice = (id: string) => `project-disk-copy:${id}`;

async function write(projectId: string, read: ReadCopy): Promise<void> {
	lastAt.set(projectId, Date.now());
	const copy = await read();
	if (!copy || gone.has(projectId)) return;
	const body = JSON.stringify(copy);
	lastBytes.set(projectId, body.length);
	const response = await fetch(`${BASE}/${encodeURIComponent(projectId)}`, {
		method: "POST",
		headers: { "X-Studio": "1", "Content-Type": "text/plain" },
		body,
	});
	if (!response.ok) throw new Error(`Project backup: HTTP ${response.status}`);
}

function schedule(projectId: string, wait?: number): void {
	if (timers.has(projectId) || writing.has(projectId) || !pending.has(projectId) || gone.has(projectId)) return;
	const gap = (lastBytes.get(projectId) ?? 0) > BIG_BYTES ? BIG_GAP_MS : GAP_MS;
	timers.set(projectId, setTimeout(() => {
		timers.delete(projectId);
		void flush(projectId);
	}, wait ?? Math.max(0, (lastAt.get(projectId) ?? 0) + gap - Date.now())));
}

function flush(projectId: string): Promise<boolean> {
	const current = writing.get(projectId);
	if (current) return current;
	const read = pending.get(projectId);
	if (!read || gone.has(projectId)) return Promise.resolve(true);
	pending.delete(projectId);
	let retryAfter: number | undefined;
	const saving = write(projectId, read).then(() => {
		if (failures.delete(projectId)) toast.dismiss(backupNotice(projectId));
		return true;
	}).catch(() => {
		if (gone.has(projectId)) return true;
		if (!pending.has(projectId)) pending.set(projectId, read);
		const tries = failures.get(projectId) ?? 0;
		retryAfter = RETRY_DELAYS[tries];
		failures.set(projectId, tries + 1);
		if (tries === 0) toast.warning(t("The project backup could not be updated. Gaziyav will try again."), {
			id: backupNotice(projectId),
			duration: Infinity,
			action: { label: t("Retry"), onClick: () => {
				const timer = timers.get(projectId);
				if (timer) clearTimeout(timer);
				timers.delete(projectId);
				failures.set(projectId, 1);
				schedule(projectId, 0);
			} },
		});
		return false;
	}).finally(() => {
		writing.delete(projectId);
		if (retryAfter !== undefined || !failures.has(projectId)) schedule(projectId, retryAfter);
	});
	writing.set(projectId, saving);
	return saving;
}

function clearScheduled(projectId: string): void {
	const timer = timers.get(projectId);
	if (timer) clearTimeout(timer);
	timers.delete(projectId);
}

/** Finish an older write first, then bring forward the latest pending copy. A timeout leaves the writer serialized. */
export async function flushPendingDiskCopy(projectId: string, waitMs = CHECKPOINT_WAIT_MS): Promise<boolean> {
	if (!enabled() || gone.has(projectId) || (!pending.has(projectId) && !writing.has(projectId))) return true;
	const drain = (async () => {
		const current = writing.get(projectId);
		if (current && !(await current)) return false;
		clearScheduled(projectId);
		return flush(projectId);
	})();
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([drain, new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), waitMs); })]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

/** A close from Home can still have pending writes from the editor or an imported project. */
export async function flushPendingDiskCopies(preferred?: string): Promise<boolean> {
	const ids = new Set(preferred ? [preferred, ...writing.keys(), ...pending.keys()] : [...writing.keys(), ...pending.keys()]);
	const deadline = Date.now() + CHECKPOINT_WAIT_MS;
	let ok = true;
	for (const id of ids) {
		const left = deadline - Date.now();
		if (left <= 0) return false;
		if (!(await flushPendingDiskCopy(id, left))) ok = false;
	}
	return ok;
}

/** After a save, coalesce disk writes while keeping the most recent snapshot. */
export function copyToDiskSoon(projectId: string, read: ReadCopy): void {
	if (!enabled()) return;
	gone.delete(projectId);
	pending.set(projectId, read);
	if ((failures.get(projectId) ?? 0) > RETRY_DELAYS.length) failures.set(projectId, 1);
	schedule(projectId);
}

/** Remove the mirror only after an in-flight write for the same project has ended. */
export function removeDiskCopy(projectId: string): void {
	if (!enabled()) return;
	gone.add(projectId);
	clearScheduled(projectId);
	pending.delete(projectId);
	failures.delete(projectId);
	toast.dismiss(backupNotice(projectId));
	void (writing.get(projectId) ?? Promise.resolve()).then(() => {
		if (gone.has(projectId)) return fetch(`${BASE}/${encodeURIComponent(projectId)}`, { method: "DELETE", headers: { "X-Studio": "1" } });
	}).catch(() => {});
}

function parse(raw: string): ProjectDiskCopy | null {
	try {
		const copy = JSON.parse(raw) as ProjectDiskCopy | null;
		return copy?.project?.metadata?.id ? copy : null;
	} catch {
		return null;
	}
}

/** One project's copy, or null. */
export async function readDiskCopy(projectId: string, signal?: AbortSignal): Promise<ProjectDiskCopy | null> {
	if (!enabled()) return null;
	const raw = await fetch(`${BASE}/${encodeURIComponent(projectId)}`, { cache: "no-store", signal })
		.then((res) => (res.ok ? res.text() : "null"))
		.catch(() => "null");
	return parse(raw);
}

/** The projects that have a copy on disk; null when the app server can't be asked (then nothing is decided). */
export async function listDiskCopies(): Promise<Set<string> | null> {
	if (!enabled()) return null;
	const list = (await fetch(BASE, { cache: "no-store", signal: AbortSignal.timeout(2500) })
		.then((res) => (res.ok ? res.json() : null))
		.catch(() => null)) as Array<{ id: string; savedAt: number }> | null;
	return Array.isArray(list) ? new Set(list.map((entry) => entry.id).filter((id) => !gone.has(id))) : null;
}

/** A copy written now (a project from an older version that has none yet). */
export async function writeDiskCopyNow(projectId: string, read: ReadCopy): Promise<void> {
	if (!enabled() || timers.has(projectId) || gone.has(projectId)) return;
	pending.set(projectId, read);
	await flush(projectId);
}
