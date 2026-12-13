import { demoName } from "./flag";
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";

type Device = {
	onLine: boolean;
	deviceMemory?: number;
	connection?: { saveData?: boolean; effectiveType?: string };
};

export function mayPreloadEditor({ onLine, deviceMemory, connection }: Device) {
	if (!onLine || connection?.saveData || (deviceMemory && deviceMemory <= 2)) return false;
	return !["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "");
}

// Checking keys only keeps the timeline, WASM and migrations out of an empty start screen.
// Leave every existing library (and every ambiguous result) to the regular storage service.
export async function hasLocalProjects() {
	try {
		const projects = new IndexedDBAdapter({
			dbName: demoName("video-editor-projects"),
			storeName: "projects",
			version: 1,
		});
		return (await projects.list()).length > 0;
	} catch {
		return true;
	}
}

const RETRY_BRIEF = "gzdemo.retry-brief";

export function rememberBrief(brief: string) {
	try {
		if (brief) sessionStorage.setItem(RETRY_BRIEF, brief.slice(0, 640));
		else sessionStorage.removeItem(RETRY_BRIEF);
		return true;
	} catch {
		return false;
	}
}

export function takeBrief() {
	try {
		const brief = sessionStorage.getItem(RETRY_BRIEF);
		if (brief !== null) sessionStorage.removeItem(RETRY_BRIEF);
		return brief?.slice(0, 640) ?? "";
	} catch {
		return "";
	}
}
