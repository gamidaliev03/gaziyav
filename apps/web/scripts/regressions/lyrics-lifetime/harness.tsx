import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { EditorCore } from "@/core";
import { AddTrackCommand, BatchCommand, InsertElementCommand } from "@/commands";
import { buildDefaultScene } from "@/timeline/scenes";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { setLanguage } from "@/i18n";
import { DEFAULT_STATE, themeCss } from "@/themes/engine";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useKeybindingsListener } from "@/actions/use-keybindings";
import { CaptionsTab } from "@/subtitles/components/captions-tab";
import { insertCaptionChunksAsTextTrack } from "@/subtitles/insert";
import { TabBar, SubTabs } from "@/components/editor/panels/assets/tabbar";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { PanelSectionTabsContext } from "@/components/editor/panels/assets/views/base-panel";
import type { MediaAsset } from "@/media/types";
import type { TProject } from "@/project/types";

declare global {
 interface Window {
  __LYRICS_BACKEND__: any;
  __LYRICS_QA__: any;
  __ready: boolean;
 }
}
const query = new URLSearchParams(location.search);
const style = document.createElement("style");
style.textContent = themeCss(DEFAULT_STATE);
document.head.append(style);
document.documentElement.dataset.gzTheme = DEFAULT_STATE.family;
document.documentElement.dataset.gzMaterial = "minimal";
document.documentElement.dataset.gzMotion = query.get("motion") ?? "system";
document.documentElement.classList.toggle("dark", query.get("theme") !== "light");
document.documentElement.style.fontSize = `${16 * Number(query.get("scale") ?? 100) / 100}px`;
setLanguage(query.get("lang") === "en" ? "en" : "ru");

const sec = (n: number) => mediaTime({ ticks: Math.round(n * TICKS_PER_SECOND) });
const editor = EditorCore.getInstance();
editor.save.stop();
const projects = new Map<string, TProject>();
for (const id of ["A", "B"]) {
 const scenes = [1, 2].map((n) => buildDefaultScene({ name: `${id}${n}`, isMain: n === 1 }));
 projects.set(id, {
  metadata: { id, name: `Synthetic project ${id}`, createdAt: new Date(0), updatedAt: new Date(0), duration: sec(0) },
  scenes, currentSceneId: scenes[0].id,
  settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
  version: 31,
 });
}
function preserveActive() {
 const active = editor.project.getActiveOrNull();
 if (active) projects.set(active.metadata.id, { ...active, scenes: editor.scenes.getScenes(), currentSceneId: editor.scenes.getActiveScene().id });
}
function activate(id: string) {
 preserveActive();
 const project = projects.get(id)!;
 editor.project.setActiveProject({ project });
 editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: project.currentSceneId });
 editor.media.setAssets({ assets: [{
  id: `music-${id}`, name: `Synthetic music ${id}.wav`, type: "audio", file: new File([], `music-${id}.wav`, { type: "audio/wav" }),
  url: "", duration: sec(12), hasAudio: true,
 }] as MediaAsset[] });
 editor.selection.clearSelection();
 editor.command.clear();
 editor.save.stop();
}
for (const id of ["A", "B"]) {
 activate(id);
 for (const scene of [...editor.scenes.getScenes()]) {
  void editor.scenes.switchToScene({ sceneId: scene.id });
  const audio = new AddTrackCommand({ type: "audio", index: 0 });
  editor.command.execute({ command: new BatchCommand([
   audio, new InsertElementCommand({
    element: buildElementFromMedia({ mediaId: `music-${id}`, mediaType: "audio", name: `Synthetic music ${id}`, duration: sec(8), startTime: sec(2) }),
    placement: { mode: "explicit", trackId: audio.getTrackId() },
   }),
  ]) });
  insertCaptionChunksAsTextTrack({ editor, captions: [{ text: `Original ${scene.name}`, startTime: 2, duration: 1 }], style: "karaoke", kind: "lyrics" });
 }
 void editor.scenes.switchToScene({ sceneId: editor.scenes.getScenes()[0].id });
 preserveActive();
}
activate("A");
editor.command.clear();
editor.save.stop();
useAssetsPanelStore.setState({ activeTab: "captions", sections: { captions: "lyrics" } });

