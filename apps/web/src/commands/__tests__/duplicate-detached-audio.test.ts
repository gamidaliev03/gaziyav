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

function fixture({ mode = "single", obstacle = false, lockedSound = false, magnet = false }: {
	mode?: "single" | "sequence" | "aligned";
	obstacle?: boolean;
	lockedSound?: boolean;
	magnet?: boolean;
} = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Synthetic", isMain: true });
	const project = {
		metadata: { id: "duplicate-audio-fixture", name: "Fixture", createdAt: new Date(0), updatedAt: new Date(0) },
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		version: 31, timelineModel: 1, scenes: [scene], currentSceneId: scene.id,
	} as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.command.isRippleEnabled = magnet;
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
	const B = mode === "single" ? null : addVideo("B", mode === "sequence" ? 4 : 0, mode === "sequence");
	if (obstacle) {
		editor.timeline.insertElement({
			element: utils.buildElementFromMedia({ mediaId: "blocker", mediaType: "audio", name: "Unrelated voice", duration: sec(4), startTime: sec(4) }),
			placement: { mode: "explicit", trackId: A.sound.trackId },
		});
	}
	if (lockedSound) locks.toggleTrackLock(editor, A.sound.trackId);
	const before = () => JSON.parse(JSON.stringify(tracks()));
	const ids = new Set(list().map(item => item.elementId));
	const copies = () => list().filter(item => !ids.has(item.elementId));
	return { editor, A, B, tracks, before, list, copies, close: () => core.EditorCore.reset() };
}

function assertPair(f: ReturnType<typeof fixture>, video: VideoElement, audio: UploadAudioElement, original: { video: ElementRef; sound: ElementRef }) {
	const beforeVideo = f.list().find(item => item.elementId === original.video.elementId)?.element as VideoElement;
	const beforeSound = f.list().find(item => item.elementId === original.sound.elementId)?.element as UploadAudioElement;
	expect(video.isSourceAudioEnabled).toBe(false);
	expect(audio.detachedFrom).toBe(video.id);
	expect(audio.startTime).toBe(video.startTime);
	expect(audio.duration).toBe(video.duration);
	expect(audio.trimStart).toBe(video.trimStart);
	expect(audio.trimEnd).toBe(video.trimEnd);
	expect(audio.mediaId).toBe(beforeSound.mediaId);
	expect(audio.id).not.toBe(beforeSound.id);
	expect(video.id).not.toBe(beforeVideo.id);
	expect(beforeSound.detachedFrom).toBe(beforeVideo.id);
	expect(beforeSound.startTime).toBe(beforeVideo.startTime);
}

test.each([
	{ manual: false, obstacle: false, lockedSound: false },
	{ manual: true, obstacle: false, lockedSound: false },
	{ manual: true, obstacle: true, lockedSound: false },
	{ manual: false, obstacle: false, lockedSound: true },
])("Duplicate of one detached picture is audible and has a fresh exact owner (%j)", ({ manual, obstacle, lockedSound }) => {
	const f = fixture({ obstacle, lockedSound });
	try {
		const { editor, A } = f;
		editor.selection.setSelectedElements({ elements: manual ? [A.sound, A.video] : [A.video] });
		expect(editor.clipboard.copy()).toBe(true);
		const entry = editor.clipboard.getEntry();
		expect(entry?.type === "elements" && entry.items.length).toBe(2); // actual Copy behaviour, even only picture selected
		const before = f.before(), depth = editor.command.depth();
		const refs = editor.timeline.duplicateElements({ elements: editor.selection.getSelectedElements() });
		const all = f.copies();
		expect(all).toHaveLength(2);
		expect(refs).toHaveLength(2);
		const video = all.find(e => e.element.type === "video")!.element as VideoElement;
		const audioItem = all.find(e => e.element.type === "audio")!;
		expect(audioItem.element.startTime).toBe(video.startTime);
		assertPair(f, video, audioItem.element as UploadAudioElement, A);
		expect(editor.timeline.getTrackById({ trackId: audioItem.trackId })?.locked).not.toBe(true);
		if (lockedSound) expect(f.tracks().audio.find(t => t.id === A.sound.trackId)).toEqual(before.audio.find((t: {id:string}) => t.id === A.sound.trackId));
		if (obstacle) {
			const old = before.audio.flatMap((t: {elements:TimelineElement[]})=>t.elements).find((e:TimelineElement)=>e.name==="Unrelated voice");
			expect(f.list().find(e=>e.element.name==="Unrelated voice")?.element).toEqual(old);
		}
		expect(editor.command.depth()).toBe(depth+1);
		const after = f.before();
		editor.command.undo(); expect(f.before()).toEqual(before);
		editor.command.redo(); expect(f.before()).toEqual(after);
	} finally { f.close(); }
});

