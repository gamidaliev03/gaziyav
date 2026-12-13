import { describe, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { applyBudgetCeilings, BUDGETS, budgetLimit, type CacheName, joinBudget } from "@/platform/memory-budget";
import { importFiles } from "../import-files";
import { phoneBudget } from "../memory-tier";
import { movieFile, phoneExportSizes } from "../share-export";

const makeFile = (name: string, body = name) => new File([body], name, { type: "image/png" });
const source = (file: File) => ({ file, type: "image" as const, name: file.name });
function fixture() {
	const scope = { project: "mobile", scene: "main", token: 5 };
	const assets: MediaAsset[] = [{ ...source(makeFile("existing.png")), id: "old" }];
	const editor = {
		project: { getActiveOrNull: () => ({ metadata: { id: scope.project } }) },
		scenes: { getActiveSceneOrNull: () => ({ id: scope.scene }) },
		media: {
			getSessionToken: () => scope.token,
			getAssets: () => assets,
			getEditingOriginal: () => undefined,
			addMediaAsset: async ({ asset }: { asset: Omit<MediaAsset, "id"> }) => {
				const added = { ...asset, id: "new-" + assets.length };
				assets.push(added);
				return added;
			},
		},
	} as unknown as EditorCore;
	const inserted: string[][] = [];
	const place = (row: MediaAsset[]) => { inserted.push(row.map((asset) => asset.name)); };
	const report = () => {};
	return { editor, scope, assets, inserted, place, report };
}

describe("mobile picker", () => {
	test("retains picker order, reuses known media and inserts once", async () => {
		const run = fixture();
		const files = ["a.png", "existing.png", "b.png", "a.png"].map((name) => makeFile(name));
		const reads: string[] = [];
		const added = await importFiles({
			...run, files, read: async (file) => {
				reads.push(file.name);
				return source(file);
			},
		});
		expect(added).toBe(3);
		expect(reads).toEqual(["a.png", "b.png"]);
		expect(run.inserted).toEqual([["a.png", "existing.png", "b.png"]]);
	});
	test("skips unreadable items without creating an empty edit", async () => {
		const run = fixture();
		expect(await importFiles({ ...run, files: [makeFile("bad.png")], read: async () => undefined })).toBe(0);
		expect(run.inserted).toEqual([]);
	});
	for (const change of ["project", "scene", "token"] as const) {
		test("aborts after a change of " + change + " while decoding", async () => {
			const run = fixture();
			const added = await importFiles({
				...run, files: [makeFile("a.png"), makeFile("b.png")], read: async (file) => {
					if (change === "token") run.scope.token++;
					else run.scope[change] = "other";
					return source(file);
				},
			});
			expect(added).toBeNull();
			expect(run.assets).toHaveLength(1);
			expect(run.inserted).toEqual([]);
		});
	}
});

describe("mobile rendering", () => {
	test("portrait and landscape preserve aspect at even resolutions", () => {
		expect(phoneExportSizes({ width: 1080, height: 1920 })).toEqual([{ width: 720, height: 1280 }, { width: 1080, height: 1920 }]);
		expect(phoneExportSizes({ width: 3840, height: 2160 })).toEqual([{ width: 1280, height: 720 }, { width: 1920, height: 1080 }, { width: 3840, height: 2160 }]);
		expect(phoneExportSizes({ width: 640, height: 480 })).toEqual([{ width: 640, height: 480 }]);
	});
	test("file names and MIME type match the selected encoder", () => {
		const ready = movieFile(new ArrayBuffer(12), "Day/1.webm", "mp4");
		expect(ready.type).toBe("video/mp4");
		expect(ready.name).toBe("Day-1.mp4");
		expect(movieFile(new ArrayBuffer(12), "", "webm").name).toBe("Gaziyav.webm");
	});
	test("mounting the phone shrinks actual registered caches and restores desktop on unmount", () => {
		let used = 12;
		const leave = joinBudget({ name: "video.decoders", used: () => used, shrink: (n) => { used = Math.min(used, n); } });
		const unmount = applyBudgetCeilings(phoneBudget());
		try {
			expect(used).toBe(2);
			for (const name of Object.keys(BUDGETS) as CacheName[]) {
				expect(budgetLimit(name, "pro", "normal")).toBeLessThanOrEqual(BUDGETS[name].base);
			}
			expect(budgetLimit("video.back", "pro", "normal")).toBe(0);
			expect(budgetLimit("thumbnails", "standard", "background")).toBe(8 << 20);
		} finally {
			unmount();
			leave();
		}
		expect(budgetLimit("video.decoders", "pro", "normal")).toBe(8);
	});
});
