export type MediaSortKey = "name" | "type" | "duration" | "size" | "date" | "origin";
export type MediaSortOrder = "asc" | "desc";

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export interface SortableMedia {
	name: string;
	type: string;
	duration?: number;
	file?: { size: number; lastModified?: number };
	origin?: "source" | "result";
}

export function compareMedia(a: SortableMedia, b: SortableMedia, key: string, order: MediaSortOrder): number {
	let primary = 0;
	switch (key) {
		case "name":
			primary = names.compare(a.name, b.name);
			break;
		case "type":
			primary = names.compare(a.type, b.type);
			break;
		case "duration":
			primary = (a.duration ?? 0) - (b.duration ?? 0);
			break;
		case "size":
			primary = (a.file?.size ?? 0) - (b.file?.size ?? 0);
			break;
		case "date":
			primary = (a.file?.lastModified ?? 0) - (b.file?.lastModified ?? 0);
			break;
		case "origin":
			primary = Number(a.origin === "result") - Number(b.origin === "result");
			break;
		default:
			return 0;
	}
	return primary * (order === "asc" ? 1 : -1) || names.compare(a.name, b.name);
}
