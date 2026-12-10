"use client";

// Home → a project's menu → «Restore previous version»: the project's saved versions (opened, ⌘S, every 2 minutes of
// editing — the last 10), newest first; Restore makes the chosen one the project again, and what it was a moment ago
// becomes a version of its own (nothing is lost by restoring).
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EditorCore } from "@/core";
import { useT } from "@/i18n";
import type { ProjectBackup } from "@/services/storage/recovery";
import { cn } from "@/utils/ui";
import { uiLocale } from "@/i18n/locale";

const REASON: Record<ProjectBackup["reason"], string> = {
	open: "Opened",
	periodic: "While editing",
	save: "Saved (⌘S)",
	"before-restore": "Before a restore",
	"before-join": "Before joining timelines",
};

const when = (ms: number) => new Date(ms).toLocaleString(uiLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function RestoreVersionDialog({ isOpen, onOpenChange, projectId, projectName }: { isOpen: boolean; onOpenChange: (open: boolean) => void; projectId: string; projectName: string }) {
	const t = useT();
	const [versions, setVersions] = useState<ProjectBackup[] | null>(null);
	const [chosen, setChosen] = useState<number | null>(null);
	const [busy, setBusy] = useState(false);
	const [loadFailed, setLoadFailed] = useState(false);
	const [attempt, retry] = useState(0);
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
		if (!isOpen) {
			restoreAbortRef.current?.abort();
			restoreAbortRef.current = null;
			setBusy(false);
			return;
		}
		let current = true;
		setVersions(null);
		setChosen(null);
		setLoadFailed(false);
		void EditorCore.getInstance()
			.project.listVersions({ id: projectId })
			.then((list) => {
				if (!current) return;
				setVersions(list);
				setChosen(list[0]?.createdAt ?? null);
			}, () => { if (current) setLoadFailed(true); });
		return () => {
			current = false;
			restoreAbortRef.current?.abort();
			restoreAbortRef.current = null;
		};
	}, [isOpen, projectId, attempt]);

	const handleOpenChange = (open: boolean) => {
		if (!open) {
			restoreAbortRef.current?.abort();
			restoreAbortRef.current = null;
		}
		onOpenChange(open);
	};

	const restore = async () => {
		if (busy || chosen === null) return;
		const selectedVersion = chosen;
		const controller = new AbortController();
		restoreAbortRef.current = controller;
		setBusy(true);
		const ok = await EditorCore.getInstance()
			.project.restoreVersion({
				id: projectId,
				createdAt: selectedVersion,
				signal: controller.signal,
			})
			.catch(() => false);
		if (restoreAbortRef.current === controller) {
			restoreAbortRef.current = null;
		}
		if (!mountedRef.current) return;
		setBusy(false);
		if (controller.signal.aborted) return;
		if (ok) {
			toast.success(`«${projectName}» is back to ${when(selectedVersion)}`);
			onOpenChange(false);
		} else toast.error("Couldn't restore this version");
	};
	return (
		<Dialog open={isOpen} onOpenChange={handleOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Restore previous version</DialogTitle>
				</DialogHeader>
				<DialogBody className="gap-1" data-restore-versions>
					{loadFailed ? (
						<div className="flex items-center justify-between gap-2" role="status">
							<p className="text-muted-foreground text-sm">{t("Couldn't read saved versions.")}</p>
							<Button variant="outline" size="sm" onClick={() => retry((current) => current + 1)}>{t("Try again")}</Button>
						</div>
					) : versions === null ? (
						<p className="text-muted-foreground text-sm">Loading…</p>
					) : versions.length === 0 ? (
						<p className="text-muted-foreground text-sm">No saved versions of this project yet.</p>
					) : (
						versions.map((version) => (
							<button
								key={version.createdAt}
								type="button"
								disabled={busy}
								data-version={version.createdAt}
								aria-pressed={chosen === version.createdAt}
								onClick={() => setChosen(version.createdAt)}
								className={cn("flex items-center justify-between rounded-md px-3 py-2 text-left text-sm transition-colors", chosen === version.createdAt ? "bg-primary/10 text-primary" : "hover:bg-foreground/[0.05]")}
							>
								<span className="tabular-nums">{when(version.createdAt)}</span>
								<span className="text-muted-foreground text-xs">{REASON[version.reason] ?? version.reason}</span>
							</button>
						))
					)}
				</DialogBody>
				<DialogFooter>
					<Button variant="outline" onClick={() => handleOpenChange(false)}>
						Cancel
					</Button>
					<Button onClick={restore} disabled={busy || chosen === null} data-restore-version>
						{busy ? "Restoring…" : "Restore"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
