import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import type { TProject } from "@/project/types";
import { buildDefaultScene } from "@/timeline/scenes";
import {
  activateTranslatorProject, getTranslatorFile, registerTranslatorFile,
  retainTranslatorFileSource, translatorControls, useTranslatorResults, watchTranslatorProject,
} from "../translator-session";

const A = "peer-lifecycle-A";
const B = "peer-lifecycle-B";
let editor: EditorCore;
let listeners: Set<() => void>;
let cleanups: Array<() => void>;
let previous: TProject | null;
let savedTakes: ReturnType<typeof useTranslatorResults.getState>["byProject"];
const setProject = (id: string) => {
  const main = buildDefaultScene({ name: "Main", isMain: true });
  editor.project.setActiveProject({ project: {
    metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0) },
    scenes: [main], currentSceneId: main.id,
    settings: { fps: { numerator: 24, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } },
    version: 1,
  } as unknown as TProject });
};
const begin = (kind: "translation" | "dub" = "dub") => {
  const ctl = new AbortController();
  translatorControls(A)[kind].current = ctl;
  const release = watchTranslatorProject(A, ctl);
  cleanups.push(release);
  return { ctl, release };
};

beforeEach(() => {
  editor = EditorCore.getInstance();
  previous = editor.project.getActiveOrNull();
  savedTakes = useTranslatorResults.getState().byProject;
  setProject(A);
  listeners = new Set();
  cleanups = [];
  const subscribe = editor.project.subscribe.bind(editor.project);
  spyOn(editor.project, "subscribe").mockImplementation((listener) => {
    listeners.add(listener);
    const unsubscribe = subscribe(listener);
    return () => { listeners.delete(listener); unsubscribe(); };
  });
});
afterEach(() => {
  cleanups.forEach((release) => release());
  activateTranslatorProject("");
  retainTranslatorFileSource(A, null);
  retainTranslatorFileSource(B, null);
  useTranslatorResults.setState({ byProject: savedTakes });
  mock.restore();
  if (previous) editor.project.setActiveProject({ project: previous });
  else editor.project.closeProject();
});

describe("Translator project lifecycle outside the view", () => {
  test("actual A to B to A notifications cancel an unmounted run and retain A files/results", () => {
    const file = new File(["source"], "source.mp4");
    const uid = registerTranslatorFile(file);
    retainTranslatorFileSource(A, uid);
    useTranslatorResults.getState().add(A, { assetId: "kept-take", meta: ["kept"] });
    const { ctl } = begin();
    expect(listeners.size).toBe(1);
    setProject(B);
    expect(ctl.signal.aborted).toBe(true);
    expect(translatorControls(A).dub.current).toBeNull();
    expect(listeners.size).toBe(0);
    setProject(A);
    expect(ctl.signal.aborted).toBe(true);
    expect(getTranslatorFile(uid)).toBe(file);
    expect(useTranslatorResults.getState().byProject[A]).toEqual([{ assetId: "kept-take", meta: ["kept"] }]);
    expect(useTranslatorResults.getState().byProject[B]).toBeUndefined();
  });

  test("same-project notification and new view consumer preserve the live controller", () => {
    const { ctl, release } = begin();
    setProject(A);
    expect(translatorControls(A).dub.current).toBe(ctl);
    expect(ctl.signal.aborted).toBe(false);
    expect(listeners.size).toBe(1);
    release();
    release();
    expect(listeners.size).toBe(0);
    expect(ctl.signal.aborted).toBe(false);
  });

  test("explicit abort removes the project subscription immediately", () => {
    const { ctl, release } = begin("translation");
    ctl.abort();
    expect(listeners.size).toBe(0);
    release();
    expect(listeners.size).toBe(0);
  });

  test("finishing an old run cannot remove or cancel its replacement's observer", () => {
    const first = begin();
    first.release();
    const next = begin();
    first.ctl.abort();
    first.release();
    expect(listeners.size).toBe(1);
    expect(next.ctl.signal.aborted).toBe(false);
    expect(translatorControls(A).dub.current).toBe(next.ctl);
    setProject(B);
    expect(next.ctl.signal.aborted).toBe(true);
    expect(listeners.size).toBe(0);
  });

  test("project closure cancels both runtime slots and releases all run observers", () => {
    const translation = begin("translation");
    const dub = begin("dub");
    expect(listeners.size).toBe(2);
    editor.project.closeProject();
    expect(translation.ctl.signal.aborted).toBe(true);
    expect(dub.ctl.signal.aborted).toBe(true);
    expect(listeners.size).toBe(0);
  });

  test("an already-aborted run creates no observer", () => {
    const ctl = new AbortController();
    ctl.abort();
    watchTranslatorProject(A, ctl)();
    expect(listeners.size).toBe(0);
  });

  test("starting with an already-changed project aborts and cleans up synchronously", () => {
    setProject(B);
    const { ctl } = begin();
    expect(ctl.signal.aborted).toBe(true);
    expect(listeners.size).toBe(0);
  });
});
