import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import type { TProject } from "@/project/types";

let core: typeof import("@/core");
let utils: typeof import("@/timeline/element-utils");
let scenes: typeof import("@/timeline/scenes");
let wasm: typeof import("@/wasm");
let action: typeof import("@/actions/cut-selection");
let locks: typeof import("@/timeline/track-lock");
beforeAll(async()=>{
	await installOpenCutWasm();
	core=await import("@/core"); utils=await import("@/timeline/element-utils"); scenes=await import("@/timeline/scenes"); wasm=await import("@/wasm");
	action=await import("@/actions/cut-selection"); locks=await import("@/timeline/track-lock");
});
const sec=(seconds:number)=>wasm.mediaTimeFromSeconds({seconds});
function fixture(linkage:boolean, lockTitle=false) {
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const scene=scenes.buildDefaultScene({name:"Synthetic",isMain:true});
	editor.project.setActiveProject({project:{metadata:{id:"cut-linked",name:"Fixture",createdAt:new Date(0),updatedAt:new Date(0)},settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000"}},version:31,timelineModel:1,scenes:[scene],currentSceneId:scene.id} as TProject});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});editor.command.isRippleEnabled=false;editor.command.linkage={enabled:linkage,kinds:["overlay","text","audio","sticker","effect"]};
	editor.media.setAssets({assets:["Picture A","Picture B"].map(id=>({id,name:id,type:"video" as const,duration:4,hasAudio:true,file:new File(["fixture"],id+".mp4",{type:"video/mp4"})}))});
	const tracks=()=>editor.scenes.getActiveScene().tracks;
	const items=()=>{const t=tracks();return [t.main,...t.overlay,...t.audio].flatMap(track=>(track.elements as TimelineElement[]).map(element=>({trackId:track.id,elementId:element.id,element})));};
	const ref=(name:string):ElementRef=>{const x=items().find(x=>x.element.name===name)!;return {trackId:x.trackId,elementId:x.elementId}};
	for (const [name,at] of [["Picture A",0],["Picture B",4]] as const) editor.timeline.insertElement({element:utils.buildElementFromMedia({mediaId:name,mediaType:"video",name,duration:sec(4),startTime:sec(at)}),placement:{mode:"explicit",trackId:tracks().main.id}});
	const A=ref("Picture A");
	editor.timeline.insertElement({element:utils.buildTextElement({raw:{name:"Linked title",duration:sec(1)},startTime:sec(1)}),placement:{mode:"auto",trackType:"text",newTrack:true}});
	const cap=utils.buildTextElement({raw:{name:"Caption 1",duration:sec(1)},startTime:sec(2)});
	editor.timeline.insertElement({element:{...cap,params:{...cap.params,"caption.style":"caption","caption.source":A.elementId}},placement:{mode:"auto",trackType:"text",newTrack:true}});
	if(lockTitle) locks.toggleTrackLock(editor,ref("Linked title").trackId);
	const snapshot=()=>JSON.parse(JSON.stringify(tracks()));
	const names=()=>items().map(x=>x.element.name).sort();
	const clipboardNames=()=>{const e=editor.clipboard.getEntry();return e?.type==="elements"?e.items.map(x=>x.element.name).sort():[]};
	return {editor,A,items,ref,names,clipboardNames,snapshot,close:()=>core.EditorCore.reset()};
}

test.each([{linkage:true,lockTitle:false},{linkage:false,lockTitle:false},{linkage:true,lockTitle:true}])("Cut moves all actually deleted linked text, but never a retained/locked title (%j)",({linkage,lockTitle})=>{
	const f=fixture(linkage,lockTitle);
	try {
		const {editor,A}=f;
		editor.selection.setSelectedElements({elements:[A]});
		expect(editor.clipboard.copy()).toBe(true);expect(f.clipboardNames()).toEqual(["Picture A"]); // ordinary Copy unchanged
		const before=f.snapshot(), depth=editor.command.depth();
		expect(action.cutSelectedClips(editor)).toBe(true);
		const retained=["Picture B",...(!linkage||lockTitle?["Linked title"]:[])].sort();
		expect(f.names()).toEqual(retained);
		const wanted=["Picture A","Caption 1",...(linkage&&!lockTitle?["Linked title"]:[])].sort();
		expect(f.clipboardNames()).toEqual(wanted);
		expect(editor.command.depth()).toBe(depth+1);
		const cut=f.snapshot();
		expect(editor.clipboard.paste({time:sec(8),mode:"insert"})).toBe(true);
		expect(f.names()).toEqual([...retained,...wanted].sort());
		const restored=f.items().find(x=>x.element.name==="Picture A")!.element;
		const caption=f.items().find(x=>x.element.name==="Caption 1")!.element;
		expect(caption.startTime-restored.startTime).toBe(sec(2));
		expect(caption.params["caption.source"]).toBe(restored.id);
		if(linkage&&!lockTitle) expect(f.items().find(x=>x.element.name==="Linked title")!.element.startTime-restored.startTime).toBe(sec(1));
		expect(editor.command.depth()).toBe(depth+2);
		editor.command.undo();expect(f.snapshot()).toEqual(cut);
		editor.command.undo();expect(f.snapshot()).toEqual(before);
		editor.command.redo();expect(f.snapshot()).toEqual(cut);
	} finally {f.close()}
});

test("Rejected Cut on locked selected track preserves previous clipboard, project and history",()=>{
	const f=fixture(true);
	try {
		const {editor,A}=f;
		editor.selection.setSelectedElements({elements:[f.ref("Picture B")]});
		expect(editor.clipboard.copy()).toBe(true); const original=editor.clipboard.getEntry(), revision=editor.clipboard.getRevision();
		locks.toggleTrackLock(editor,A.trackId);
		editor.selection.setSelectedElements({elements:[A]}); // stale programmatic selection: real lock guard still rejects the edit
		const before=f.snapshot(),d=editor.command.depth();
		expect(action.cutSelectedClips(editor)).toBe(false);
		expect(f.snapshot()).toEqual(before);expect(editor.command.depth()).toBe(d);
		expect(editor.clipboard.getEntry()).toBe(original);expect(editor.clipboard.getRevision()).toBe(revision);
	} finally {f.close()}
});


test("Paste Over remaps copied caption source only on the new caption, preserving source caption",()=>{
	const f=fixture(true);
	try {
		const {editor,A}=f; const originalCaption=f.items().find(x=>x.element.name==="Caption 1")!.element;
		editor.selection.setSelectedElements({elements:[A,f.ref("Caption 1")]});
		expect(editor.clipboard.copy()).toBe(true);
		expect(editor.clipboard.paste({time:sec(8),mode:"over"})).toBe(true);
		const copies=f.items().filter(x=>x.element.name==="Picture A" && x.elementId!==A.elementId);
		const captionCopies=f.items().filter(x=>x.element.name==="Caption 1" && x.elementId!==originalCaption.id);
		expect(copies).toHaveLength(1);expect(captionCopies).toHaveLength(1);
		expect(captionCopies[0].element.params["caption.source"]).toBe(copies[0].elementId);
		expect(f.items().find(x=>x.elementId===originalCaption.id)?.element).toEqual(originalCaption);
	} finally {f.close()}
});


test("Copy/Paste of one caption without its source leaves the existing source reference alone",()=>{
	const f=fixture(false);
	try {
		const {editor,A}=f;const original=f.ref("Caption 1");
		editor.selection.setSelectedElements({elements:[original]});
		expect(editor.clipboard.copy()).toBe(true);
		expect(editor.clipboard.paste({time:sec(8),mode:"insert"})).toBe(true);
		const newCaption=f.items().find(x=>x.element.name==="Caption 1" && x.elementId!==original.elementId);
		expect(newCaption?.element.params["caption.source"]).toBe(A.elementId);
	} finally {f.close()}
});

test.each([{linkage:true,locked:false},{linkage:false,locked:false},{linkage:true,locked:true}])("Cut preserves source audio in the destination without modifying a locked detached track (%j)", ({linkage,locked})=>{
	const f=fixture(linkage);
	try {
		const {editor,A}=f;
		editor.timeline.toggleSourceAudioSeparation(A);
		const sound=f.items().find(x=>x.element.type==="audio" && x.element.sourceType==="upload" && x.element.detachedFrom===A.elementId)!;
		expect(sound).toBeDefined();
		if(locked) locks.toggleTrackLock(editor,sound.trackId);
		const before=f.snapshot(),depth=editor.command.depth();
		editor.selection.setSelectedElements({elements:[A]});
		expect(action.cutSelectedClips(editor)).toBe(true);
		const current=f.items().find(x=>x.elementId===sound.elementId);
		if(locked||!linkage) expect(current?.element).toEqual(sound.element); else expect(current).toBeUndefined();
		const entry=editor.clipboard.getEntry();
		expect(entry?.type==="elements" && entry.items.filter(i=>i.element.type==="audio")).toHaveLength(1);
		const cut=f.snapshot();
		expect(editor.clipboard.paste({time:sec(8),mode:"insert"})).toBe(true);
		const copy=f.items().find(x=>x.element.type==="video"&&x.element.name==="Picture A")!;
		const copiedSound=f.items().find(x=>x.element.type==="audio"&&x.elementId!==sound.elementId)!;
		expect(copiedSound?.element.type).toBe("audio");
		if (copiedSound?.element.type==="audio" && copiedSound.element.sourceType==="upload") expect(copiedSound.element.detachedFrom).toBe(copy.elementId);
		expect(copiedSound.element.startTime).toBe(copy.element.startTime);
		if(locked) expect(f.snapshot().audio.find((t:{id:string})=>t.id===sound.trackId)).toEqual(before.audio.find((t:{id:string})=>t.id===sound.trackId));
		expect(editor.command.depth()).toBe(depth+2);
		editor.command.undo();expect(f.snapshot()).toEqual(cut);
		editor.command.undo();expect(f.snapshot()).toEqual(before);
	} finally {f.close()}
});

test("Cut cannot remove the owning clip and its linked elements while mask points are active", async () => {
	const f = fixture(true);
	try {
		const { editor, A } = f;
		editor.selection.setSelectedElements({ elements: [f.ref("Picture B")] });
		expect(editor.clipboard.copy()).toBe(true);
		const previous = editor.clipboard.getEntry(), revision = editor.clipboard.getRevision(), marker = editor.clipboard.getMarker();
		const { freeformMaskDefinition } = await import("@/masks/freeform/definition");
		const defaults = freeformMaskDefinition.buildDefault({} as never);
		const path = ["a", "b", "c", "d"].map((id, i) => ({ id, x: i % 2 ? .2 : -.2, y: i < 2 ? -.2 : .2, inX: 0, inY: 0, outX: 0, outY: 0 }));
		const mask = { ...defaults, id: "synthetic-mask", params: { ...defaults.params, path, closed: true } };
		editor.timeline.updateElements({ updates: [{ ...A, patch: { masks: [mask] } as never }] });
		editor.selection.setSelectedElements({ elements: [A] });
		editor.selection.setSelectedMaskPoints({ selection: { ...A, maskId: mask.id, pointIds: ["b"] } });
		expect(editor.selection.getActiveSelectionKind()).toBe("mask-points");
		const before = f.snapshot(), depth = editor.command.depth(), selected = editor.selection.getSnapshot();
		expect(action.cutSelectedClips(editor)).toBe(false);
		expect(f.snapshot()).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.selection.getSnapshot()).toEqual(selected);
		expect(editor.clipboard.getEntry()).toBe(previous);
		expect(editor.clipboard.getRevision()).toBe(revision);
		expect(editor.clipboard.getMarker()).toBe(marker);
		// A body selection intentionally selects the entire clip, and ordinary Cut still works.
		editor.selection.setSelectedElements({ elements: [A] });
		expect(action.cutSelectedClips(editor)).toBe(true);
		expect(f.items().some(i => i.elementId === A.elementId)).toBe(false);
		editor.command.undo();
		expect(f.snapshot()).toEqual(before);
	} finally { f.close(); }
});

test("the shared Cut precondition refuses unsupported mask-point clipboard operations", async () => {
	const f = fixture(false);
	try {
		const { editor, A } = f;
		editor.selection.setSelectedElements({ elements: [A] });
		editor.selection.setSelectedMaskPoints({ selection: { ...A, maskId: "synthetic-mask", pointIds: ["b"] } });
		const { whyNot } = await import("@/actions/preconditions");
		expect(whyNot("cut-selected")).toBe("Cut is unavailable for mask points. Use Delete.");
		editor.selection.setSelectedElements({ elements: [A] });
		expect(whyNot("cut-selected")).toBeNull();
	} finally { f.close(); }
});

test("Copy on a selected mask point must not replace the clipboard with its owning clip", async () => {
	const f = fixture(true);
	try {
		const { editor, A } = f;
		editor.selection.setSelectedElements({ elements: [f.ref("Picture B")] });
		expect(editor.clipboard.copy()).toBe(true);
		expect(f.clipboardNames()).toEqual(["Picture B"]);
		const previous = editor.clipboard.getEntry(), revision = editor.clipboard.getRevision(), marker = editor.clipboard.getMarker();
		const { freeformMaskDefinition } = await import("@/masks/freeform/definition");
		const defaults = freeformMaskDefinition.buildDefault({} as never);
		const path = ["a", "b", "c", "d"].map((id, i) => ({ id, x: i % 2 ? .2 : -.2, y: i < 2 ? -.2 : .2, inX: 0, inY: 0, outX: 0, outY: 0 }));
		const mask = { ...defaults, id: "synthetic-copy-mask", params: { ...defaults.params, path, closed: true } };
		editor.timeline.updateElements({ updates: [{ ...A, patch: { masks: [mask] } as never }] });
		editor.selection.setSelectedElements({ elements: [A] });
		editor.selection.setSelectedMaskPoints({ selection: { ...A, maskId: mask.id, pointIds: ["b"] } });
		expect(editor.selection.getActiveSelectionKind()).toBe("mask-points");
		const before = f.snapshot(), depth = editor.command.depth(), selected = editor.selection.getSnapshot();
		// Generic Copy used to succeed and replace Picture B with all of Picture A.
		expect(editor.clipboard.copy()).toBe(false);
		expect(editor.clipboard.prepareCopy()).toBeNull();
		expect(editor.clipboard.getEntry()).toBe(previous);
		expect(editor.clipboard.getRevision()).toBe(revision);
		expect(editor.clipboard.getMarker()).toBe(marker);
		expect(f.clipboardNames()).toEqual(["Picture B"]);
		expect(f.snapshot()).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.selection.getSnapshot()).toEqual(selected);
		const { whyNot } = await import("@/actions/preconditions");
		expect(whyNot("copy-selected")).toBe("Copy is unavailable for mask points.");
		// Explicitly choosing the clip body restores ordinary clip copying.
		editor.selection.setSelectedElements({ elements: [A] });
		expect(whyNot("copy-selected")).toBeNull();
		expect(editor.clipboard.copy()).toBe(true);
		expect(f.clipboardNames()).toEqual(["Picture A"]);
		expect(editor.clipboard.getRevision()).toBe(revision + 1);
		expect(editor.command.depth()).toBe(depth);
	} finally { f.close(); }
});

async function maskPasteFixture() {
	const f = fixture(false);
	const { editor, A } = f;
	const { freeformMaskDefinition } = await import("@/masks/freeform/definition");
	const defaults = freeformMaskDefinition.buildDefault({} as never);
	const path = ["a", "b", "c", "d"].map((id, i) => ({ id, x: i % 2 ? .2 : -.2, y: i < 2 ? -.2 : .2, inX: 0, inY: 0, outX: 0, outY: 0 }));
	const mask = { ...defaults, id: "synthetic-paste-mask", params: { ...defaults.params, path, closed: true } };
	editor.timeline.updateElements({ updates: [{ ...A, patch: { masks: [mask] } as never }] });
	editor.selection.setSelectedElements({ elements: [f.ref("Picture B")] });
	expect(editor.clipboard.copy()).toBe(true);
	const clipboard = () => ({ entry: editor.clipboard.getEntry(), revision: editor.clipboard.getRevision(), marker: editor.clipboard.getMarker() });
	const oldClipboard = clipboard();
	const chooseBody = () => editor.selection.setSelectedElements({ elements: [A] });
	const choosePoint = () => {
		editor.selection.setSelectedMaskPoints({ selection: { ...A, maskId: mask.id, pointIds: ["b"] } });
		expect(editor.selection.getActiveSelectionKind()).toBe("mask-points");
	};
	chooseBody();
	return { ...f, clipboard, oldClipboard, chooseBody, choosePoint };
}

test.each(["insert", "over", "replace-range"] as const)("implicit Timeline %s must not use the previous clip clipboard while a mask point is picked", async (mode) => {
	const f = await maskPasteFixture();
	const { editor } = f;
	try {
		f.choosePoint();
		// Copy is unsupported; the previous successful B copy intentionally survives.
		expect(editor.clipboard.copy()).toBe(false);
		const before = f.snapshot(), depth = editor.command.depth(), revision = editor.command.getRevision(), picked = editor.selection.getSnapshot();
		const time = mode === "insert" ? sec(8) : sec(0);
		const status = editor.clipboard.pasteWithStatus({ mode, time });
		expect(f.snapshot()).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.command.getRevision()).toBe(revision);
		expect(editor.selection.getSnapshot()).toEqual(picked);
		expect(f.clipboard()).toEqual(f.oldClipboard);
		expect(status).not.toBe("committed");
		// Explicit body selection restores the same normal Timeline operation and Undo.
		f.chooseBody();
		expect(editor.clipboard.pasteWithStatus({ mode, time })).toBe("committed");
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(f.snapshot()).toEqual(before);
	} finally { f.close(); }
});

