// The probe (codec, colour, timecode, tracks) is what the engine plan reads: without it the project opens
// without it — the editing copy cannot resume, the relink by timecode finds nothing, the colour tags are gone.
import { afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import * as damage from "@/relink/damaged";

// These tests exercise storage metadata, not media parsing. Stub only the
// header decoder for the deliberately tiny fixtures; retain real damage-state
// exports and restore the stub before any unrelated relink test runs.
let decoder: ReturnType<typeof spyOn>;
beforeEach(() => { decoder = spyOn(damage, "storedFileDamaged").mockResolvedValue(false); });
afterEach(() => { decoder.mockRestore(); });


let S: typeof import("@/services/storage/service");
beforeAll(async () => {
	await installOpenCutWasm();
	S = await import("@/services/storage/service");
});

test("the probe of a media file is kept when the project is saved and comes back on reopen", async () => {
	const service = new S.StorageService();
	const file = new File([new Uint8Array([1, 2, 3])], "clip.mp4", { type: "video/mp4" });
	let saved: Record<string, unknown> | null = null;
	(service as unknown as { copyToDisk: () => void }).copyToDisk = () => {};
	(service as unknown as { getProjectMediaAdapters: () => unknown }).getProjectMediaAdapters = () => ({
		mediaAssetsAdapter: {
			set: async () => {},
			remove: async () => {},
			get: async () => file,
		},
		mediaMetadataAdapter: {
			set: async ({ value }: { value: Record<string, unknown> }) => {
				saved = value;
			},
			get: async () => saved,
			remove: async () => {},
		},
	});
	const probe = { fieldOrder: "progressive", opAtom: false, timecodeStart: "01:02:03:04" };
	await service.saveMediaAsset({
		projectId: "p",
		mediaAsset: {
			id: "m1",
			name: "clip.mp4",
			type: "video",
			file,
			size: file.size,
			lastModified: file.lastModified,
			probe,
		} as never,
	});
	// read through a call: `saved` is written inside the adapter callback, so narrowing sees only `null` here
	const readSaved = (): Record<string, unknown> | null => saved;
	expect(readSaved()?.probe).toMatchObject(probe);
	const loaded = await service.loadMediaAsset({ projectId: "p", id: "m1" });
	expect(loaded?.probe).toMatchObject(probe);
});
