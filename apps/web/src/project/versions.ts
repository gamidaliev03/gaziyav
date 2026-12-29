// The open project's versions, as the editor lists them (Project menu → Versions…): the browser store's own (on open,
// ⌘S, every 2 minutes; the last 10) and the ones kept on disk by time, outside that store (every 10 minutes of
// editing, the last 24 — services/storage/server/project-files.ts), so a version survives the store it protects.
// A version opens as a copy: the project itself is never touched. IDEAL reliable §4, audit #7–9, #11.
import { EditorCore } from "@/core";
import { isOpenableProject } from "@/services/storage/recovery";
import type { SerializedProject } from "@/services/storage/types";

export type ProjectVersion = {
	/** when it was kept (ms) */
	at: number;
	where: "disk" | "browser";
	reason: string;
	/** the disk version's file, or the browser version's time */
	key: string;
};

export async function listProjectVersions(projectId: string): Promise<ProjectVersion[]> {
	const out: ProjectVersion[] = [];
	const browser = await EditorCore.getInstance().project.listVersions({ id: projectId }).catch(() => []);
	for (const b of browser) out.push({ at: b.createdAt, where: "browser", reason: b.reason, key: String(b.createdAt) });
	try {
		const res = await fetch(`/api/project-files/${encodeURIComponent(projectId)}/versions`, {
			cache: "no-store", signal: AbortSignal.timeout(2500),
		});
		const disk = res.ok ? ((await res.json()) as Array<{ file: string; savedAt: number }>) : [];
		for (const d of Array.isArray(disk) ? disk : []) out.push({ at: d.savedAt, where: "disk", reason: "kept", key: d.file });
	} catch {}
	return out.sort((a, b) => b.at - a.at);
}

async function serializedOf(projectId: string, v: ProjectVersion): Promise<SerializedProject | null> {
	if (v.where === "browser") {
		const list = await EditorCore.getInstance().project.listVersions({ id: projectId });
		return list.find((b) => String(b.createdAt) === v.key)?.project ?? null;
	}
	const res = await fetch(`/api/project-files/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(v.key)}`, {
		cache: "no-store", signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) return null;
	const copy = (await res.json().catch(() => null)) as { project?: unknown } | null;
	return copy && isOpenableProject(copy.project) ? copy.project : null;
}

/**
 * The version as a new project «<name> — <time>», with this project's media (copied as Duplicate copies them);
 * returns the new project's id, or null when the version can't be read.
 */
export async function openVersionAsCopy(projectId: string, v: ProjectVersion, name: string): Promise<string | null> {
	const core = EditorCore.getInstance();
	const session = core.project.getSessionRevision(), mediaSession = core.media.getSessionToken();
	const stillHere = () => core.project.getActiveOrNull()?.metadata.id === projectId &&
		core.project.getSessionRevision() === session && core.media.getSessionToken() === mediaSession;
	if (!stillHere()) return null;
	const serialized = await serializedOf(projectId, v);
	if (!isOpenableProject(serialized) || serialized.metadata.id !== projectId || !stillHere()) return null;
	// The open edit must be saved first. Recheck the same live session and
	// flush any additional edits before publishing, even after a long copy.
	if (!(await core.save.flush()) || !stillHere()) return null;
	return core.project.openVersionSnapshotAsCopy({
		sourceProjectId: projectId,
		snapshot: serialized,
		name,
		hasOwnershipDiverged: () => !stillHere(),
		beforePublication: async () => stillHere() && (!core.save.getIsDirty() || await core.save.flush()) && stillHere(),
	});
}