test("implicit Paste Over preview must not advertise or replace the mask's owning clip", async () => {
	const f = await maskPasteFixture();
	const { editor } = f;
	try {
		f.choosePoint();
		const before = f.snapshot(), depth = editor.command.depth(), selected = editor.selection.getSnapshot();
		const ranges = editor.clipboard.previewOverwrite({ time: sec(0), notifyLocked: true });
		const status = editor.clipboard.commitActiveOverwritePreview();
		expect(f.snapshot()).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.selection.getSnapshot()).toEqual(selected);
		expect(f.clipboard()).toEqual(f.oldClipboard);
		expect(ranges).toEqual([]);
		expect(status).not.toBe("committed");
	} finally { f.close(); }
});

test("a previously previewed implicit overwrite cannot commit after the selection opens a mask-point scope", async () => {
	const f = await maskPasteFixture();
	const { editor } = f;
	try {
		expect(editor.clipboard.previewOverwrite({ time: sec(0) })).toHaveLength(1);
		f.choosePoint(); // same clip/track/scene, but now specific mask selection
		const before = f.snapshot(), depth = editor.command.depth(), selected = editor.selection.getSnapshot();
		const status = editor.clipboard.commitActiveOverwritePreview();
		expect(f.snapshot()).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.selection.getSnapshot()).toEqual(selected);
		expect(f.clipboard()).toEqual(f.oldClipboard);
		expect(status).not.toBe("committed");
	} finally { f.close(); }
});

