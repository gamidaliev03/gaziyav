"use client";

import { PublicationButton } from "@/publication/entry";
import { useEffect, useRef, useState } from "react";
import { Share01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { browserExportProgress, useBrowserExportControls } from "@/export/browser-progress";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { canShareFiles, movieFile, type MovieFormat, phoneExportSizes } from "../share-export";

export function MovieExport({ onClose }: { onClose: () => void }) {
	const t = useT();
	const editor = useEditor();
	const size = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize, ["project"]);
	const choices = phoneExportSizes(size ?? { width: 1280, height: 720 });
	const [index, setIndex] = useState(0);
	const [format, setFormat] = useState<MovieFormat>("mp4");
	const [failure, setFailure] = useState<string | null>(null);
	const [ready, setReady] = useState<File | null>(null);
	const busy = useEditor((e) => e.project.getExportState().isExporting, ["project"]);
	const ownJob = useRef(false);
	const { trigger, stopping, cancel } = useBrowserExportControls(busy, () => editor.project.cancelExport());

	useEffect(() => () => {
		if (ownJob.current) editor.project.cancelExport();
	}, [editor]);

	const run = async () => {
		const project = editor.project.getActiveOrNull();
		if (!project || ownJob.current || editor.project.getExportState().isExporting) return;
		if (editor.timeline.getTotalDuration() <= 0) {
			setFailure(t("Put something on the timeline first."));
			return;
		}
		ownJob.current = true;
		setFailure(null);
		editor.playback.pause();
		const token = editor.media.getSessionToken();
		try {
			const result = await editor.project.export({
				options: { format, quality: "high", includeAudio: true, size: choices[index] ?? choices[0] },
			});
			if (editor.project.getExportState().result === result) editor.project.clearExportState();
			if (result.cancelled || token !== editor.media.getSessionToken()) return;
			if (result.success && result.buffer?.byteLength) {
				setReady(movieFile(result.buffer, project.metadata.name, format));
			} else {
				setFailure(result.error || t("Try a smaller size or another format."));
			}
		} catch (error) {
			setFailure(error instanceof Error ? error.message : t("Try a smaller size or another format."));
		} finally {
			ownJob.current = false;
		}
	};

	return (
		<Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
			<DialogContent
				inset="compact"
				className="max-w-sm"
				data-phone-export-dialog=""
				data-busy={busy || undefined}
				onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
				onPointerDownOutside={(event) => { if (busy) event.preventDefault(); }}
			>
				<DialogHeader>
					<DialogTitle>{ready ? t("Video ready") : t("Export")}</DialogTitle>
					<DialogDescription>{ready ? ready.name : t("The video is rendered on this device. Keep this tab open.")}</DialogDescription>
				</DialogHeader>
				<DialogBody>
					{ready ? (
						<SaveMovie file={ready} />
					) : busy ? (
						<>
							<RenderProgress />
							<button type="button" autoFocus className="gz-export-option" onClick={cancel} disabled={stopping}>
								{stopping ? t("Stopping…") : t("Cancel")}
							</button>
						</>
					) : (
						<>
							<div className="flex gap-2">
								{(["mp4", "webm"] as const).map((item) => (
									<button key={item} type="button" className="gz-export-option flex-1" aria-pressed={item === format} onClick={() => setFormat(item)}>
										{item === "mp4" ? "MP4 · H.264" : "WebM · VP9"}
										{item === format && <HugeiconsIcon icon={Tick02Icon} className="size-4" aria-hidden="true" />}
									</button>
								))}
							</div>
							<div className="grid gap-2" data-phone-sizes="">
								{choices.map(({ width, height }, i) => (
									<button
										key={i}
										type="button"
										className="gz-export-option flex items-center justify-between"
										data-demo-export-size={width + "x" + height}
										aria-pressed={i === index}
										onClick={() => setIndex(i)}
									>
										<span className="tabular-nums">{width} × {height}</span>
										<span className="flex items-center gap-1 text-xs">
											{i === choices.length - 1 ? t("Project size") : i === 0 ? t("Smaller file") : ""}
											{i === index && <HugeiconsIcon icon={Tick02Icon} className="size-4" aria-hidden="true" />}
										</span>
									</button>
								))}
							</div>
							<PublicationButton />
						</>
					)}
				</DialogBody>
				{!busy && !ready && (
					<DialogFooter>
						{failure && <p role="alert" className="text-sm break-words">{failure}</p>}
						<button type="button" ref={trigger} className="gz-export-run" data-phone-render="" onClick={() => void run()}>
							{t("Export video")}
						</button>
					</DialogFooter>
				)}
			</DialogContent>
		</Dialog>
	);
}

function RenderProgress() {
	const t = useT();
	const progress = useEditor((e) => browserExportProgress(e.project.getExportState()), ["project"]);
	const seconds = useEditor((e) => Math.ceil(e.project.getExportState().etaSeconds ?? 0), ["project"]);
	if (typeof progress !== "number") {
		return <div data-demo-exporting="" className="text-sm" role="status">{progress && t(progress)}</div>;
	}
	return (
		<div data-demo-exporting="" className="grid gap-3 text-sm">
			<div className="flex justify-between tabular-nums">
				<span>{seconds > 0 ? t("About {n} s left", { n: seconds }) : t("Rendering video…")}</span>
				<span>{progress}%</span>
			</div>
			<progress max={100} value={progress} aria-label={t("Rendering video…")} />
		</div>
	);
}

/** Web Share must follow a fresh tap. Keep a single File across retries and
 * release its download URL when the dialog or the project goes away. */
function SaveMovie({ file }: { file: File }) {
	const t = useT();
	const [url, setUrl] = useState("");
	const [error, setError] = useState(false);
	const [sharing, setSharing] = useState(false);
	useEffect(() => {
		const link = URL.createObjectURL(file);
		setUrl(link);
		return () => URL.revokeObjectURL(link);
	}, [file]);
	const share = async () => {
		setError(false);
		setSharing(true);
		try {
			await navigator.share({ files: [file] });
		} catch (cause) {
			if ((cause as DOMException)?.name !== "AbortError") setError(true);
		} finally {
			setSharing(false);
		}
	};
	return (
		<>
			{canShareFiles(file) && (
				<button type="button" autoFocus disabled={sharing} className="gz-export-run" onClick={() => void share()}>
					<HugeiconsIcon icon={Share01Icon} className="size-5" aria-hidden="true" />
					{t("Share video")}
				</button>
			)}
			{error && <p role="alert" className="text-sm">{t("Sharing failed. You can still download the video.")}</p>}
			{url && (
				<a href={url} download={file.name} className="gz-export-option text-center">
					{t("Download")} · {file.size < 1e6
						? t("{n} KB", { n: Math.ceil(file.size / 1e3) })
						: t("{n} MB", { n: (file.size / 1e6).toFixed(1) })}
				</a>
			)}
		</>
	);
}
