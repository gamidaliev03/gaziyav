"use client";

import { useEffect, useRef, useState } from "react";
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

function formatTime(timestamp: number): string {
	const date = new Date(timestamp);
	const sameDay = date.toDateString() === new Date().toDateString();
	return date.toLocaleString("en-US", {
		hour: "2-digit",
		minute: "2-digit",
		...(sameDay ? {} : { day: "numeric", month: "long" }),
	});
}

/** "Restore unsaved changes?" — one click brings back edits lost to a crash. */
export function RecoveryDialog() {
	const editor = useEditor();
	const candidate = useEditor((e) => e.project.getRecoveryCandidate());
	const savedAt = candidate?.savedAt ?? null;
	const reason = candidate?.reason ?? null;
	const candidateProjectId = candidate?.projectId ?? null;
	const [isRestoring, setIsRestoring] = useState(false);
	const restoreAbortRef = useRef<AbortController | null>(null);
	const mountedRef = useRef(true);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			restoreAbortRef.current?.abort();
			restoreAbortRef.current = null;
		};
	}, []);

	useEffect(() => {
		return () => {
			restoreAbortRef.current?.abort();
			restoreAbortRef.current = null;
		};
	}, [candidateProjectId, savedAt]);

	if (savedAt === null) return null;

	const restore = async () => {
		if (isRestoring) return;
		const controller = new AbortController();
		restoreAbortRef.current = controller;
		setIsRestoring(true);
		try {
			await editor.project.applyRecovery({ signal: controller.signal });
		} finally {
			if (restoreAbortRef.current === controller) {
				restoreAbortRef.current = null;
			}
			if (mountedRef.current) setIsRestoring(false);
		}
	};

	return (
		<AlertDialog
			open
			onOpenChange={(open) => {
				if (!open && !isRestoring) editor.project.dismissRecovery();
			}}
		>
			<AlertDialogContent data-recovery-dialog>
				<AlertDialogHeader>
					<AlertDialogTitle>Restore unsaved changes?</AlertDialogTitle>
					<AlertDialogDescription>
						{reason === "save-failed"
							? `Your latest edits couldn't be written to disk. A recovery copy from ${formatTime(savedAt)} is available.`
							: `The app closed before your latest edits were saved. A recovery copy from ${formatTime(savedAt)} is available.`}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel disabled={isRestoring}>Don&apos;t restore</AlertDialogCancel>
					<Button autoFocus disabled={isRestoring} onClick={restore}>
						{isRestoring ? "Restoring…" : "Restore"}
					</Button>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
