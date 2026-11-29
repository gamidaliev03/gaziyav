// Engine plan E6: the clip is shown from the user's file at once, its editing copy is swapped in behind; the original
// behind any copy is kept, and the export renders it only where the page reads it correctly.
import { describe, expect, test } from "bun:test";
import { exportMayRenderOriginal, wantsCopyBehind, withEditingCopy, withExportOriginals } from "@/media/editing-originals";
import type { MediaProbe } from "@/media/probe";
import type { MediaAsset } from "@/media/types";

const file = (name: string) => new File([name], name, { type: "video/mp4" });
const probe = (extra: Partial<MediaProbe> = {}) => ({ fieldOrder: "progressive", opAtom: false, ...extra }) as MediaProbe;

describe("import at once", () => {
	test("the mark of a copy still to be made", () => {
		expect(wantsCopyBehind({ copyBehind: true })).toBe(true);
		expect(wantsCopyBehind({})).toBe(false);
	});

	test("with its copy the asset plays the copy, held in the project; it still describes the user's file", () => {
		const user = file("IMG_1.MOV");
		const asset = {
			id: "a",
			name: "IMG_1.MOV",
			type: "video",
			file: user,
			url: "blob:user",
			width: 3840,
			height: 2160,
			duration: 12.5,
			fps: 30,
			inPlace: true,
			source: { path: "/x/IMG_1.MOV", size: 5, lastModified: 1 },
			probe: probe({ codec: "hevc" }),
			copyBehind: true,
		} as MediaAsset & { copyBehind: boolean };
		const copy = file("IMG_1.mp4");
		const swapped = withEditingCopy(asset, copy, "blob:copy");
		expect(swapped.file).toBe(copy);
		expect(swapped.url).toBe("blob:copy");
		expect(swapped.inPlace).toBeUndefined();
		expect(swapped.source).toBeUndefined();
		expect("copyBehind" in swapped).toBe(false);
		expect([swapped.id, swapped.width, swapped.height, swapped.duration, swapped.fps]).toEqual(["a", 3840, 2160, 12.5, 30]);
		expect(swapped.probe?.codec).toBe("hevc");
		// the asset itself is untouched (the swap in memory happens only once both are stored)
		expect(asset.file).toBe(user);
	});

	test("the export renders a kept original only where the page reads it right", () => {
		expect(exportMayRenderOriginal({ name: "a.mov", probe: probe() })).toBe(true);
		expect(exportMayRenderOriginal({ name: "a.mov", probe: probe({ fieldOrder: "tff" }) })).toBe(false);
		expect(exportMayRenderOriginal({ name: "a.mxf", probe: probe({ opAtom: true }) })).toBe(false);
		// a progressive MXF with its probe: yes (the page decides by decoding it)
		expect(exportMayRenderOriginal({ name: "a.mxf", probe: probe() })).toBe(true);
		// no probe (a project from before): not from the broadcast containers
		expect(exportMayRenderOriginal({ name: "00001.MTS" })).toBe(false);
		expect(exportMayRenderOriginal({ name: "clip.mkv" })).toBe(true);
		expect(exportMayRenderOriginal({ name: "IMG_1.MOV" })).toBe(true);
	});

	test("an interlaced original behind its deinterlaced copy: the export keeps the copy", async () => {
		const copy = { id: "c", name: "00001.mp4", type: "video", file: file("00001.mp4") } as MediaAsset;
		const original = { id: "o", name: "00001.MTS", type: "video", file: file("00001.MTS"), editingOriginalOf: "c", probe: probe({ fieldOrder: "tff" }) } as MediaAsset;
		const out = await withExportOriginals({ assets: [copy], originals: new Map([["c", original]]), canDecode: async () => true });
		expect(out[0].file.name).toBe("00001.mp4");
		const progressive = { ...original, probe: probe() };
		const out2 = await withExportOriginals({ assets: [copy], originals: new Map([["c", progressive]]), canDecode: async () => true });
		expect(out2[0].file.name).toBe("00001.MTS");
	});
});
