// Disk snapshots keep the previous copy and versions outside their main file.
import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pf-versions-"));
const pf = await import("../server/project-files");
const before = process.env.STUDIO_DATA_DIR;
beforeEach(() => {
	process.env.STUDIO_DATA_DIR = dir;
});
afterEach(() => {
	if (before === undefined) delete process.env.STUDIO_DATA_DIR;
	else process.env.STUDIO_DATA_DIR = before;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const now = new Date();
const date = now.toISOString();
const snapshot = (id: string, n: number) => ({
	v: 1,
	savedAt: now.getTime(),
	project: {
		metadata: { id, name: String(n), createdAt: date, updatedAt: date },
		settings: { canvasSize: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 } },
		scenes: [{ tracks: { main: { elements: [] }, overlay: [], audio: [] } }],
	},
	media: [],
});
const write = (id: string, n: number) => pf.writeProjectFile(id, JSON.stringify(snapshot(id, n)));
const displayName = (raw: string | null) => raw === null ? null : JSON.parse(raw).project.metadata.name;

test("a save keeps the copy before, and a first version outside it", () => {
	write("first", 1);
	write("first", 2);
	const base = path.join(dir, "projects", "first.json");
	expect(displayName(fs.readFileSync(base, "utf8"))).toBe("2");
	expect(displayName(fs.readFileSync(`${base}.prev`, "utf8"))).toBe("1");
	expect(pf.listProjectVersions("first")).toHaveLength(1);
	expect(pf.listProjectFiles().some((item) => item.id === "first")).toBe(true);
});

test("a failed replacement preserves the last readable previous copy", () => {
	write("interrupted", 1);
	write("interrupted", 2);
	const base = path.join(dir, "projects", "interrupted.json");
	fs.writeFileSync(base, "damaged copy");
	const rename = fs.renameSync;
	const failCommit = spyOn(fs, "renameSync").mockImplementation((from, to) => {
		if (to === base) throw new Error("Synthetic full disk");
		return rename(from, to);
	});
	try {
		expect(() => write("interrupted", 3)).toThrow("Synthetic full disk");
	} finally {
		failCommit.mockRestore();
	}
	expect(displayName(fs.readFileSync(`${base}.prev`, "utf8"))).toBe("1");
	expect(displayName(pf.readProjectFile("interrupted"))).toBe("1");
});

test("a newly written thumbnail for an older edit cannot roll back the disk copy", () => {
	const stale = snapshot("edit-date", 1);
	const newer = snapshot("edit-date", 2);
	newer.project.metadata.updatedAt = new Date(now.getTime() + 10).toISOString();
	stale.savedAt = now.getTime() + 100;
	pf.writeProjectFile("edit-date", JSON.stringify(newer));
	pf.writeProjectFile("edit-date", JSON.stringify(stale));
	expect(pf.readProjectFile("edit-date")).toBe(JSON.stringify(newer));
});

test("an older current copy left by a previous version does not hide newer edits in .prev", () => {
	const stale = snapshot("older-current", 1);
	const newer = snapshot("older-current", 2);
	newer.project.metadata.updatedAt = new Date(now.getTime() + 10).toISOString();
	const base = path.join(dir, "projects", "older-current.json");
	pf.writeProjectFile("older-current", JSON.stringify(newer));
	fs.renameSync(base, `${base}.prev`);
	fs.writeFileSync(base, JSON.stringify(stale));
	expect(pf.readProjectFile("older-current")).toBe(JSON.stringify(newer));
	const next = structuredClone(newer);
	next.project.metadata.name = "3";
	next.project.metadata.updatedAt = new Date(now.getTime() + 20).toISOString();
	pf.writeProjectFile("older-current", JSON.stringify(next));
	expect(pf.readProjectFile("older-current")).toBe(JSON.stringify(next));
	expect(fs.readFileSync(`${base}.prev`, "utf8")).toBe(JSON.stringify(newer));
});

test("bad JSON, wrong IDs and damaged track schemas fall through to complete copies", () => {
	write("damaged", 1);
	write("damaged", 2);
	const base = path.join(dir, "projects", "damaged.json");
	fs.writeFileSync(base, '{"n": 3, broken');
	expect(displayName(pf.readProjectFile("damaged"))).toBe("1");
	fs.writeFileSync(base, JSON.stringify(snapshot("another-project", 3)));
	expect(displayName(pf.readProjectFile("damaged"))).toBe("1");
	const malformed = snapshot("damaged", 4);
	Reflect.deleteProperty(malformed.project.scenes[0].tracks, "audio");
	fs.writeFileSync(`${base}.prev`, JSON.stringify(malformed));
	// Both current and previous parse; the newest whole candidate is the retained version.
	expect(displayName(pf.readProjectFile("damaged"))).toBe("1");
	const version = pf.listProjectVersions("damaged")[0].file;
	fs.writeFileSync(path.join(dir, "projects", "versions", "damaged", version), '{"v":1,"project":{"metadata":{"id":"damaged"}}}');
	expect(pf.readProjectFile("damaged")).toBeNull();
	expect(pf.readProjectVersion("damaged", version)).toBeNull();
});

test("removing a project removes its copies and versions", () => {
	write("removed", 1);
	pf.removeProjectFile("removed");
	expect(pf.readProjectFile("removed")).toBeNull();
	expect(fs.existsSync(path.join(dir, "projects", "versions", "removed"))).toBe(false);
});

test("an older project with no scenes or media can still recover from its previous-only copy", () => {
	const legacy = snapshot("older", 4);
	Reflect.deleteProperty(legacy.project, "scenes");
	Reflect.deleteProperty(legacy.project.settings, "fps");
	pf.writeProjectFile("older", JSON.stringify(legacy));
	const main = path.join(dir, "projects", "older.json");
	fs.renameSync(main, `${main}.prev`);
	expect(pf.listProjectFiles().filter(({ id }) => id === "older")).toHaveLength(1);
	expect(displayName(pf.readProjectFile("older"))).toBe("4");
});

test("strict disk media roots include current, previous and retained version dependencies, not unrelated pool rows", async () => {
	const id = "retention-roots";
	const row = (id: string, extra: Record<string, unknown> = {}) => ({
		id, name: id + ".mp4", type: "video", size: 100, lastModified: 1, ...extra,
	});
	const disk = (n: number, mediaId?: string, media: ReturnType<typeof row>[] = []) => {
		const copy = snapshot(id, n);
		copy.project.metadata.updatedAt = new Date(now.getTime() + n).toISOString();
		return {
			...copy, media,
			project: { ...copy.project, scenes: [{ tracks: { main: { elements: mediaId ? [{ mediaId }] : [] }, overlay: [], audio: [] } }] },
		};
	};
	// First saved copy becomes a kept disk version; later saves rotate .prev.
	pf.writeProjectFile(id, JSON.stringify(disk(1, "historic", [
		row("historic", { neural: { sourceId: "historic-base" }, editingOriginalId: "historic-camera" }),
		row("historic-base"), row("historic-camera", { editingOriginalOf: "historic" }),
		row("unrelated"), row("unselected-camera", { editingOriginalOf: "historic" }),
	])));
	pf.writeProjectFile(id, JSON.stringify(disk(2, "previous", [
		row("previous"), row("legacy-camera", { editingOriginalOf: "previous" }), row("unrelated"),
	])));
	pf.writeProjectFile(id, JSON.stringify(disk(3, "current", [row("current"), row("unrelated")])));
	expect(new Set(pf.projectMediaRetentionIds(id))).toEqual(new Set([
		"historic", "historic-base", "historic-camera", "previous", "legacy-camera", "current",
	]));
	const { GET } = await import("@/app/api/project-files/[[...path]]/route");
	const response = await GET(new Request("http://127.0.0.1:3000/api/project-files/" + id + "/media-retention", { headers: { host: "127.0.0.1:3000" } }), {
		params: Promise.resolve({ path: [id, "media-retention"] }),
	});
	expect(response.ok).toBe(true);
	expect(new Set((await response.json()).mediaIds)).toEqual(new Set(pf.projectMediaRetentionIds(id)));
});

test("strict disk media retention refuses corrupt or incomplete history instead of claiming it is empty", () => {
	const id = "retention-incomplete";
	pf.writeProjectFile(id, JSON.stringify(snapshot(id, 1)));
	const version = pf.listProjectVersions(id)[0].file;
	fs.writeFileSync(path.join(dir, "projects", "versions", id, version), "{broken JSON");
	expect(() => pf.projectMediaRetentionIds(id)).toThrow();
	const other = "retention-missing-row";
	const copy = snapshot(other, 1);
	const doc = { ...copy, project: { ...copy.project, scenes: [{ tracks: { main: { elements: [{ mediaId: "unknown" }] }, overlay: [], audio: [] } }] } };
	pf.writeProjectFile(other, JSON.stringify(doc));
	expect(() => pf.projectMediaRetentionIds(other)).toThrow("incomplete media metadata");
	expect(pf.projectMediaRetentionIds("no-retained-history")).toEqual([]);
});
