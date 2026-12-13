import { describe, expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import { applyBudgetCeilings, BUDGETS, budgetLimit, type CacheName, joinBudget } from "@/platform/memory-budget";
import { importFiles } from "../import-files";
import { phoneBudget } from "../memory-tier";
import { desktopExportSizes, movieFile, phoneExportSizes } from "../share-export";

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

describe("browser export choices", () => {
	const size = (width: number, height: number) => ({ width, height });

	test("9:16 keeps a full 720px short edge, with no duplicate 1080 entry", () => {
		const portrait = size(1080, 1920);
		expect(desktopExportSizes(portrait)).toEqual([portrait, size(720, 1280), size(480, 854)]);
		expect(phoneExportSizes(portrait)).toEqual([size(720, 1280), portrait]);
	});
	test("16:9 starts at source on desktop and at the sharing size on phones", () => {
		const landscape = size(3840, 2160);
		expect(desktopExportSizes(landscape)).toEqual([
			landscape, size(1920, 1080), size(1280, 720), size(854, 480),
		]);
		expect(phoneExportSizes(landscape)).toEqual([size(1280, 720), size(1920, 1080), landscape]);
	});
	test("square projects stay square", () => {
		const square = size(900, 900);
		expect(desktopExportSizes(square)).toEqual([square, size(720, 720), size(480, 480)]);
		expect(phoneExportSizes(square)).toEqual([size(720, 720), square]);
	});
	test("small projects offer only the original frame", () => {
		for (const small of [size(640, 480), size(240, 426)]) {
			expect(desktopExportSizes(small)).toEqual([small]);
			expect(phoneExportSizes(small)).toEqual([small]);
		}
	});
	test("odd source dimensions round down before checking for duplicate presets", () => {
		const odd = size(721, 1281);
		expect(desktopExportSizes(odd)).toEqual([size(720, 1280), size(480, 852)]);
		expect(phoneExportSizes(odd)).toEqual([size(720, 1280)]);
	});
});

describe("mobile rendering", () => {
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
