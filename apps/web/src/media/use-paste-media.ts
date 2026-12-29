import { useEffect } from "react";
import { useEditor } from "@/editor/use-editor";
import { useKeybindingsStore } from "@/actions/keybindings-store";
import { INTERNAL_CLIPBOARD_MIME } from "@/core/managers/clipboard-manager";
import {
	isKeyboardOverlayOpen,
	isModalOverlayOpen,
	isTextEntryElement,
} from "@/keyboard/navigation";
import { processMediaAssets } from "@/media/processing";
import { splitKnownFiles } from "@/components/editor/panels/assets/views/known-files";
import { showMediaUploadToast } from "@/media/upload-toast";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { AddMediaAssetCommand } from "@/commands/media";
import { InsertElementCommand } from "@/commands/timeline";
import { BatchCommand } from "@/commands";
import { stillDuration } from "@/timeline/creation";
import { mediaTimeFromSeconds } from "@/wasm";
import { isTypableDOMElement } from "@/utils/browser";
import type { MediaType } from "@/media/types";
import { looksLikeYouTubeVideo, useStudioStore } from "@/studio/client/studio-store";

const MEDIA_MIME_PREFIXES: MediaType[] = ["image", "video", "audio"];

function isMediaMimeType({ type }: { type: string }): boolean {
	return MEDIA_MIME_PREFIXES.some((prefix) => type.startsWith(`${prefix}/`));
}

export function extractMediaFilesFromClipboard({
	clipboardData,
}: {
	clipboardData: DataTransfer | null;
}): File[] {
	if (!clipboardData?.items) return [];

	const files: File[] = [];
	for (const item of clipboardData.items) {
		if (item.kind !== "file") continue;
		if (!isMediaMimeType({ type: item.type })) continue;

		const file = item.getAsFile();
		if (file) files.push(file);
	}
	return files;
}

export type ClipboardPasteRoute =
	| {
			kind: "ignore";
			reason:
				| "default-prevented"
				| "editor-busy"
				| "modal-open"
				| "typable-focus"
				| "tool-window";
	  }
	| { kind: "internal-timeline"; reason: "marker-match" | "internal-fallback" }
	| { kind: "external-media"; files: File[] }
	| { kind: "external-youtube"; url: string }
	| { kind: "native-passthrough"; reason: "external-text" | "foreign-data" | "empty" };

function readInternalClipboardMarker(clipboardData: DataTransfer | null): string {
	if (!clipboardData || typeof clipboardData.getData !== "function") return "";
	return (
		clipboardData.getData(INTERNAL_CLIPBOARD_MIME) ||
		clipboardData.getData(`web ${INTERNAL_CLIPBOARD_MIME}`) ||
		""
	);
}

function isActiveHtmlElement(element: Element | null): element is HTMLElement {
	return (
		element !== null &&
		typeof HTMLElement !== "undefined" &&
		element instanceof HTMLElement
	);
}

function isFocusedTextEntry(element: HTMLElement): boolean {
	if (isTypableDOMElement({ element })) return true;
	if (typeof HTMLTextAreaElement !== "undefined" && isTextEntryElement(element)) {
		return true;
	}
	return false;
}

/**
 * Single routed paste decision for native `paste` ClipboardEvents (EDIT-19).
 * Applies consistent focus, modal, and tool-window guards, detects our current internal clipboard
 * marker, and prioritizes genuine newer external media files, YouTube links, and plain text over
 * stale internal timeline entries without ever reading the OS clipboard outside a paste gesture.
 */
