// A disk snapshot must identify the requested project and carry enough of the editor's saved schema to reopen it.
import type { MediaAssetData, SerializedProject } from "./types";

export interface ProjectDiskCopy {
	v: 1;
	savedAt: number;
	project: SerializedProject;
	media: MediaAssetData[];
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;
const validTrack = (v: unknown) => record(v) && Array.isArray(v.elements) && v.elements.every(record);

export function projectEditTime(project: Pick<SerializedProject, "metadata">): number {
	return typeof project.metadata.updatedAt === "string" ? Date.parse(project.metadata.updatedAt) : NaN;
}

export function isProjectSnapshot(value: unknown, id: string): value is SerializedProject {
	if (!record(value) || !record(value.metadata) || !record(value.settings)) return false;
	const { metadata, settings, scenes } = value;
	const { canvasSize } = settings;
	if (metadata.id !== id || typeof metadata.name !== "string"
		|| typeof metadata.createdAt !== "string" || !Number.isFinite(Date.parse(metadata.createdAt))
		|| typeof metadata.updatedAt !== "string" || !Number.isFinite(Date.parse(metadata.updatedAt))
		|| !record(canvasSize) || !positive(canvasSize.width) || !positive(canvasSize.height)) return false;
	// The editor repairs missing or invalid FPS on open. Older empty projects also had no scenes.
	// A scene, when present, must have all three track groups.
	return scenes == null || (Array.isArray(scenes) && scenes.every((scene) => {
		if (!record(scene) || !record(scene.tracks)) return false;
		const { main, overlay, audio } = scene.tracks;
		return validTrack(main) && Array.isArray(overlay) && overlay.every(validTrack) && Array.isArray(audio) && audio.every(validTrack);
	}));
}

function isMediaRow(value: unknown): value is MediaAssetData {
	return record(value)
		&& typeof value.id === "string" && value.id.length > 0 && value.id !== "." && value.id !== ".." && !/[\\/\0]/.test(value.id)
		&& typeof value.name === "string" && (value.type === "video" || value.type === "audio" || value.type === "image")
		&& finite(value.size) && value.size >= 0 && finite(value.lastModified)
		&& (value.source == null || (record(value.source) && typeof value.source.path === "string"));
}

export function isProjectDiskCopy(value: unknown, id: string): value is ProjectDiskCopy {
	return record(value) && value.v === 1 && positive(value.savedAt)
		&& isProjectSnapshot(value.project, id)
		&& Array.isArray(value.media) && value.media.every(isMediaRow);
}

/**
 * Equal edit timestamps leave the IndexedDB timeline in charge. Boards already on either saved document keep their own
 * edits when the other document has a provably newer revision of that same board. An absent board is never resurrected
 * by a board-only reconciliation.
 */
export function reconcileDiskProject(current: SerializedProject, disk: SerializedProject): SerializedProject | null {
	const diskIsNewer = projectEditTime(disk) > projectEditTime(current);
	const base = diskIsNewer ? disk : current;
	const other = diskIsNewer ? current : disk;
	if (!base.boards || !Array.isArray(base.boards.list) || !Array.isArray(other.boards?.list)) {
		return diskIsNewer ? base : null;
	}
	let changedBoards = false;
	const byId = new Map(other.boards.list.filter((board) => board && finite(board.updatedAt)).map((board) => [board.id, board]));
	const list = base.boards.list.map((board) => {
		if (!board || !finite(board.updatedAt)) return board;
		const alternate = byId.get(board.id);
		if (!alternate || alternate.updatedAt <= board.updatedAt) return board;
		changedBoards = true;
		return alternate;
	});
	if (!changedBoards) return diskIsNewer ? base : null;
	return { ...base, boards: { ...base.boards, list } };
}

/** Media directly referenced by an already-openable project, rather than arbitrary rows from its older disk list. */
export function referencedMedia(project: SerializedProject): Set<string> {
	const ids = new Set<string>();
	const include = (id: unknown) => { if (typeof id === "string" && id) ids.add(id); };
	for (const scene of project.scenes ?? []) {
		for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
			for (const clip of track.elements) {
				if ("mediaId" in clip) include(clip.mediaId);
				if ("aiOff" in clip) include(clip.aiOff);
			}
		}
	}
	for (const board of Array.isArray(project.boards?.list) ? project.boards.list : []) {
		for (const node of Array.isArray(board?.nodes) ? board.nodes : []) {
			if (!node) continue;
			if (node.source?.from === "media") include(node.source.id);
			if (node.source?.from === "clip") include(node.source.mediaId);
			include(node.output?.mediaId);
			if (Array.isArray(node.takes)) for (const take of node.takes) include(take?.mediaId);
		}
	}
	return ids;
}
