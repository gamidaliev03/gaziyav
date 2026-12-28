import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "./wasm-setup";
import type { TProject } from "@/project/types";
import type { ElementRef, TimelineElement, VideoElement, UploadAudioElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let utils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let locks: typeof import("@/timeline/track-lock");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	utils = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	locks = await import("@/timeline/track-lock");
});

const sec = (s: number) => wasm.mediaTimeFromSeconds({ seconds: s });

function fixture({ mode = "single" }: { mode?: "single" | "aligned" } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic", isMain: true });
	const project = {
		metadata: { id: "recover-audio-fixture", name: "Fixture", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.command.isRippleEnabled = false;
	editor.command.linkage = { enabled: true, kinds: ["audio"] };
	editor.media.setAssets({ assets: [{
		id: "same-source", name: "Synthetic video", type: "video", duration: 12, hasAudio: true,
		file: new File(["fixture"], "synthetic.mp4", { type: "video/mp4" }),
	}] });
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const list = () => {
		const t = tracks();
		return [...t.overlay, t.main, ...t.audio].flatMap(track => (track.elements as TimelineElement[]).map(element => ({ trackId: track.id, elementId: element.id, element })));
	};
	const refOf = (id: string): ElementRef => {
		const { trackId, elementId } = list().find(item => item.elementId === id)!;
		return { trackId, elementId };
	};
	const addVideo = (name: string, at: number, main: boolean) => {
		editor.timeline.insertElement({
			element: { ...utils.buildElementFromMedia({ mediaId: "same-source", mediaType: "video", name, duration: sec(4), startTime: sec(at) }), sourceDuration: sec(12), trimStart: sec(1), trimEnd: sec(7) } as never,
			placement: main ? { mode: "explicit", trackId: tracks().main.id } : { mode: "auto", trackType: "video", newTrack: true },
		});
		const item = list().find(ref => ref.element.name === name)!;
		const ref = refOf(item.elementId);
		editor.timeline.toggleSourceAudioSeparation(ref);
		const video = list().find(x => x.elementId === ref.elementId)!.element as VideoElement;
		expect(video.isSourceAudioEnabled).toBe(false);
		const sound = list().find(x => x.element.type === "audio" && x.element.sourceType === "upload" && x.element.detachedFrom === video.id)!;
		expect(sound).toBeDefined();
		return { video: ref, sound: refOf(sound.elementId) };
	};
	const A = addVideo("A", 0, true);
	const B = mode === "single" ? null : addVideo("B", 0, false);
	const before = () => JSON.parse(JSON.stringify(tracks()));
	return { editor, A, B, tracks, before, list, close: () => core.EditorCore.reset() };
}

const soundItems = (f: ReturnType<typeof fixture>) => f.list().filter(x => x.element.type === "audio" && x.element.sourceType === "upload");
const pictureOf = (f: ReturnType<typeof fixture>, ref: ElementRef) => f.list().find(x => x.elementId === ref.elementId)!.element as VideoElement;

test.each([false,true])("Recover one of two explicitly aligned detached layers never retags its sound to the other (%s overlay chosen)", (overlay) => {
	const f = fixture({ mode: "aligned" });
	try {
		const chosen = overlay ? f.B! : f.A, other = overlay ? f.A : f.B!;
		const otherSound = f.list().find(x=>x.elementId===other.sound.elementId)!.element;
		const otherVideo = pictureOf(f,other.video);
		const before=f.before(), depth=f.editor.command.depth();
		f.editor.timeline.toggleSourceAudioSeparation(chosen.video);
		expect(pictureOf(f,chosen.video).isSourceAudioEnabled).toBe(true);
		expect(pictureOf(f,other.video)).toEqual(otherVideo);
		expect(soundItems(f).map(x=>x.elementId)).toEqual([other.sound.elementId]);
		expect(f.list().find(x=>x.elementId===other.sound.elementId)!.element).toEqual(otherSound);
		expect(f.editor.command.depth()).toBe(depth+1);
		const after=f.before();
		f.editor.command.undo(); expect(f.before()).toEqual(before);
		f.editor.command.redo(); expect(f.before()).toEqual(after);
	} finally { f.close(); }
});

test("Recover with an aligned locked other layer preserves that locked layer and restores exactly one source",()=>{
	const f=fixture({mode:"aligned"});
	try {
		locks.toggleTrackLock(f.editor, f.B!.sound.trackId);
		const locked=f.tracks().audio.find(t=>t.id===f.B!.sound.trackId);
		expect(locked?.locked).toBe(true);
		f.editor.timeline.toggleSourceAudioSeparation(f.A.video);
		expect(pictureOf(f,f.A.video).isSourceAudioEnabled).toBe(true);
		expect(soundItems(f).map(x=>x.elementId)).toEqual([f.B!.sound.elementId]);
		expect(f.tracks().audio.find(t=>t.id===f.B!.sound.trackId)).toEqual(locked);
	} finally {f.close()}
});

test("Recover on a legacy split left half transfers stale right owner and leaves right sound for its video",()=>{
	const f=fixture();
	try {
		f.editor.timeline.splitElements({ elements:[f.A.video], splitTime:sec(2) });
		const pics=f.list().filter(x=>x.element.type==="video").sort((a,b)=>a.element.startTime-b.element.startTime);
		const sounds=soundItems(f).sort((a,b)=>a.element.startTime-b.element.startTime);
		expect(pics).toHaveLength(2); expect(sounds).toHaveLength(2);
		const left=pics[0],right=pics[1];
		const oldRight=sounds[1].element as UploadAudioElement;
		// Simulate an older saved split where the right piece still names the left owner.
		const t=f.tracks();
		f.editor.timeline.updateTracks({...t,audio:t.audio.map(track=>({...track,elements:track.elements.map(e=>e.id===oldRight.id?{...e,detachedFrom:left.elementId}:e)}))});
		f.editor.timeline.toggleSourceAudioSeparation({trackId:left.trackId,elementId:left.elementId});
		expect(pictureOf(f,left).isSourceAudioEnabled).toBe(true);
		expect(pictureOf(f,right).isSourceAudioEnabled).toBe(false);
		expect(soundItems(f).map(x=>x.elementId)).toEqual([oldRight.id]);
		expect(soundItems(f)[0].element).toEqual({...oldRight,detachedFrom:right.elementId});
	} finally {f.close()}
});

test("Recover an old unnamed detached piece uses the legacy nearest fallback",()=>{
	const f=fixture();
	try {
		const t=f.tracks();
		f.editor.timeline.updateTracks({...t,audio:t.audio.map(track=>({...track,elements:track.elements.map(e=>e.id===f.A.sound.elementId?{...e,detachedFrom:undefined}:e)}))});
		f.editor.timeline.toggleSourceAudioSeparation(f.A.video);
		expect(pictureOf(f,f.A.video).isSourceAudioEnabled).toBe(true);
		expect(soundItems(f)).toHaveLength(0);
	} finally {f.close()}
});


test("Recover still removes an explicitly owned moved sound overlapping another aligned layer",()=>{
	const f=fixture({mode:"aligned"});
	try {
		const sound=f.list().find(x=>x.elementId===f.A.sound.elementId)!.element as UploadAudioElement;
		const other=f.list().find(x=>x.elementId===f.B!.sound.elementId)!.element;
		f.editor.timeline.moveElements({moves:[{sourceTrackId:f.A.sound.trackId,targetTrackId:f.A.sound.trackId,elementId:sound.id,newStartTime:sec(0.5)}]});
		const moved=f.list().find(x=>x.elementId===sound.id)!.element as UploadAudioElement;
		expect(moved.startTime).toBe(sec(0.5)); expect(moved.detachedFrom).toBe(f.A.video.elementId);
		f.editor.timeline.toggleSourceAudioSeparation(f.A.video);
		expect(pictureOf(f,f.A.video).isSourceAudioEnabled).toBe(true);
		expect(soundItems(f).map(x=>x.element)).toEqual([other]);
	} finally {f.close()}
});
