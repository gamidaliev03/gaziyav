import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { EditorCore } from "@/core";
import { buildDefaultScene } from "@/timeline/scenes";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { CropDialog, useCropDialog } from "@/timeline/components/crop-dialog";
import { PasteOverwritePreviewBar } from "@/timeline/components/paste-over-preview";
import { SourcePlayer } from "@/components/editor/panels/assets/source/source-monitor";
import { isSourceShowing, useSourceStore } from "@/components/editor/panels/assets/source/source-store";
import { EditorVersionsDialog } from "@/project/components/editor-versions-dialog";
import { handleDialogEnter } from "@/keyboard/navigation";
import { getActivePasteOverwritePreview } from "@/commands/timeline/clipboard/paste";
import { readCrop } from "@/timeline/crop";
import { setLanguage } from "@/i18n";
import { startDomTranslation, stopDomTranslation } from "@/i18n/dom";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { MediaAsset } from "@/media/types";

// Component integration fixture: real editor/commands/components, isolated browser profile.
// The small Timeline target is a fixture, not the complete application Timeline UI.
const query = new URLSearchParams(location.search);
const view = query.get("view") ?? "crop";
const lang = query.get("lang") === "ru" ? "ru" : "en";
setLanguage(lang);
const sec = (n: number) => mediaTime({ ticks: Math.round(n * TICKS_PER_SECOND) });
const editor = EditorCore.getInstance();
editor.save.stop();
editor.command.clear();
editor.command.isRippleEnabled = false;
const scene = buildDefaultScene({ name: "Keyboard regression", isMain: true });
const now = new Date();
const projectId = `keyboard-fixture-${crypto.randomUUID()}`;
editor.project.setActiveProject({ project: {
 metadata: { id: projectId, name: "Keyboard regression", duration: sec(12), createdAt: now, updatedAt: now },
 scenes: [scene], currentSceneId: scene.id, settings: { fps: { numerator: 25, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } }, version: 31,
} });
editor.scenes.initializeScenes({ scenes: [scene], currentSceneId: scene.id });
const mainId = editor.scenes.getActiveScene().tracks.main.id;
const makeAsset = (id: string, width: number, height: number, color: string): MediaAsset => {
 const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${color}"/></svg>`;
 const file = new File([svg], `${id}.svg`, { type: "image/svg+xml" });
 return { id, name: file.name, type: "image", file, url: URL.createObjectURL(file), width, height, duration: sec(6) } as MediaAsset;
};
editor.media.setAssets({ assets: [makeAsset("landscape", 1920, 1080, "#0384fc"), makeAsset("portrait", 1080, 1920, "#f28c18")] });
for (const [id, start] of [["landscape", 0], ["portrait", 6]] as const) {
 const element = buildElementFromMedia({ mediaId: id, mediaType: "image", name: `${id}.svg`, duration: sec(6), startTime: sec(start) });
 editor.timeline.insertElement({ element, placement: { mode: "explicit", trackId: mainId } });
}
editor.command.clear();
editor.save.stop();
const clips = () => editor.scenes.getActiveScene().tracks.main.elements;
const destId = clips()[0].id;
const srcId = clips()[1].id;
const dest = { trackId: mainId, elementId: destId };
editor.selection.setSelectedElements({ elements: [dest] });
editor.playback.seek({ time: sec(0) });

function preparePaste(replaceRange = false) {
 editor.selection.setSelectedElements({ elements: [{ trackId: mainId, elementId: srcId }] });
 editor.clipboard.copy();
 editor.selection.setSelectedElements({ elements: [dest] });
 editor.playback.seek({ time: sec(0) });
 editor.clipboard.previewOverwrite({ replaceRange });
}
const snapshot = () => ({
 crop: readCrop(clips()[0].params),
 clips: clips().map(e => ({ id: e.id, name: e.name, mediaId: "mediaId" in e ? e.mediaId : null, startTime: e.startTime, duration: e.duration, params: e.params })),
 source: useSourceStore.getState().assetId,
 sourceShowing: isSourceShowing(),
 preview: !!getActivePasteOverwritePreview()?.length,
 cropDialog: !!document.querySelector("[data-crop-dialog]"),
 versions: !!document.querySelector('[data-editor-versions][data-state="open"]'),
 active: document.activeElement?.outerHTML.slice(0, 300),
 timelineLabel: document.querySelector("[data-timeline-panel]")?.getAttribute("aria-label"),
});

function Harness() {
 const [versions, setVersions] = useState(false);
 useEffect(() => {
  const onKey = (event: KeyboardEvent) => { handleDialogEnter(event); };
  document.addEventListener("keydown", onKey, true);
  if (lang === "ru") startDomTranslation();
  const w = window as any;
  w.__EDIT_QA__ = {
   snapshot, preparePaste,
   undo: () => editor.command.undo(),
   openCrop: () => useCropDialog.getState().open(dest),
   openSource: () => useSourceStore.getState().open("landscape"),
   setLanguage: (next: "en" | "ru") => { stopDomTranslation(); setLanguage(next); if (next === "ru") startDomTranslation(); },
   composingEnter: () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, isComposing: true })),
   preventedEnter: () => { const e = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }); e.preventDefault(); document.activeElement?.dispatchEvent(e); },
  };
  return () => { document.removeEventListener("keydown", onKey, true); stopDomTranslation(); };
 }, []);
 return <main data-qa-ready={view} style={{ padding: 20 }}>
  <h1>Isolated editing keyboard regression</h1>
  <button data-qa-outside="" type="button">Outside</button>
  <section data-timeline-panel="" aria-label="Timeline" style={{ padding: 20, border: "1px solid #888" }}>
   <button data-qa-timeline-clip="" type="button">Timeline clip target</button>
   <div data-qa-timeline-empty="" tabIndex={0}>Timeline empty target</div>
   <div data-qa-timeline-ruler="" tabIndex={0}>Timeline ruler target</div>
  </section>
  {view === "crop" && <><button data-qa-open-crop="" onClick={() => useCropDialog.getState().open(dest)}>Open crop</button><CropDialog /></>}
  {view === "source" && <><button data-qa-open-source="" onClick={() => useSourceStore.getState().open("landscape")}>Open source</button><div style={{ position: "relative", width: 800, height: 500 }}><SourcePlayer isFullscreen={false} onToggleFullscreen={() => {}} /></div></>}
  {view === "paste" && <>
   <button data-qa-start-paste="" onClick={() => preparePaste(false)}>Preview sparse</button>
   <button data-qa-start-replace="" onClick={() => preparePaste(true)}>Preview range</button>
   <button data-qa-versions="" onClick={() => setVersions(true)}>Versions</button>
   <input data-qa-input="" aria-label="Independent input" />
   <PasteOverwritePreviewBar />
   <EditorVersionsDialog open={versions} onOpenChange={setVersions} projectId={projectId} projectName="Keyboard regression" />
  </>}
 </main>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
