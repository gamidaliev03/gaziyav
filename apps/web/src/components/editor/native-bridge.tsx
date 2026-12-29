"use client";

import { installDragGhost } from "./drag-ghost";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { t } from "@/i18n";
import { useEditor } from "@/editor/use-editor";
import { isTypableDOMElement } from "@/utils/browser";
import { processMediaAssets } from "@/media/processing";
import { useStudioStore } from "@/studio/client/studio-store";
import { useAssetsPanelStore } from "./panels/assets/assets-panel-store";
import { useShellStore } from "./shell-store";
import { createProject, takePendingImport } from "@/app/projects/new-project";
import { finishMediaImport } from "./panels/assets/views/auto-place";
import { splitKnownFiles } from "./panels/assets/views/known-files";
import { openSettings } from "@/settings/settings-store";
import { invokeAction } from "@/actions";
import { dispatchNativeClipboardMenu } from "./native-clipboard-menu";
import { isKeyboardOverlayOpen } from "@/keyboard/navigation";
import { saveProjectFile, useOpenProjectFile } from "@/project/file-commands";
import { flushPendingDiskCopies, flushPendingDiskCopy } from "@/services/storage/disk-copies";
import { flushPendingMediaStores, hasPendingMediaStores } from "@/media/store-tracker";

type MenuHandler = (command: string) => boolean;

interface StudioApp {
	setContext?: (context: string) => void;
}

/**
 * Registers what the Mac menu bar does on this page. The shell calls window.__studioMenu(name);
 * returning false lets it fall back to the native action (text-field undo, copy, …).
 */
export function useNativeMenu(context: "editor" | "projects", handler: MenuHandler) {
	const ref = useRef(handler);
	ref.current = handler;
	useEffect(() => {
		const w = window as unknown as Record<string, unknown> & { studioApp?: StudioApp };
		w.studioApp?.setContext?.(context);
		const onMenu = (cmd: string) => ref.current(cmd);
		w.__studioMenu = onMenu;
		const beforeProjectsClose = async () => {
			if (!(await flushPendingMediaStores())) return false;
			return (await flushPendingDiskCopies()) && !hasPendingMediaStores();
		};
		if (context === "projects") w.__studioBeforeClose = beforeProjectsClose;
		return () => {
			if (w.__studioMenu === onMenu) delete w.__studioMenu;
			if (context === "projects" && w.__studioBeforeClose === beforeProjectsClose) delete w.__studioBeforeClose;
			w.studioApp?.setContext?.("projects");
		};
	}, [context]);
}