test.each([false,true])("two sequential detached pairs remain individually aligned after Duplicate (%s magnet)", (magnet) => {
	const f = fixture({ mode: "sequence", magnet });
	try {
		const { editor, A, B } = f;
		editor.selection.setSelectedElements({ elements: [A.video, B!.sound, B!.video] });
		expect(editor.clipboard.copy()).toBe(true);
		const entry = editor.clipboard.getEntry();
		expect(entry?.type === "elements" && entry.items.length).toBe(4);
		const before = f.before(), depth = editor.command.depth();
		const refs = editor.timeline.duplicateElements({ elements: editor.selection.getSelectedElements() });
		expect(f.copies()).toHaveLength(4);
		expect(refs.every(ref => f.copies().some(copy => copy.trackId === ref.trackId && copy.elementId === ref.elementId))).toBe(true);
		for (const pair of [A,B!]) {
			const originalVideo = f.list().find(e=>e.elementId===pair.video.elementId)!.element;
			const copy = f.copies().find(e=>e.element.type==="video" && e.element.name===originalVideo.name+" (copy)")!.element as VideoElement;
			const sound = f.copies().find(e=>e.element.type==="audio" && e.element.sourceType==="upload" && e.element.detachedFrom===copy.id)!.element as UploadAudioElement;
			expect(sound).toBeDefined();
			assertPair(f,copy,sound,pair);
		}
		expect(editor.command.depth()).toBe(depth+1);
		const after=f.before();
		editor.command.undo();expect(f.before()).toEqual(before);
		editor.command.redo();expect(f.before()).toEqual(after);
	} finally { f.close(); }
});

test("an aligned other layer using the same media is not copied along with a chosen picture's own sound", () => {
	const f = fixture({ mode: "aligned" });
	try {
		const { editor, A, B } = f;
		const other = f.list().find(x=>x.elementId===B!.sound.elementId)!.element;
		editor.selection.setSelectedElements({ elements: [A.video] });
		expect(editor.clipboard.copy()).toBe(true);
		const entry = editor.clipboard.getEntry();
		expect(entry?.type==="elements" && entry.items.length).toBe(2);
		const before=f.before();
		editor.timeline.duplicateElements({ elements: editor.selection.getSelectedElements() });
		expect(f.copies()).toHaveLength(2);
		const video=f.copies().find(e=>e.element.type==="video")!.element as VideoElement;
		const audio=f.copies().find(e=>e.element.type==="audio")!.element as UploadAudioElement;
		assertPair(f,video,audio,A);
		expect(f.list().find(x=>x.elementId===other.id)!.element).toEqual(other);
		const after=f.before();
		editor.command.undo();expect(f.before()).toEqual(before);
		editor.command.redo();expect(f.before()).toEqual(after);
	} finally { f.close(); }
});


test("Linkage disabled still gives Duplicate the same detached speech pair as Copy", () => {
	const f = fixture();
	try {
		const { editor, A } = f;
		editor.command.linkage = { enabled: false, kinds: [] };
		editor.selection.setSelectedElements({ elements: [A.video] });
		expect(editor.clipboard.copy()).toBe(true);
		expect(editor.clipboard.getEntry()?.type).toBe("elements");
		const before=f.before();
		editor.timeline.duplicateElements({ elements: editor.selection.getSelectedElements() });
		expect(f.copies()).toHaveLength(2);
		const video=f.copies().find(e=>e.element.type==="video")!.element as VideoElement;
		const audio=f.copies().find(e=>e.element.type==="audio")!.element as UploadAudioElement;
		assertPair(f,video,audio,A);
		const after=f.before();
		editor.command.undo();expect(f.before()).toEqual(before);
		editor.command.redo();expect(f.before()).toEqual(after);
	} finally { f.close(); }
});