test("explicit context-lane insertion remains intentional even with a mask point selected", async () => {
	const f = await maskPasteFixture();
	const { editor, A } = f;
	try {
		f.choosePoint();
		const before = f.snapshot(), depth = editor.command.depth();
		expect(editor.clipboard.pasteWithStatus({ mode: "insert", time: sec(8), targetTrackId: A.trackId })).toBe("committed");
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(f.snapshot()).toEqual(before);
	} finally { f.close(); }
});

test("global Paste preconditions follow mask-point scope and release on explicit clip body selection", async () => {
	const f = await maskPasteFixture();
	try {
		const { whyNot } = await import("@/actions/preconditions");
		f.choosePoint();
		expect(whyNot("paste-copied")).toBe("Paste is unavailable for mask points.");
		expect(whyNot("paste-over")).toBe("Paste is unavailable for mask points.");
		f.chooseBody();
		expect(whyNot("paste-copied")).toBeNull();
		expect(whyNot("paste-over")).toBeNull();
	} finally { f.close(); }
});

test("the Inspector's dedicated effect Paste remains available, while implicit Timeline Paste refuses it in point scope", async () => {
	const f = await maskPasteFixture();
	try {
		const { editor, A } = f, B = f.ref("Picture B");
		const effectId = editor.timeline.addClipEffect({ ...B, effectType: "studio.sharpen", params: { amount: .3 } });
		const source = f.items().find(x => x.elementId === B.elementId)!.element;
		expect(editor.clipboard.copyEffect({ element: source, effectId })).toBe(true);
		f.chooseBody();f.choosePoint();
		const before = f.snapshot(), depth = editor.command.depth();
		expect(editor.clipboard.pasteWithStatus({ mode: "insert" })).toBe("rejected");
		expect(f.snapshot()).toEqual(before);
		expect(editor.command.depth()).toBe(depth);
		expect(editor.clipboard.paste()).toBe(true); // dedicated Inspector button, no timeline paste mode
		expect(editor.command.depth()).toBe(depth + 1);
		const target = f.items().find(x => x.elementId === A.elementId)!.element;
		expect("effects" in target ? target.effects : undefined).toHaveLength(1);
		editor.command.undo();
		expect(f.snapshot()).toEqual(before);
	} finally { f.close(); }
});