/** Lets the Mac menu (Edit → Undo/Redo, File → Import/Export, …) and window closing talk to the editor. */
export function NativeBridge() {
	const exiting = useRef(false);
	// One clean drag picture for every panel tile (drag-ghost.ts).
	useEffect(() => installDragGhost(), []);
	const editor = useEditor();
	const router = useRouter();
	const fileInput = useRef<HTMLInputElement>(null);
	const projectFile = useOpenProjectFile();

	useNativeMenu("editor", (cmd) => {
		const el = document.activeElement;
		const typing = el instanceof HTMLElement && isTypableDOMElement({ element: el });
		switch (cmd) {
			// Not under a dialog or a menu either: ⌘Z with the shortcuts sheet open took a clip off the timeline behind it
			// (targeted test 05.11).
			case "undo":
				if (typing || isKeyboardOverlayOpen()) return false; // text fields use the native undo/clipboard
				editor.command.undo();
				return true;
			case "redo":
				if (typing || isKeyboardOverlayOpen()) return false;
				editor.command.redo();
				return true;
			// Edit → Copy / Cut / Select All act on the timeline's clips (as ⌘C ⌘X ⌘A do); the native ones only knew page
			// text, so Copy left the clipboard empty and Select All highlighted the page. Paste already arrives as a DOM
			// paste event the timeline takes. Not while typing, in a dialog or menu, or with page text selected: there the
			// native command is the right one (Cut in the shortcuts dialog removed a clip).
			case "copy":
			case "cut":
			case "selectAll": {
				const textSelected = !(window.getSelection()?.isCollapsed ?? true);
				return dispatchNativeClipboardMenu({ command: cmd, typing, overlayOpen: isKeyboardOverlayOpen(), textSelected });
			}
			case "export":
				useShellStore.getState().setExportOpen(true);
				return true;
			case "shortcuts":
				useShellStore.getState().setDialog("shortcuts");
				return true;
			case "keys":
				openSettings();
				return true;
			case "import":
				useAssetsPanelStore.getState().setActiveTab("media");
				fileInput.current?.click();
				return true;
			case "open-project-file":
				projectFile.pickProjectFile();
				return true;
			case "save-project-file":
				void saveProjectFile(editor);
				return true;
			case "youtube":
				useAssetsPanelStore.getState().setActiveTab("media");
				useStudioStore.getState().setYoutubeOpen(true);
				return true;
			case "new-project":
				void (async () => {
					const previous = editor.project.getActiveOrNull()?.metadata.id;
					if (!(await editor.save.flush())) throw new Error(t("Couldn't save the project"));
					if (previous) await flushPendingDiskCopy(previous);
					if (editor.project.getActiveOrNull()?.metadata.id !== previous) return;
					const id = await createProject(editor);
					router.push(`/editor/${id}`);
				})().catch((error) =>
					toast.error("Couldn't create a project", {
						description: error instanceof Error ? error.message : "Please try again",
					}),
				);
				return true;
			// ⌘W in the editor (main.js shows «Close Project» there, «Close Window» at Home)
			case "close-project":
				invokeAction("close-project");
				return true;
			case "projects":
				if (exiting.current) return true;
				exiting.current = true;
				void (async () => {
					try {
						if (!(await editor.project.exitProject())) return;
						router.push("/projects");
					} catch (error) {
						console.error("Failed to prepare project exit:", error);
						toast.error(t("Couldn't save the project"));
					} finally {
						exiting.current = false;
					}
				})();
				return true;
			default:
				return false;
		}
	});

	useEffect(() => {
		const w = window as unknown as Record<string, unknown>;
		// Called before the window closes (main.js waits ≤ 2.5 s): copy pending edits to the recovery
		// journal synchronously, then save for real. If the save can't finish, the next open offers
		// "Restore unsaved changes?".
		const beforeClose = async () => {
			const started = Date.now();
			const id = editor.project.getActiveOrNull()?.metadata.id;
			try { editor.save.writeEmergencyJournal(); } catch {}
			// A saved timeline can reference a visible imported tile before
			// its OPFS file is committed. A successful JSON/mirror save alone
			// must not give the native shell permission to unload that write.
			if (!(await flushPendingMediaStores())) return false;
			if (editor.project.getActiveOrNull()?.metadata.id !== id) return false;
			if (await editor.project.discardIfEmpty().catch(() => false)) return (await flushPendingDiskCopies()) && !hasPendingMediaStores();
			const needsSave = editor.save.getIsDirty() || editor.save.hasViewPending();
			const saved = !needsSave || await editor.save.flush().catch(() => false);
			const backedUp = await flushPendingDiskCopies(id);
			// Keep thumbnail rendering out of the time reserved for the project and its disk backup.
			const spare = 1500 - (Date.now() - started);
			if (!saved || !backedUp || spare <= 0 || editor.project.getActiveOrNull()?.metadata.id !== id) return saved && backedUp && !hasPendingMediaStores();
			await editor.project.refreshCard({ within: Math.min(spare, 600) });
			if (!editor.save.getIsDirty() || editor.project.getActiveOrNull()?.metadata.id !== id) return !hasPendingMediaStores();
			if (!(await editor.save.flush().catch(() => false))) return false;
			const left = 2200 - (Date.now() - started);
			return (id && left > 0 ? await flushPendingDiskCopy(id, left) : true) && !hasPendingMediaStores();
		};
		w.__studioBeforeClose = beforeClose;
		return () => {
			if (w.__studioBeforeClose === beforeClose) delete w.__studioBeforeClose;
		};
	}, [editor]);

	// Files dropped on the start page come in as soon as their new project is open.
	const activeProjectId = useEditor(
		(e) => (e.scenes.getActiveSceneOrNull() ? (e.project.getActiveOrNull()?.metadata.id ?? "") : ""),
		["project", "scenes"],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: importFiles reads the editor at call time
	useEffect(() => {
		if (!activeProjectId) return;
		const files = takePendingImport(activeProjectId);
		if (files.length) void importFiles(files);
	}, [activeProjectId]);

	const importFiles = async (picked: File[]) => {
		const project = editor.project.getActiveOrNull();
		if (!project || picked.length === 0) return;
		// A file already in Media is shown, not added a second time (as the Media panel's Import does): File → Import
		// of a file imported before (or after a restart) made a second tile of it.
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		const sessionToken = editor.media.getSessionToken();
		const { fresh: files, known } = await splitKnownFiles({
			files: picked,
			assets: editor.media.getAssets(),
			originalOf: (id) => editor.media.getEditingOriginal(id)?.file,
		});
		if (known.length > 0 && editor.media.getSessionToken() === sessionToken && editor.project.getActiveOrNull()?.metadata.id === project.metadata.id) {
			useAssetsPanelStore.getState().requestRevealMedia(known[0].assetId);
			toast(known.length === 1 ? t("{name} is already in Media", { name: known[0].file.name }) : t("{n} files are already in Media", { n: known.length }));
		}
		if (files.length === 0) return;
		const id = toast.loading(files.length === 1 ? t("Importing {name}", { name: files[0].name }) : t("Importing {n} files", { n: files.length }));
		try {
			const assets = await processMediaAssets({ files });
			const added = [];
			for (const asset of assets) {
				added.push(await editor.media.addMediaAsset({ projectId: project.metadata.id, asset: { ...asset, origin: "source" } }));
			}
			finishMediaImport(editor, { projectId: project.metadata.id, sceneId, sessionToken }, added);
			// Nothing could be read: processMediaAssets already said why for each file, so no green "Added 0 files".
			if (assets.length === 0) toast.dismiss(id);
			else toast.success(assets.length === 1 ? t("Added {name}", { name: assets[0].name }) : t("Added {n} files", { n: assets.length }), { id });
		} catch (error) {
			toast.error(t("Couldn't import the files"), {
				id,
				description: error instanceof Error ? t(error.message) : t("The file may be damaged or in an unsupported format."),
			});
		}
	};

	return (
		<>
			{projectFile.picker}
			<input
				ref={fileInput}
				type="file"
				accept="image/*,video/*,audio/*"
				multiple
				hidden
				onChange={(e) => {
					const files = Array.from(e.currentTarget.files ?? []);
					e.currentTarget.value = "";
					void importFiles(files);
				}}
			/>
		</>
	);
}
