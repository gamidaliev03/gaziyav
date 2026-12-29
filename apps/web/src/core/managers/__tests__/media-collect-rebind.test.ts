import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";
import type { MediaAssetData } from "@/services/storage/types";

let core: typeof import("@/core");
let storage: typeof import("@/services/storage/service").storageService;
let scenes: typeof import("@/timeline/scenes");
beforeAll(async () => {
	await installOpenCutWasm();
	[core, scenes] = await Promise.all([import("@/core"), import("@/timeline/scenes")]);
	({ storageService: storage } = await import("@/services/storage/service"));
});
afterEach(() => { mock.restore(); core.EditorCore.reset(); });
const sample = async (filename: string, name: string) => new File([
	await Bun.file(new URL("../../../relink/__tests__/fixtures/" + filename, import.meta.url)).arrayBuffer(),
], name, { type: "video/mp4", lastModified: 1 });
const bytes = async (f: Blob) => new Uint8Array(await f.arrayBuffer());

async function fixture(hidden = false, stall = false) {
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const id = crypto.randomUUID(), mediaId = "camera";
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata: { id, name: "Collect", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 5, denominator: 1 }, canvasSize: { width: 96, height: 64 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	const source = await sample("camera-red.mp4", "Camera.mp4");
	const proxy = await sample("relinked-green.mp4", "Proxy.mp4");
	const expected = await bytes(source);
	let available = true;
	const buffer = source.arrayBuffer.bind(source), slice = source.slice.bind(source);
	Object.defineProperty(source, "arrayBuffer", { value: () => available ? buffer() : Promise.reject(Error("synthetic detached volume")) });
	Object.defineProperty(source, "slice", { value: (...args: Parameters<File["slice"]>) => {
		if (!available) throw Error("synthetic detached volume");
		return slice(...args);
	} });
	const asset: MediaAsset = { id: mediaId, name: hidden ? proxy.name : source.name, type: "video", file: hidden ? proxy : source, url: URL.createObjectURL(hidden ? proxy : source) };
	const selected = hidden ? editor.media.rememberEditingOriginal({ of: asset, file: source }) : asset;
	selected.inPlace = true;
	selected.source = {path: "/fixtures/external/Camera.mp4",size: source.size,lastModified: source.lastModified,dev:1,ino:2};
	if (hidden) asset.editingOriginalId = selected.id;
	const files = new Map<string, File>(hidden ? [[mediaId, proxy]] : []);
	const metadata = new Map<string, MediaAssetData>([[selected.id, {
		id: selected.id, name: selected.name, type: selected.type, size: selected.file.size, lastModified: selected.file.lastModified, source: selected.source, inPlace: true, editingOriginalOf: selected.editingOriginalOf,
	}]]);
	const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
	spyOn(storage as unknown as {getProjectMediaAdapters:()=>unknown}, "getProjectMediaAdapters").mockReturnValue({
		mediaAssetsAdapter: {
			get: async (key:string)=>files.get(key)??null,
			set: async ({key,value}:{key:string;value:File})=>{
				const independent = new File([await value.arrayBuffer()], value.name, {type:value.type,lastModified:value.lastModified});
				entered.resolve();
				if (stall) await release.promise;
				files.set(key,independent);
			},
			remove: async (key:string)=>{files.delete(key);},
			removeLeftovers:async()=>0,
		},
		mediaMetadataAdapter: {
			list:async()=>[...metadata.keys()],
			get: async (key:string)=>metadata.get(key)??null,
			set: async ({key,value}:{key:string;value:MediaAssetData})=>{metadata.set(key,value);},
			remove: async (key:string)=>{metadata.delete(key);},
		},
	});
	spyOn(storage as unknown as {copyToDisk:()=>void}, "copyToDisk").mockImplementation(()=>{});
	editor.project.setActiveProject({project});
	editor.scenes.initializeScenes({scenes:project.scenes,currentSceneId:scene.id});
	editor.media.setAssets({assets:[asset]});
	// setActiveProject defines a new session; ensure the hidden mapping belongs to it.
	if(hidden) {
		const original=editor.media.getEditingOriginal(mediaId);
		if(!original) throw Error("fixture lost hidden original");
	}
	return {editor,project,id,mediaId,source,proxy,asset,selected,files,metadata,expected,entered,release,detach:()=>{available=false;}};
}

test("Collect reconnects the visible clip to independently stored bytes before its external source disappears", async()=>{
	const f=await fixture();
	const result=await f.editor.media.collectIntoProject({projectId:f.id});
	expect(result).toEqual({collected:1,failed:[]});
	expect(f.metadata.get(f.mediaId)?.inPlace).toBeUndefined();
	f.detach();
	await expect(f.source.arrayBuffer()).rejects.toThrow("detached");
	const live=f.editor.media.getAssets()[0];
	expect(live.file).toBe(f.files.get(f.mediaId)!);
	expect(await bytes(live.file)).toEqual(f.expected);
	expect(await bytes(await(await fetch(live.url!)).blob())).toEqual(f.expected);
});

test("Collect reconnects the hidden camera original, so immediate export does not silently fall back to its proxy", async()=>{
	const f=await fixture(true);
	expect(await f.editor.media.collectIntoProject({projectId:f.id})).toEqual({collected:1,failed:[]});
	f.detach();
	expect(f.editor.media.getEditingOriginal(f.mediaId)?.file).toBe(f.files.get(f.selected.id));
	// Bun has no WebCodecs VideoDecoder; check the actual selected File
	// through a controlled decoder capability. Chromium verifies decoding.
	const decoder = await import("@/media/mediabunny");
	spyOn(decoder, "canDecodeVideoFile").mockImplementation(async file => { await file.arrayBuffer(); return true; });
	const [exported]=await f.editor.media.withExportOriginals(f.editor.media.getAssets());
	expect(await bytes(exported.file)).toEqual(f.expected);
});

test("Collect keeps a concurrent same-source tile clone and later Undo snapshot on the durable File", async()=>{
	const f=await fixture(false,true);
	const pending=f.editor.media.collectIntoProject({projectId:f.id});
	try {
		await f.entered.promise;
		const undo={...f.asset};
		const renamed={...f.asset,name:"Renamed.mp4"};
		f.editor.media.setAssets({assets:[renamed]});
		f.release.resolve();
		expect(await pending).toEqual({collected:1,failed:[]});
		f.detach();
		expect(f.editor.media.getAssets()[0].name).toBe("Renamed.mp4");
		expect(await bytes(f.editor.media.getAssets()[0].file)).toEqual(f.expected);
		f.editor.media.setAssets({assets:[undo]});
		expect(undo.inPlace).toBeUndefined();
		expect(await bytes(undo.file)).toEqual(f.expected);
		expect(await bytes(await(await fetch(undo.url!)).blob())).toEqual(f.expected);
	} finally { f.release.resolve(); await pending.catch(()=>{}); }
});

test("deleting during Collect keeps the tile absent; Undo reconnects its durable source", async()=>{
	const f=await fixture(false,true);
	const pending=f.editor.media.collectIntoProject({projectId:f.id});
	try {
		await f.entered.promise;
		f.editor.media.removeMediaAsset({projectId:f.id,id:f.mediaId});
		expect(f.editor.media.getAssets()).toHaveLength(0);
		f.release.resolve();
		expect(await pending).toEqual({collected:1,failed:[]});
		f.detach();
		expect(f.editor.media.getAssets()).toHaveLength(0);
		f.editor.command.undo();
		expect(f.editor.media.getAssets()).toHaveLength(1);
		expect(await bytes(f.editor.media.getAssets()[0].file)).toEqual(f.expected);
	} finally { f.release.resolve(); await pending.catch(()=>{}); }
});

test("a late collection does not mutate another project's same-id clip", async()=>{
	const f=await fixture(false,true);
	const pending=f.editor.media.collectIntoProject({projectId:f.id});
	try {
		await f.entered.promise;
		f.editor.project.closeProject();
		f.editor.project.setActiveProject({project:{...f.project,metadata:{...f.project.metadata,id:"other"}}});
		const other={...f.asset,file:f.proxy,url:URL.createObjectURL(f.proxy)};
		f.editor.media.setAssets({assets:[other]});
		f.release.resolve();
		expect(await pending).toEqual({collected:1,failed:[]});
		expect(f.editor.media.getAssets()).toEqual([other]);
		expect(other.file).toBe(f.proxy);
		expect(f.metadata.get(f.mediaId)?.inPlace).toBeUndefined();
	} finally { f.release.resolve(); await pending.catch(()=>{}); }
});

test("reopening the same project while Collect is writing rebinds its exact tracked File when committed", async()=>{
	const f=await fixture(false,true);
	const pending=f.editor.media.collectIntoProject({projectId:f.id});
	try {
		await f.entered.promise;
		f.editor.project.closeProject();
		f.editor.project.setActiveProject({project:f.project});
		f.editor.scenes.initializeScenes({scenes:f.project.scenes,currentSceneId:f.project.currentSceneId});
		await f.editor.media.loadProjectMedia({projectId:f.id,opening:true});
		expect(f.editor.media.getAssets()[0].file).toBe(f.source);
		f.release.resolve();
		expect(await pending).toEqual({collected:1,failed:[]});
		f.detach();
		expect(f.editor.media.getAssets()[0].file).toBe(f.files.get(f.mediaId)!);
		expect(await bytes(f.editor.media.getAssets()[0].file)).toEqual(f.expected);
	} finally { f.release.resolve(); await pending.catch(()=>{}); }
});