export function resolveClipboardPasteRoute({
	clipboardData,
	defaultPrevented,
	activeElement,
	isOverlayOpen,
	isBusy = false,
	hasInternalEntry,
	matchesInternalMarker,
}: {
	clipboardData: DataTransfer | null;
	defaultPrevented: boolean;
	activeElement: Element | null;
	isOverlayOpen: boolean;
	isBusy?: boolean;
	hasInternalEntry: boolean;
	matchesInternalMarker: (marker: string) => boolean;
}): ClipboardPasteRoute {
	if (defaultPrevented) {
		return { kind: "ignore", reason: "default-prevented" };
	}
	if (isBusy) {
		return { kind: "ignore", reason: "editor-busy" };
	}
	if (isOverlayOpen) {
		return { kind: "ignore", reason: "modal-open" };
	}
	if (isActiveHtmlElement(activeElement)) {
		if (isFocusedTextEntry(activeElement)) {
			return { kind: "ignore", reason: "typable-focus" };
		}
		if (activeElement.closest("[data-tool-window]")) {
			return { kind: "ignore", reason: "tool-window" };
		}
	}

	const internalMarker = readInternalClipboardMarker(clipboardData);
	if (hasInternalEntry && internalMarker && matchesInternalMarker(internalMarker)) {
		return { kind: "internal-timeline", reason: "marker-match" };
	}

	const files = extractMediaFilesFromClipboard({ clipboardData });
	if (files.length > 0) {
		return { kind: "external-media", files };
	}

	const rawText = clipboardData?.getData("text/plain") ?? "";
	const pastedText = rawText.trim();
	if (looksLikeYouTubeVideo(pastedText)) {
		return { kind: "external-youtube", url: pastedText };
	}

	// Non-empty external plain text that does not carry our internal marker belongs to a newer
	// external copy (not a timeline clip); leave native paste untouched instead of pasting stale clips.
	if (rawText.length > 0) {
		return { kind: "native-passthrough", reason: "external-text" };
	}

	// A marker from another copy/window or foreign non-text data (e.g. HTML only/PDF) is not
	// an empty paste. Never substitute an unrelated clip cached in this window. Browsers that
	// stripped our custom MIME may expose only an empty text/plain; preserve that fallback.
	if (internalMarker || Array.from(clipboardData?.types ?? []).some((type) => type !== "text/plain")) {
		return { kind: "native-passthrough", reason: "foreign-data" };
	}

	if (hasInternalEntry) {
		return { kind: "internal-timeline", reason: "internal-fallback" };
	}

	return { kind: "native-passthrough", reason: "empty" };
}

