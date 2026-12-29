import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { toast } from "sonner";
import type { MediaAsset } from "@/media/types";

let core: typeof import("@/core");
beforeAll(async () => { await installOpenCutWasm(); core = await import("@/core"); });
afterAll(() => core.EditorCore.reset());

for (const mode of ["immediate", "later-edit", "different-project", "locked-rejection"] as const) test(`Voice only Undo toast belongs to its actual committed step: ${mode}`, async () => {
	const { EditorCore } = core;
	const { voiceOnly } = await import("../actions");
	const { useStudioStore } = await import("../studio-store");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTimeFromSeconds: mt } = await import("@/wasm");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const a = `synthetic-voice-toast-${mode}`, b = `synthetic-other-project-${mode}`;
	function open(id: string) {
		const scene = buildDefaultScene({ name: "Synthetic timeline", isMain: true });
		editor.project.setActiveProject({ project: { metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [scene], currentSceneId: scene.id, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 } }, version: 31 } as never });
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
		return scene;
	}
	const scene = open(a);
	const assets = spyOn(editor.media, "getAssets").mockReturnValue([{ id: "video", name: "Synthetic video.mp4", type: "video", duration: 10, file: new File(["synthetic"], "Video.mp4") }, { id: "voice", name: "Synthetic voice.m4a", type: "audio", duration: 4, file: new File(["synthetic"], "Voice.m4a") }] as unknown as MediaAsset[]);
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("No external network in local timeline fixture"); }) as unknown as typeof globalThis.fetch);
	const notices: Array<() => void> = [];
	const success = spyOn(toast, "success").mockImplementation((_message, data) => {
		const action = data?.action as { onClick?: () => void } | undefined;
		if (typeof action?.onClick === "function") notices.push(action.onClick);
		return "synthetic-success-toast";
	});
	const info = spyOn(toast, "info").mockImplementation(() => "synthetic-info-toast");
	const insert = (name: string, at: number) => editor.timeline.insertElement({ element: buildElementFromMedia({ mediaId: "video", mediaType: "video", name, duration: mt({ seconds: 10 }), startTime: mt({ seconds: at }) }), placement: { mode: "auto" } });
	const tracks = () => editor.scenes.getActiveScene().tracks;
	try {
		insert("Original clip", 0);
		const clipId = tracks().main.elements[0]!.id;
		const key = `${a}|${clipId}`, s = useStudioStore.getState;
		s().patch(key, { source: "clip", voice: "file", text: "", muteOriginal: true, captions: false, speech: { fileId: "saved-synthetic-voice", mediaId: "voice", name: "Saved voice", seconds: 4, text: "", voiceId: "file" } });
		if (mode === "locked-rejection") {
			const locked = tracks(); editor.timeline.updateTracks({ ...locked, main: { ...locked.main, locked: true } });
			const before = JSON.stringify(tracks()), depth = editor.command.depth();
			const result = voiceOnly(editor, a, clipId, scene.id);
			expect(editor.command.getLastCommitStatus()).toBe("rejected");
			expect(result).toBe(false);
			expect(JSON.stringify(tracks())).toBe(before);
			expect(editor.command.depth()).toBe(depth);
			expect(s().draft(key).placed).toBeUndefined();
			expect(success).not.toHaveBeenCalled();
			expect(notices).toHaveLength(0);
		} else {
			expect(voiceOnly(editor, a, clipId, scene.id)).toBe(true);
			expect(tracks().audio.flatMap(t => t.elements)).toHaveLength(1);
			expect(notices).toHaveLength(1);
			if (mode === "immediate") {
				notices[0]!();
				expect(tracks().audio.flatMap(t => t.elements)).toHaveLength(0);
				expect(tracks().main.elements[0]?.params.muted).not.toBe(true);
			} else {
				if (mode === "different-project") {
					open(b); editor.command.clear(); insert("Other project's own clip", 0);
				} else insert("New unrelated edit", 10);
				const before = JSON.stringify(tracks()), depth = editor.command.depth(), revision = editor.command.getRevision();
				notices[0]!();
				expect(JSON.stringify(tracks())).toBe(before);
				expect(editor.command.depth()).toBe(depth);
				expect(editor.command.getRevision()).toBe(revision);
				expect(info).toHaveBeenCalledWith(expect.any(String), { id: "stale-undo" });
			}
		}
		expect(s().draft(key).speech?.fileId).toBe("saved-synthetic-voice");
		expect(fetch).not.toHaveBeenCalled();
	} finally { assets.mockRestore(); fetch.mockRestore(); success.mockRestore(); info.mockRestore(); EditorCore.reset(); }
});
