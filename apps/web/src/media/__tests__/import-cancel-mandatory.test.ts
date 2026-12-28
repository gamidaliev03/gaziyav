import { afterEach, beforeAll, expect, spyOn, mock, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { VideoFileData } from "../mediabunny";
import { toast } from "sonner";

let processing: typeof import("../processing");
let converter: typeof import("../convert");
let reader: typeof import("../mediabunny");
let engine: typeof import("../import-engine");
let proxy: typeof import("../editing-proxy");
let storage: typeof import("@/services/storage/service");
let jobs: typeof import("@/jobs/store");
beforeAll(async () => {
	await installOpenCutWasm();
	processing = await import("../processing");
	converter = await import("../convert");
	reader = await import("../mediabunny");
	engine = await import("../import-engine");
	proxy = await import("../editing-proxy");
	storage = await import("@/services/storage/service");
	jobs = await import("@/jobs/store");
});
afterEach(() => { mock.restore(); jobs.useJobsStore.setState({ jobs: [] }); });

function openCase({ canDecode, name = "Take.mov" }: { canDecode: boolean; name?: string }) {
	const file = new File(["synthetic camera clip"], name, { type: "video/quicktime" });
	const encoded = new File(["converted clip"], "Take.mp4", { type: "video/mp4" });
	const info: VideoFileData = {
		duration: 10, width: 3840, height: 2160, fps: 30, codec: "hevc",
		hasAudio: true, canDecode, hardwareDecode: canDecode ? false : null,
		transparent: false, readableUntil: null, thumbnailUrl: null,
	};
	spyOn(engine, "engineImportOn").mockResolvedValue(false);
	spyOn(storage.storageService, "canStoreFile").mockResolvedValue({ canStore: true, availableBytes: 1024 } as never);
	// The actual proxy policy selects an H.265 4K clip on this path.
	expect(proxy.needsEditingProxy(info)).toBe(true);
	spyOn(reader, "readVideoFile").mockImplementation(async ({ file: input }) => input === file ? info : { ...info, canDecode: true, codec: "avc" as never, width: 640, height: 360, hardwareDecode: true });
	const started = Promise.withResolvers<void>();
	let calls = 0;
	const convert = spyOn(converter, "convertForImport").mockImplementation(async ({ signal }) => {
		calls++;
		if (calls > 1) return encoded; // catches an unexpected second converter after Cancel
		started.resolve();
		const pending = Promise.withResolvers<File>();
		if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
		signal?.addEventListener("abort", () => pending.reject(new DOMException("Cancelled", "AbortError")), { once: true });
		return pending.promise;
	});
	const jobId = jobs.jobCenter.start({ kind: "other", title: file.name, tab: "media" });
	const errors = spyOn(toast, "error").mockImplementation(() => "" as never);
	return { file, jobId, started: started.promise, convert, errors, cancel: () => jobs.useJobsStore.getState().jobs.find(j => j.id === jobId)?.cancel?.() };
}

test("Cancel required conversion of an undecodable 4K video never starts another converter or lands the clip", async () => {
	const f = openCase({ canDecode: false });
	const result = processing.processMediaAssets({ files: [f.file], job: f.jobId });
	await f.started;
	f.cancel();
	const assets = await result;
	try {
		expect(f.convert).toHaveBeenCalledTimes(1);
		expect(assets).toEqual([]);
		expect(f.errors).not.toHaveBeenCalled();
	} finally { for (const asset of assets) if (asset.url) URL.revokeObjectURL(asset.url); }
});

test("Cancel optional editing optimization retains an already decodable user's original", async () => {
	const f = openCase({ canDecode: true });
	const result = processing.processMediaAssets({ files: [f.file], job: f.jobId });
	await f.started;
	f.cancel();
	const assets = await result;
	try {
		expect(f.convert).toHaveBeenCalledTimes(1);
		expect(assets).toHaveLength(1);
		expect(assets[0].file).toBe(f.file);
		expect(assets[0].editingOriginal).toBeUndefined();
		expect(f.errors).not.toHaveBeenCalled();
	} finally { for (const asset of assets) if (asset.url) URL.revokeObjectURL(asset.url); }
});


test("Cancel a forced container conversion skips just that file and still imports the next valid file", async () => {
	const f = openCase({ canDecode: false, name: "Take.mkv" });
	const next = new File(["other valid source"], "Next.mp4", { type: "video/mp4" });
	const result = processing.processMediaAssets({ files: [f.file, next], job: f.jobId });
	await f.started;
	f.cancel();
	const assets = await result;
	try {
		expect(f.convert).toHaveBeenCalledTimes(1);
		expect(assets.map(a=>a.file)).toEqual([next]);
		expect(f.errors).not.toHaveBeenCalled();
	} finally { for (const asset of assets) if (asset.url) URL.revokeObjectURL(asset.url); }
});

test("late successful response from a cancelled required converter does not import its file", async () => {
	const f = openCase({ canDecode: false });
	const entered = Promise.withResolvers<void>(), late = Promise.withResolvers<File>();
	f.convert.mockImplementationOnce(async () => { entered.resolve(); return late.promise; });
	const result = processing.processMediaAssets({ files: [f.file], job: f.jobId });
	await entered.promise;
	f.cancel();
	late.resolve(new File(["late result"], "Take.mp4", { type: "video/mp4" }));
	const assets = await result;
	try {
		expect(f.convert).toHaveBeenCalledTimes(1);
		expect(assets).toEqual([]);
		expect(f.errors).not.toHaveBeenCalled();
	} finally { for (const asset of assets) if (asset.url) URL.revokeObjectURL(asset.url); }
});
