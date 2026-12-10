"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { uiLocale } from "@/i18n/locale";

function formatTime(timestamp: number): string {
	const date = new Date(timestamp);
	const sameDay = date.toDateString() === new Date().toDateString();
	return date.toLocaleString(uiLocale(), {
		hour: "2-digit",
		minute: "2-digit",
		...(sameDay ? {} : { day: "numeric", month: "long" }),
	});
}

type PendingAction = null | "restore" | "restore-as-new";

/** "Restore unsaved changes?" — restore in place or save the recovery copy as a separate project (DATA-02, DATA-REVIEW-07). */
export function RecoveryDialog({
	onOpenProject,
}: {
	onOpenProject?: (projectId: string) => void;
} = {}) {
	const t = useT();
	const editor = useEditor();
	const candidate = useEditor((e) => e.project.getRecoveryCandidate());
	const savedAt = candidate?.savedAt ?? null;
	const reason = candidate?.reason ?? null;
	const candidateProjectId = candidate?.projectId ?? null;
	const [pendingAction, setPendingAction] = useState<PendingAction>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const restoreAbortRef = useRef<AbortController | null>(null);
	const mountedRef = useRef(true);
	const isBusy = pendingAction !== null;

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			restoreAbortRef.current?.abort();
			restoreAbortRef.current = null;
		};
	}, []);

	useEffect(() => {
		setErrorMessage(null);
		return () => {
			restoreAbortRef.current?.abort();
			restoreAbortRef.current = null;
		};
	}, [candidateProjectId, savedAt]);

	if (savedAt === null) return null;

	const restore = async () => {
		if (isBusy) return;
		const controller = new AbortController();
		restoreAbortRef.current = controller;
		setPendingAction("restore");
		setErrorMessage(null);
		try {
			const ok = await editor.project.applyRecovery({ signal: controller.signal });
			if (!mountedRef.current || controller.signal.aborted) return;
			if (!ok) {
				setErrorMessage(
					t("Couldn't replace the current project. You can restore the recovery copy as a new project instead."),
				);
			}
		} catch (error) {
			if (!mountedRef.current || controller.signal.aborted) return;
			const message =
				error instanceof Error && error.message
					? error.message
					: t("Couldn't restore unsaved changes.");
			setErrorMessage(message);
			toast.error(t("Couldn't restore unsaved changes"), { description: message });
		} finally {
			if (restoreAbortRef.current === controller) {
				restoreAbortRef.current = null;
			}
			if (mountedRef.current) setPendingAction(null);
		}
	};

	const restoreAsNewProject = async () => {
		if (isBusy) return;
		const controller = new AbortController();
		restoreAbortRef.current = controller;
		setPendingAction("restore-as-new");
		setErrorMessage(null);
		try {
			const newProjectId = await editor.project.applyRecoveryAsNewProject({
				signal: controller.signal,
			});
			if (!mountedRef.current || controller.signal.aborted) return;
			if (!newProjectId) {
				const message = t("Restore cancelled because the project changed.");
				setErrorMessage(message);
				toast.warning(message);
				return;
			}
			toast.success(t("Restored as a new project"), {
				description: t("Your original project was not changed."),
				action: {
					label: t("Open"),
					onClick: () => {
						if (onOpenProject) onOpenProject(newProjectId);
						else if (typeof window !== "undefined") window.location.assign(`/editor/${newProjectId}`);
					},
				},
			});
		} catch (error) {
			if (!mountedRef.current || controller.signal.aborted) return;
			const message =
				error instanceof Error && error.message
					? error.message
					: t("Couldn't restore as a new project.");
			setErrorMessage(message);
			toast.error(t("Couldn't restore as a new project"), { description: message });
		} finally {
			if (restoreAbortRef.current === controller) {
				restoreAbortRef.current = null;
			}
			if (mountedRef.current) setPendingAction(null);
		}
	};

	return (
		<AlertDialog
			open
			onOpenChange={(open) => {
				if (!open && !isBusy) editor.project.dismissRecovery();
			}}
		>
			<AlertDialogContent data-recovery-dialog>
				<AlertDialogHeader>
					<AlertDialogTitle>{t("Restore unsaved changes?")}</AlertDialogTitle>
					<AlertDialogDescription>
						{reason === "save-failed"
							? t("Your latest edits couldn't be written to disk. A recovery copy from {time} is available.", {
									time: formatTime(savedAt),
								})
							: t("The app closed before your latest edits were saved. A recovery copy from {time} is available.", {
									time: formatTime(savedAt),
								})}
					</AlertDialogDescription>
				</AlertDialogHeader>
				{errorMessage && (
					<p
						role="alert"
						data-recovery-error
						className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs"
					>
						{errorMessage}
					</p>
				)}
				<AlertDialogFooter className="flex-wrap gap-2">
					<AlertDialogCancel disabled={isBusy} data-recovery-dismiss>
						{t("Don't restore")}
					</AlertDialogCancel>
					<Button
						variant="outline"
						disabled={isBusy}
						onClick={restoreAsNewProject}
						data-recovery-restore-as-new
					>
						{pendingAction === "restore-as-new"
							? t("Creating copy…")
							: t("Restore as New Project")}
					</Button>
					<Button
						autoFocus
						disabled={isBusy}
						onClick={restore}
						data-recovery-restore
					>
						{pendingAction === "restore" ? t("Restoring…") : t("Restore")}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