export function usePasteMedia() {
	const editor = useEditor();

	useEffect(() => {
		const stampInternalClipboardEvent = (event: ClipboardEvent) => {
			if (event.defaultPrevented) return;
			const keyState = useKeybindingsStore.getState();
			if (keyState.isLoadingProject || keyState.isRecording) return;
			if (isKeyboardOverlayOpen() || isModalOverlayOpen()) return;
			const activeElement = document.activeElement;
			if (
				isActiveHtmlElement(activeElement) &&
				(isFocusedTextEntry(activeElement) ||
					Boolean(activeElement.closest("[data-tool-window]")))
			) {
				return;
			}
			const selectedText =
				typeof window !== "undefined" && typeof window.getSelection === "function"
					? (window.getSelection()?.toString() ?? "")
					: "";
			if (selectedText.length > 0) return;
			// A menu-triggered native Copy/Cut may have no keydown. Mask points have no
			// clipboard representation: do not stamp the marker of a previous successful copy.
			if (editor.selection.getActiveSelectionKind() === "mask-points") {
				event.preventDefault();
				return;
			}
			if (!editor.clipboard.hasEntry() || !editor.clipboard.isRecentCopy()) return;
			if (editor.clipboard.writeMarkerToDataTransfer(event.clipboardData)) {
				event.preventDefault();
			}
		};

		const handlePaste = async (event: ClipboardEvent) => {
			const keyState = useKeybindingsStore.getState();
			const route = resolveClipboardPasteRoute({
				clipboardData: event.clipboardData,
				defaultPrevented: event.defaultPrevented,
				activeElement: document.activeElement,
				isOverlayOpen: isKeyboardOverlayOpen() || isModalOverlayOpen(),
				isBusy: keyState.isLoadingProject || keyState.isRecording,
				hasInternalEntry: editor.clipboard.hasEntry(),
				matchesInternalMarker: (marker) => editor.clipboard.matchesMarker(marker),
			});

			if (route.kind === "ignore" || route.kind === "native-passthrough") {
				return;
			}

			event.preventDefault();

			if (route.kind === "internal-timeline") {
				editor.clipboard.paste({ mode: "insert" });
				return;
			}

			if (route.kind === "external-youtube") {
				useStudioStore.getState().setYoutubeOpen(true, route.url);
				return;
			}

			const { files } = route;

			const activeProject = editor.project.getActiveOrNull();
			const projectId = activeProject?.metadata.id;
			const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
			if (!activeProject || !projectId || !sceneId) return;
			const sessionToken = editor.media.getSessionToken();
			const initialAssets = [...editor.media.getAssets()];
			const initialOriginals = new Map<string, File>();
			for (const item of initialAssets) {
				const orig = editor.media.getEditingOriginal(item.id)?.file;
				if (orig) initialOriginals.set(item.id, orig);
			}

			try {
				await showMediaUploadToast({
					filesCount: files.length,
					promise: async () => {
						// A file already in Media goes on the timeline from its asset, not imported again.
						const { fresh, known } = await splitKnownFiles({
							files,
							assets: initialAssets,
							originalOf: (id) => initialOriginals.get(id),
						});
						const processedAssets = await processMediaAssets({ files: fresh });
						const stillSameContext =
							editor.media.getSessionToken() === sessionToken &&
							editor.project.getActiveOrNull()?.metadata.id === projectId &&
							editor.scenes.getActiveSceneOrNull()?.id === sceneId;
						if (!stillSameContext) {
							const saved = [];
							for (const asset of processedAssets) {
								const added = await editor.media.addMediaAsset({ projectId, asset });
								if (added) saved.push(added);
							}
							return { uploadedCount: saved.length, assetNames: saved.map((asset) => asset.name) };
						}
						const startTime = editor.playback.getCurrentTime();
						const batchCommands: Array<AddMediaAssetCommand | InsertElementCommand> = [];

						for (const { assetId } of known) {
							const existing = editor.media.getAssets().find((asset) => asset.id === assetId);
							if (!existing) continue;
							batchCommands.push(
								new InsertElementCommand({
									element: buildElementFromMedia({
										mediaId: existing.id,
										mediaType: existing.type,
										name: existing.name,
										duration:
											existing.duration != null
												? mediaTimeFromSeconds({ seconds: existing.duration })
												: stillDuration(),
										startTime,
									}),
									placement: { mode: "auto", trackType: existing.type === "audio" ? "audio" : "video" },
								}),
							);
						}

						for (const asset of processedAssets) {
							const addMediaCmd = new AddMediaAssetCommand({
								projectId,
								sceneId,
								asset,
							});
							const assetId = addMediaCmd.getAssetId();
							const duration =
								asset.duration != null
									? mediaTimeFromSeconds({ seconds: asset.duration })
									: stillDuration();
							const trackType = asset.type === "audio" ? "audio" : "video";

							const element = buildElementFromMedia({
								mediaId: assetId,
								mediaType: asset.type,
								name: asset.name,
								duration,
								startTime,
								buffer:
									asset.type === "audio" && typeof AudioBuffer !== "undefined"
										? new AudioBuffer({ length: 1, sampleRate: 44100 })
										: undefined,
							});

							const insertCmd = new InsertElementCommand({
								element,
								placement: { mode: "auto", trackType },
							});
							batchCommands.push(addMediaCmd, insertCmd);
						}

						if (batchCommands.length === 1) {
							editor.command.execute({ command: batchCommands[0] });
						} else if (batchCommands.length > 1) {
							editor.command.execute({ command: new BatchCommand(batchCommands) });
						}

						return {
							uploadedCount: processedAssets.length + known.length,
							assetNames: [...known.map(({ file }) => file.name), ...processedAssets.map((asset) => asset.name)],
						};
					},
				});
			} catch (error) {
				console.error("Failed to paste media:", error);
			}
		};

		window.addEventListener("copy", stampInternalClipboardEvent);
		window.addEventListener("cut", stampInternalClipboardEvent);
		window.addEventListener("paste", handlePaste);
		return () => {
			window.removeEventListener("copy", stampInternalClipboardEvent);
			window.removeEventListener("cut", stampInternalClipboardEvent);
			window.removeEventListener("paste", handlePaste);
		};
	}, [editor]);
}