const backend = {
 holdMix: false,
 mixes: [] as any[],
 requests: [] as any[],
 mix(options: any) {
  return new Promise<Blob>((resolve, reject) => {
   const record = {
    tracks: structuredClone(options.tracks), media: options.mediaAssets.map((m: MediaAsset) => m.id), duration: options.totalDuration,
    resolve: () => resolve(new Blob(["controlled local audio"], { type: "audio/wav" })), reject,
   };
   this.mixes.push(record);
   if (!this.holdMix) record.resolve();
  });
 },
 transcribe(options: any) {
  return new Promise((resolve, reject) => {
   const record: any = {
    signal: options.signal, aborts: 0, language: options.language,
    progress: options.onProgress,
    resolve: (text = "Completed lyrics") => { cleanup(); resolve({ words: [{ text, start: 2.25, end: 3.25 }] }); },
    reject: (message = "Controlled recognition failure") => { cleanup(); reject(new Error(message)); },
   };
   const onAbort = () => { record.aborts++; };
   const cleanup = () => options.signal?.removeEventListener("abort", onAbort);
   options.signal?.addEventListener("abort", onAbort, { once: true });
   this.requests.push(record);
  });
 },
};
window.__LYRICS_BACKEND__ = backend;
const subscriptions = { project: 0, scenes: 0 };
for (const manager of ["project", "scenes"] as const) {
 const subscribe = editor[manager].subscribe.bind(editor[manager]);
 editor[manager].subscribe = (listener) => {
  subscriptions[manager]++;
  const unsubscribe = subscribe(listener);
  let active = true;
  return () => { if (active) { active = false; subscriptions[manager]--; unsubscribe(); } };
 };
}
const snapshot = () => {
 preserveActive();
 return {
  subscriptions: { ...subscriptions },
  toasts: [...document.querySelectorAll("[data-sonner-toast]")].map((n) => n.textContent),
  activeProject: editor.project.getActive().metadata.id,
  activeScene: editor.scenes.getActiveScene().name,
  session: editor.project.getSessionRevision(),
  selected: editor.selection.getSelectedElements(),
  projects: Object.fromEntries([...projects].map(([id, p]) => [id, p.scenes.map((scene) => ({
   id: scene.id, name: scene.name, tracks: structuredClone(scene.tracks),
  }))])),
  requests: backend.requests.map((r) => ({ aborted: r.signal?.aborted ?? false, aborts: r.aborts, language: r.language })),
  mixes: backend.mixes.map((m) => ({ tracks: m.tracks, media: m.media, duration: m.duration })),
  status: document.querySelector("[data-captions-status]")?.textContent ?? null,
  disabled: (document.querySelector("[data-lyrics-generate]") as HTMLButtonElement | null)?.disabled ?? null,
 };
};
function Harness() {
 useKeybindingsListener();
 useEffect(() => {
  window.__LYRICS_QA__ = {
   snapshot, activate,
   switchScene: (name: string) => editor.scenes.switchToScene({ sceneId: editor.scenes.getScenes().find((s) => s.name === name)!.id }),
   setSection: (section: string) => useAssetsPanelStore.getState().setSection("captions", section),
   undo: () => editor.command.undo(),
  };
  window.__ready = true;
 }, []);
 return <TooltipProvider>
  <Toaster />
  <div data-assets-panel data-qa-ready="captions" className="panel bg-background relative flex h-screen flex-col overflow-hidden rounded-sm border">
   <TabBar />
   <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    <PanelSectionTabsContext.Provider value={<SubTabs />}>
     <div className="relative min-h-0 flex-1 overflow-hidden"><CaptionsTab /></div>
    </PanelSectionTabsContext.Provider>
   </div>
  </div>
 </TooltipProvider>;
}
createRoot(document.getElementById("root")!).render(<Harness />);
